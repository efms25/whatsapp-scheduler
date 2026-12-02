import { mkdirSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  useMultiFileAuthState,
  type AnyMessageContent,
  type BinaryNode,
  type ConnectionState,
  type GroupMetadata,
  type WAVersion,
  type WASocket,
} from '@whiskeysockets/baileys'
import type { Boom } from '@hapi/boom'
import type { LoggerLike } from '../../../lib/logger.js'
import QRCode from 'qrcode'

import { isGroupId } from '../../../lib/whatsapp-id.js'
import {
  type DeliveryUpdate,
  type WhatsAppGroup,
  type WhatsAppProvider,
  WhatsAppProviderError,
  type WhatsAppSendInput,
  type WhatsAppSendResult,
  type WhatsAppStatus,
} from '../whatsapp.port.js'

const RECONNECT_DELAYS_MS = [2_000, 5_000, 15_000, 30_000, 60_000]
const GROUPS_CACHE_TTL_MS = 60_000
const GROUP_METADATA_TTL_MS = 5 * 60_000
const WATCHDOG_INTERVAL_MS = 60_000
const VERSION_FETCH_TIMEOUT_MS = 10_000

interface CachedGroupMetadata {
  metadata: GroupMetadata
  cachedAt: number
}

/**
 * Escolhe a versão do WhatsApp Web para a conexão.
 *
 * As fontes (web.whatsapp.com e o repositório do Baileys) podem falhar; nesse
 * caso usamos a última versão conhecida, se houver. Sem isso, um fetch falho
 * faria o Baileys usar a versão embutida no release, que pode estar obsoleta
 * e causar loops de reconnect com 428/405.
 */
export function pickWaWebVersion(
  results: ReadonlyArray<{ version: WAVersion; isLatest: boolean }>,
  lastGood: WAVersion | null,
): { version: WAVersion | null; lastGood: WAVersion | null } {
  for (const result of results) {
    if (result.isLatest) {
      return { version: result.version, lastGood: result.version }
    }
  }

  return { version: lastGood, lastGood }
}

/**
 * Verifica se um erro de desconexão é transitório (deve reconectar) ou se
 * indica sessão revogada (exige novo QR).
 *
 * O Baileys mapeia `stream:error` com filho `<ack>` para 500/badSession, o que
 * inclui o erro de `<status>` não confirmado (issue #2858). Esse caso é
 * transitório: a sessão continua válida e basta reconectar.
 */
export function isTransientDisconnect(error: unknown): boolean {
  const boom = error as Boom | undefined
  const data = boom?.data as { tag?: unknown } | undefined
  const message = boom?.message ?? (error instanceof Error ? error.message : '')

  return data?.tag === 'ack' || message.startsWith('Stream Errored')
}

/**
 * Registra o handler que confirma stanzas `<status>` de topo.
 *
 * O Baileys rc14 (e o 7.0.0 estável) não trata essas stanzas. O WhatsApp
 * passou a entregar parte dos statuses dessa forma e, sem o ack, encerra o
 * stream ~50 min depois com `stream:error` (`ack class="status"`), derrubando
 * a conexão em loop. `sendMessageAck` já monta o ack correto para `class:
 * 'status'`. Ver https://github.com/WhiskeySockets/Baileys/issues/2858.
 */
export function registerStatusAckHandler(socket: WASocket, logger: LoggerLike): void {
  socket.ws.on('CB:status', (node: BinaryNode) => {
    void socket.sendMessageAck(node).catch((error: unknown) => {
      logger.debug({ err: error }, 'failed to ack WhatsApp status stanza')
    })
  })
}

export interface BaileysProviderOptions {
  authPath: string
  logger: LoggerLike
  logLevel?: string
}

export function createBaileysProvider(options: BaileysProviderOptions): WhatsAppProvider {
  const logger = options.logger.child(
    { module: 'whatsapp' },
    options.logLevel ? { level: options.logLevel } : undefined,
  )

  let sock: WASocket | null = null
  let connecting: Promise<void> | null = null
  let stopped = false
  let reconnectAttempt = 0
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let qrDataUrl: string | null = null
  let watchdogTimer: ReturnType<typeof setInterval> | null = null
  let lastGoodVersion: WAVersion | null = null

  let status: WhatsAppStatus = {
    state: 'idle',
    phone_number: null,
    connected_at: null,
    last_error: null,
    updated_at: new Date().toISOString(),
  }

  let groupsCache: { groups: WhatsAppGroup[]; cachedAt: number } | null = null
  const groupMetadata = new Map<string, CachedGroupMetadata>()

  const stateListeners = new Set<(status: WhatsAppStatus) => void>()
  const deliveryListeners = new Set<(update: DeliveryUpdate) => void>()

  function setStatus(patch: Partial<WhatsAppStatus>): void {
    status = { ...status, ...patch, updated_at: new Date().toISOString() }

    for (const listener of stateListeners) {
      try {
        listener(status)
      } catch (error) {
        logger.warn({ err: error }, 'state listener failed')
      }
    }
  }

  function emitDelivery(update: DeliveryUpdate): void {
    for (const listener of deliveryListeners) {
      try {
        listener(update)
      } catch (error) {
        logger.warn({ err: error }, 'delivery listener failed')
      }
    }
  }

  function clearReconnectTimer(): void {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
  }

  // Defesa em profundidade: o próprio Baileys já encerra o socket quando o
  // servidor fica sem responder (keepalive de 30s). Este watchdog cobre o caso
  // em que o status permanece 'connected' com o WebSocket já fechado.
  function startWatchdog(): void {
    if (watchdogTimer) return

    watchdogTimer = setInterval(() => {
      if (stopped) return

      const current = sock
      if (!current || status.state !== 'connected') return

      if (shouldForceReconnect({ state: status.state, isSocketOpen: current.ws.isOpen })) {
        logger.warn('WhatsApp socket closed while status is connected; forcing reconnect')
        void reconnect()
      }
    }, WATCHDOG_INTERVAL_MS)

    watchdogTimer.unref?.()
  }

  function stopWatchdog(): void {
    if (watchdogTimer) {
      clearInterval(watchdogTimer)
      watchdogTimer = null
    }
  }

  function scheduleReconnect(): void {
    if (stopped || reconnectTimer) return

    const delay = RECONNECT_DELAYS_MS[Math.min(reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)]
    reconnectAttempt += 1

    logger.info({ delay_ms: delay, attempt: reconnectAttempt }, 'scheduling WhatsApp reconnect')

    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      void connect()
    }, delay)

    reconnectTimer.unref?.()
  }

  function resetAuthPath(): void {
    rmSync(options.authPath, { recursive: true, force: true })
    mkdirSync(options.authPath, { recursive: true, mode: 0o700 })
  }

  async function resolveWaWebVersion(): Promise<WAVersion | null> {
    const results: Array<{ version: WAVersion; isLatest: boolean }> = []

    // As funções de fetch nunca lançam: em falha elas retornam a versão
    // embutida com isLatest:false. Por isso conferimos a flag, não o throw.
    for (const fetchVersion of [fetchLatestWaWebVersion, fetchLatestBaileysVersion]) {
      const result = await fetchVersion({ signal: AbortSignal.timeout(VERSION_FETCH_TIMEOUT_MS) })
      results.push(result)

      if (result.isLatest) break

      logger.warn(
        { err: result.error ?? null },
        'failed to fetch current WhatsApp Web version; trying next source',
      )
    }

    const picked = pickWaWebVersion(results, lastGoodVersion)
    lastGoodVersion = picked.lastGood

    if (!picked.version) {
      logger.warn(
        'could not fetch a current WhatsApp Web version; falling back to the Baileys bundled version',
      )
    }

    return picked.version
  }

  async function connect(): Promise<void> {
    if (stopped) return
    if (sock) return
    if (connecting) return connecting

    connecting = (async () => {
      try {
        mkdirSync(options.authPath, { recursive: true, mode: 0o700 })

        const { state, saveCreds } = await useMultiFileAuthState(options.authPath)
        const version = await resolveWaWebVersion()

        if (stopped || sock) return

        const socket = makeWASocket({
          auth: state,
          ...(version ? { version } : {}),
          browser: Browsers.ubuntu('WhatsApp Scheduler'),
          logger,
          markOnlineOnConnect: false,
          syncFullHistory: false,
          generateHighQualityLinkPreview: false,
          cachedGroupMetadata: async (jid) => {
            const cached = groupMetadata.get(jid)
            if (!cached) return undefined
            if (Date.now() - cached.cachedAt > GROUP_METADATA_TTL_MS) {
              groupMetadata.delete(jid)
              return undefined
            }
            return cached.metadata
          },
        })

        sock = socket
        startWatchdog()
        setStatus({ state: 'connecting', last_error: null, phone_number: null })

        socket.ev.on('creds.update', saveCreds)

        socket.ev.on('connection.update', (update) => {
          void handleConnectionUpdate(socket, update)
        })

        socket.ev.on('messages.update', (updates) => {
          for (const { key, update } of updates) {
            if (!key.fromMe || !key.id) continue

            const messageStatus = update.status
            if (messageStatus === 3) {
              emitDelivery({ message_id: key.id, status: 'DELIVERED' })
            } else if (messageStatus === 4 || messageStatus === 5) {
              emitDelivery({ message_id: key.id, status: 'READ' })
            }
          }
        })

        socket.ev.on('groups.update', (updates) => {
          for (const update of updates) {
            if (update.id) groupMetadata.delete(update.id)
          }
          groupsCache = null
        })

        socket.ev.on('group-participants.update', (event) => {
          groupMetadata.delete(event.id)
          groupsCache = null
        })

        registerStatusAckHandler(socket, logger)

        // O Baileys descarta o code/reason do close; registrar aqui ajuda a
        // distinguir queda de rede (1006) de fechamento do servidor (1000/1011).
        socket.ws.on('close', (code: number, reason?: Buffer) => {
          logger.debug({ code, reason: reason?.toString() }, 'WhatsApp WebSocket closed')
        })
      } catch (error) {
        logger.error({ err: error }, 'failed to create WhatsApp socket')
        setStatus({
          state: 'error',
          last_error: error instanceof Error ? error.message : String(error),
        })
        scheduleReconnect()
      } finally {
        connecting = null
      }
    })()

    return connecting
  }

  async function handleConnectionUpdate(
    socket: WASocket,
    update: Partial<ConnectionState>,
  ): Promise<void> {
    if (sock !== socket) return

    if (update.qr) {
      try {
        const dataUrl = await QRCode.toDataURL(update.qr, {
          margin: 1,
          width: 320,
          errorCorrectionLevel: 'M',
        })

        // Evita sobrescrever um estado 'connected' caso a geração do QR
        // termine depois do evento de abertura da conexão.
        if (sock !== socket || status.state === 'connected') return

        qrDataUrl = dataUrl
        setStatus({ state: 'qr', last_error: null })
      } catch (error) {
        logger.warn({ err: error }, 'failed to render QR code')
        if (sock === socket && status.state !== 'connected') setStatus({ state: 'qr' })
      }
    }

    if (update.connection === 'open') {
      qrDataUrl = null
      reconnectAttempt = 0
      clearReconnectTimer()

      const contact = socket.user
      const phoneNumber = contact?.phoneNumber ?? contact?.id?.split('@')[0]?.split(':')[0] ?? null

      groupsCache = null
      groupMetadata.clear()

      setStatus({
        state: 'connected',
        phone_number: phoneNumber,
        connected_at: new Date().toISOString(),
        last_error: null,
      })
      return
    }

    if (update.connection === 'close') {
      qrDataUrl = null
      sock = null

      const error = update.lastDisconnect?.error
      const statusCode = (error as Boom | undefined)?.output?.statusCode
      const reason = error?.message ?? 'WhatsApp connection closed unexpectedly'
      const transient = isTransientDisconnect(error)

      if (
        !transient &&
        (statusCode === DisconnectReason.loggedOut || statusCode === DisconnectReason.badSession)
      ) {
        logger.warn(
          { statusCode },
          'WhatsApp session ended (logged out or bad session); manual reconnect required',
        )
        setStatus({
          state: 'logged_out',
          connected_at: null,
          last_error: 'Session logged out or invalid. Reconnect to scan a new QR code.',
        })
        return
      }

      if (statusCode === DisconnectReason.connectionReplaced) {
        logger.warn(
          { statusCode },
          'WhatsApp connection replaced by another session; manual action required',
        )
        setStatus({
          state: 'error',
          connected_at: null,
          last_error:
            'Connection replaced by another WhatsApp session. Reconnect manually if this was unexpected.',
        })
        return
      }

      if (stopped) {
        setStatus({ state: 'idle', connected_at: null })
        return
      }

      logger.warn(
        { statusCode, reason, transient },
        transient
          ? 'WhatsApp stream error; scheduling reconnect'
          : 'WhatsApp connection closed; scheduling reconnect',
      )
      setStatus({ state: 'connecting', connected_at: null, last_error: reason })
      scheduleReconnect()
    }
  }

  async function listGroups(parameters?: { refresh?: boolean }): Promise<WhatsAppGroup[]> {
    if (!sock || status.state !== 'connected') {
      throw new WhatsAppProviderError('not_connected', 'WhatsApp is not connected')
    }

    if (
      !parameters?.refresh &&
      groupsCache &&
      Date.now() - groupsCache.cachedAt < GROUPS_CACHE_TTL_MS
    ) {
      return groupsCache.groups
    }

    try {
      const all = await sock.groupFetchAllParticipating()
      const now = Date.now()
      const groups: WhatsAppGroup[] = Object.values(all).map((group) => {
        groupMetadata.set(group.id, { metadata: group, cachedAt: now })

        return {
          id: group.id,
          subject: group.subject || group.id,
          participants_count: group.participants?.length ?? 0,
        }
      })

      groups.sort((a, b) => a.subject.localeCompare(b.subject))
      groupsCache = { groups, cachedAt: now }

      return groups
    } catch (error) {
      throw new WhatsAppProviderError(
        'provider',
        `Failed to fetch WhatsApp groups: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      )
    }
  }

  async function send(input: WhatsAppSendInput): Promise<WhatsAppSendResult> {
    if (!sock || status.state !== 'connected') {
      throw new WhatsAppProviderError('not_connected', 'WhatsApp is not connected')
    }

    if (!isGroupId(input.group_id)) {
      throw new WhatsAppProviderError(
        'invalid_target',
        `Invalid WhatsApp group id "${input.group_id}"`,
      )
    }

    const { message } = input
    let content: AnyMessageContent

    if (message.message_type === 'TEXT') {
      content = { text: message.content ?? '' }
    } else {
      if (!input.media) {
        throw new WhatsAppProviderError('provider', 'Media file is missing')
      }

      let buffer: Buffer
      try {
        buffer = await readFile(input.media.absolute_path)
      } catch (error) {
        throw new WhatsAppProviderError('provider', 'Media file could not be read', {
          cause: error,
        })
      }

      if (message.message_type === 'IMAGE') {
        content = {
          image: buffer,
          ...(message.content ? { caption: message.content } : {}),
          mimetype: input.media.mime_type,
        }
      } else {
        content = {
          audio: buffer,
          mimetype: mapAudioMimeType(input.media.mime_type),
        }
      }
    }

    try {
      const result = await sock.sendMessage(input.group_id, content)

      if (!result?.key?.id) {
        throw new WhatsAppProviderError(
          'ambiguous',
          'WhatsApp accepted the request but did not return a message id',
        )
      }

      return { message_id: result.key.id }
    } catch (error) {
      if (error instanceof WhatsAppProviderError) throw error
      throw classifySendError(error)
    }
  }

  async function reconnect(): Promise<void> {
    stopped = false
    clearReconnectTimer()
    reconnectAttempt = 0

    if (status.state === 'logged_out') {
      logger.info('resetting WhatsApp auth state after logout')
      resetAuthPath()
    }

    const current = sock
    sock = null

    if (current) {
      await current.end(undefined).catch((error: unknown) => {
        logger.debug({ err: error }, 'error while closing WhatsApp socket')
      })
    }

    setStatus({ state: 'connecting', connected_at: null, last_error: null })

    await connect()
  }

  async function stop(): Promise<void> {
    stopped = true
    clearReconnectTimer()
    stopWatchdog()

    const current = sock
    sock = null

    if (current) {
      await current.end(undefined).catch(() => undefined)
    }

    qrDataUrl = null
    setStatus({ state: 'idle', connected_at: null })
  }

  return {
    getStatus: () => status,
    getQr: () => qrDataUrl,
    connect,
    reconnect,
    stop,
    listGroups,
    send,
    onStateChange(listener) {
      stateListeners.add(listener)
      return () => stateListeners.delete(listener)
    },
    onDelivery(listener) {
      deliveryListeners.add(listener)
      return () => deliveryListeners.delete(listener)
    },
  }
}

export function shouldForceReconnect(params: {
  state: WhatsAppStatus['state']
  isSocketOpen: boolean | undefined
}): boolean {
  return params.state === 'connected' && params.isSocketOpen === false
}

function mapAudioMimeType(mimeType: string): string {
  switch (mimeType) {
    case 'audio/mpeg':
    case 'audio/mp3':
    case 'audio/mp4':
    case 'audio/x-m4a':
      return 'audio/mp4'
    case 'audio/ogg':
    case 'audio/opus':
      return 'audio/ogg; codecs=opus'
    default:
      return mimeType
  }
}

function classifySendError(error: unknown): WhatsAppProviderError {
  const message = error instanceof Error ? error.message : String(error)
  const statusCode =
    (error as Boom | undefined)?.output?.statusCode ??
    (error as { statusCode?: number } | undefined)?.statusCode

  if (/timed?\s?out|timeout|connection (closed|lost|terminated)|socket/i.test(message)) {
    return new WhatsAppProviderError('ambiguous', message, { cause: error })
  }

  if (statusCode === 408) {
    return new WhatsAppProviderError('ambiguous', message, { cause: error })
  }

  if (statusCode === 401 || statusCode === 403 || statusCode === 404) {
    return new WhatsAppProviderError('invalid_target', message, { cause: error })
  }

  if (statusCode !== undefined && statusCode >= 500) {
    return new WhatsAppProviderError('ambiguous', message, { cause: error })
  }

  // Erros desconhecidos são tratados como ambíguos: pode ter havido entrega,
  // então não fazemos retry automático para não duplicar mensagens.
  return new WhatsAppProviderError('ambiguous', message, { cause: error })
}
