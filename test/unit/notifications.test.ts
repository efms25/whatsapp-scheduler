import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { LoggerLike } from '../../src/lib/logger.js'
import {
  createNotificationService,
  shouldNotify,
} from '../../src/modules/notifications/notifications.service.js'
import type { WhatsAppStatus } from '../../src/modules/whatsapp/whatsapp.port.js'

function createLogger(): LoggerLike {
  const logger: LoggerLike = {
    level: 'silent',
    child: () => logger,
    trace: () => undefined,
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  }

  return logger
}

function status(
  state: WhatsAppStatus['state'],
  overrides: Partial<WhatsAppStatus> = {},
): WhatsAppStatus {
  return {
    state,
    phone_number: state === 'connected' ? '5511999999999' : null,
    connected_at: state === 'connected' ? '2026-11-23T09:00:00.000Z' : null,
    last_error: state === 'logged_out' ? 'Session logged out or invalid.' : null,
    updated_at: '2026-11-23T10:00:00.000Z',
    ...overrides,
  }
}

interface FetchCall {
  url: string
  init?: RequestInit
}

function createFetchMock(handler?: (url: string, init?: RequestInit) => Promise<Response>) {
  const calls: FetchCall[] = []

  const fn = async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const url = String(input)
    calls.push({ url, init })

    if (handler) return handler(url, init)

    return new Response('{}', { status: 200 })
  }

  return { calls, fetch: fn as typeof fetch }
}

function createService(options: {
  fetch: typeof fetch
  now?: () => Date
  channels?: Record<string, string | undefined>
}) {
  return createNotificationService({
    logger: createLogger(),
    timeoutMs: 1_000,
    retryDelayMs: 0,
    channels: options.channels ?? {},
    fetch: options.fetch,
    now: options.now,
  })
}

describe('notifications', () => {
  describe('shouldNotify', () => {
    it('notifica recuperação, logout e erro', () => {
      assert.equal(shouldNotify(status('connecting'), status('connected')), true)
      assert.equal(shouldNotify(status('connected'), status('logged_out')), true)
      assert.equal(shouldNotify(status('connected'), status('error')), true)
    })

    it('ignora boot, estados transientes e repetição de estado', () => {
      assert.equal(shouldNotify(null, status('connected')), false)
      assert.equal(shouldNotify(status('connected'), status('connecting')), false)
      assert.equal(shouldNotify(status('connected'), status('idle')), false)
      assert.equal(shouldNotify(status('connected'), status('connected')), false)
    })

    it('só notifica QR quando a sessão já havia estado conectada', () => {
      assert.equal(shouldNotify(null, status('qr')), false)
      assert.equal(shouldNotify(status('connecting'), status('qr')), false)
      assert.equal(shouldNotify(status('connected'), status('qr')), true)
    })
  })

  describe('notifyStatusChange', () => {
    it('envia webhook e telegram na mudança para logged_out', async () => {
      const { calls, fetch } = createFetchMock()
      const service = createService({
        fetch,
        channels: {
          webhookUrl: 'https://example.com/hook',
          webhookToken: 'segredo',
          telegramBotToken: 'bot-token',
          telegramChatId: '123456',
          publicUrl: 'https://app.example.com',
        },
      })

      await service.notifyStatusChange(status('connecting'))
      assert.equal(calls.length, 0)

      await service.notifyStatusChange(status('logged_out'))
      assert.equal(calls.length, 2)

      const webhook = calls[0]
      assert.equal(webhook?.url, 'https://example.com/hook')
      assert.equal(
        (webhook?.init?.headers as Record<string, string>).authorization,
        'Bearer segredo',
      )
      assert.deepEqual(JSON.parse(String(webhook?.init?.body)), {
        event: 'whatsapp.status',
        state: 'logged_out',
        previous_state: 'connecting',
        phone_number: null,
        last_error: 'Session logged out or invalid.',
        connected_at: null,
        timestamp: '2026-11-23T10:00:00.000Z',
      })

      const telegram = calls[1]
      assert.equal(telegram?.url, 'https://api.telegram.org/botbot-token/sendMessage')
      const telegramBody = JSON.parse(String(telegram?.init?.body)) as {
        chat_id: string
        text: string
      }
      assert.equal(telegramBody.chat_id, '123456')
      assert.match(telegramBody.text, /logged_out/)
      assert.match(telegramBody.text, /Painel: https:\/\/app.example.com/)
    })

    it('aplica throttle por estado', async () => {
      const { calls, fetch } = createFetchMock()
      let current = new Date('2026-11-23T10:00:00.000Z')
      const service = createService({
        fetch,
        now: () => current,
        channels: { webhookUrl: 'https://example.com/hook' },
      })

      await service.notifyStatusChange(status('connected'))
      await service.notifyStatusChange(status('logged_out'))
      assert.equal(calls.length, 1)

      await service.notifyStatusChange(status('connecting'))
      await service.notifyStatusChange(status('logged_out'))
      assert.equal(calls.length, 1)

      current = new Date(current.getTime() + 61_000)
      await service.notifyStatusChange(status('connecting'))
      await service.notifyStatusChange(status('logged_out'))
      assert.equal(calls.length, 2)
    })

    it('não propaga falha do webhook/telegram e tenta novamente', async () => {
      const { calls, fetch } = createFetchMock(() => Promise.reject(new Error('rede fora')))
      const service = createService({
        fetch,
        channels: { webhookUrl: 'https://example.com/hook' },
      })

      await service.notifyStatusChange(status('connected'))
      await service.notifyStatusChange(status('logged_out'))

      assert.equal(calls.length, 2)
    })
  })
})
