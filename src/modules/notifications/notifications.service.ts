import type { LoggerLike } from '../../lib/logger.js'
import type { WhatsAppStatus } from '../whatsapp/whatsapp.port.js'

export interface NotificationChannels {
  webhookUrl?: string
  webhookToken?: string
  telegramBotToken?: string
  telegramChatId?: string
  publicUrl?: string
}

export interface NotificationServiceDeps {
  logger: LoggerLike
  channels: NotificationChannels
  timeoutMs?: number
  retryDelayMs?: number
  fetch?: typeof fetch
  now?: () => Date
}

interface StatusChangeEvent {
  event: 'whatsapp.status'
  state: WhatsAppStatus['state']
  previous_state: WhatsAppStatus['state'] | null
  phone_number: string | null
  last_error: string | null
  connected_at: string | null
  timestamp: string
}

const THROTTLE_MS = 60_000

/**
 * Decide se uma mudança de estado deve gerar notificação.
 * - Boot/primeira observação: não notifica (o primeiro QR é esperado).
 * - Transientes (`connecting`, `idle`): não notificam.
 * - `qr` só notifica se a sessão já havia estado conectada (indica logout).
 * - `connected`, `logged_out` e `error`: sempre notificam.
 */
export function shouldNotify(prev: WhatsAppStatus | null, next: WhatsAppStatus): boolean {
  if (!prev || prev.state === next.state) return false
  if (next.state === 'connecting' || next.state === 'idle') return false

  if (next.state === 'qr') {
    return prev.state === 'connected' || prev.state === 'error' || prev.state === 'logged_out'
  }

  return true
}

export function createNotificationService(deps: NotificationServiceDeps) {
  const logger = deps.logger.child({ module: 'notifications' })
  const timeoutMs = deps.timeoutMs ?? 10_000
  const retryDelayMs = deps.retryDelayMs ?? 250
  const fetchImpl = deps.fetch ?? globalThis.fetch
  const now = deps.now ?? (() => new Date())

  let lastStatus: WhatsAppStatus | null = null
  const lastNotifiedAt = new Map<string, number>()

  function isThrottled(state: string): boolean {
    const notifiedAt = lastNotifiedAt.get(state)
    if (notifiedAt === undefined) return false

    return now().getTime() - notifiedAt < THROTTLE_MS
  }

  async function postJson(
    url: string,
    body: unknown,
    headers: Record<string, string>,
  ): Promise<void> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await fetchImpl(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        })

        if (response.ok) return

        logger.warn(
          { url, status: response.status, attempt: attempt + 1 },
          'notification POST failed',
        )
      } catch (error) {
        logger.warn({ err: error, url, attempt: attempt + 1 }, 'notification POST errored')
      }

      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs))
      }
    }
  }

  function buildEvent(prev: WhatsAppStatus | null, next: WhatsAppStatus): StatusChangeEvent {
    return {
      event: 'whatsapp.status',
      state: next.state,
      previous_state: prev?.state ?? null,
      phone_number: next.phone_number,
      last_error: next.last_error,
      connected_at: next.connected_at,
      timestamp: next.updated_at,
    }
  }

  function buildTelegramText(event: StatusChangeEvent): string {
    const lines = [
      'WhatsApp Scheduler: conexão alterada',
      `Estado: ${event.state}${event.previous_state ? ` (antes: ${event.previous_state})` : ''}`,
    ]

    if (event.phone_number) lines.push(`Número: ${event.phone_number}`)
    if (event.last_error) lines.push(`Erro: ${event.last_error}`)
    if (deps.channels.publicUrl) lines.push(`Painel: ${deps.channels.publicUrl}`)

    return lines.join('\n')
  }

  async function sendWebhook(event: StatusChangeEvent): Promise<void> {
    const url = deps.channels.webhookUrl
    if (!url) return

    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (deps.channels.webhookToken) {
      headers.authorization = `Bearer ${deps.channels.webhookToken}`
    }

    await postJson(url, event, headers)
  }

  async function sendTelegram(event: StatusChangeEvent): Promise<void> {
    const { telegramBotToken, telegramChatId } = deps.channels
    if (!telegramBotToken || !telegramChatId) return

    const url = `https://api.telegram.org/bot${telegramBotToken}/sendMessage`

    await postJson(
      url,
      {
        chat_id: telegramChatId,
        text: buildTelegramText(event),
        disable_web_page_preview: true,
      },
      { 'content-type': 'application/json' },
    )
  }

  async function notifyStatusChange(next: WhatsAppStatus): Promise<void> {
    const prev = lastStatus
    lastStatus = next

    if (!shouldNotify(prev, next) || isThrottled(next.state)) return

    lastNotifiedAt.set(next.state, now().getTime())
    const event = buildEvent(prev, next)

    await Promise.allSettled([sendWebhook(event), sendTelegram(event)])
  }

  return { notifyStatusChange }
}

export type NotificationService = ReturnType<typeof createNotificationService>
