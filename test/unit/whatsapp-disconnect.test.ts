import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { BinaryNode, WASocket } from '@whiskeysockets/baileys'

import type { LoggerLike } from '../../src/lib/logger.js'
import {
  isTransientDisconnect,
  pickWaWebVersion,
  registerStatusAckHandler,
} from '../../src/modules/whatsapp/baileys/baileys.provider.js'

const fakeLogger = { debug: () => undefined } as unknown as LoggerLike

describe('whatsapp disconnect classification', () => {
  it('trata stream:error com ack (status não confirmado) como transitório', () => {
    const error = { message: 'Stream Errored (ack)', data: { tag: 'ack' } }
    assert.equal(isTransientDisconnect(error), true)
  })

  it('trata "Stream Errored" genérico como transitório', () => {
    assert.equal(isTransientDisconnect({ message: 'Stream Errored (unknown)' }), true)
  })

  it('reconhece o ack mesmo sem a mensagem esperada', () => {
    assert.equal(
      isTransientDisconnect({ message: 'Connection Failure', data: { tag: 'ack' } }),
      true,
    )
  })

  it('não trata badSession real como transitório', () => {
    const error = { message: 'Connection Failure', data: { reason: '500' } }
    assert.equal(isTransientDisconnect(error), false)
  })

  it('não trata erro desconhecido como transitório', () => {
    assert.equal(isTransientDisconnect(undefined), false)
    assert.equal(isTransientDisconnect(null), false)
    assert.equal(isTransientDisconnect(new Error('Connection Closed')), false)
  })
})

describe('whatsapp web version selection', () => {
  it('usa a primeira versão marcada como atual', () => {
    const result = pickWaWebVersion(
      [
        { version: [2, 3000, 100], isLatest: false },
        { version: [2, 3000, 200], isLatest: true },
      ],
      null,
    )

    assert.deepEqual(result.version, [2, 3000, 200])
    assert.deepEqual(result.lastGood, [2, 3000, 200])
  })

  it('guarda a última versão boa como fallback quando todas falham', () => {
    const result = pickWaWebVersion([{ version: [2, 3000, 100], isLatest: false }], [2, 3000, 900])

    assert.deepEqual(result.version, [2, 3000, 900])
    assert.deepEqual(result.lastGood, [2, 3000, 900])
  })

  it('mantém o fallback anterior quando não há versão atual nem última boa', () => {
    const result = pickWaWebVersion([{ version: [2, 3000, 100], isLatest: false }], null)

    assert.equal(result.version, null)
    assert.equal(result.lastGood, null)
  })

  it('substitui a última versão boa quando encontra uma atual', () => {
    const result = pickWaWebVersion([{ version: [2, 3000, 500], isLatest: true }], [2, 3000, 100])

    assert.deepEqual(result.lastGood, [2, 3000, 500])
  })
})

describe('whatsapp status ack handler', () => {
  function createSocket(options?: { ackError?: Error }) {
    const listeners = new Map<string, (node: BinaryNode) => void>()
    const acked: BinaryNode[] = []

    const socket = {
      ws: {
        on: (event: string, listener: (node: BinaryNode) => void) => {
          listeners.set(event, listener)
        },
      },
      sendMessageAck: async (node: BinaryNode) => {
        if (options?.ackError) throw options.ackError
        acked.push(node)
      },
    } as unknown as WASocket

    return { socket, listeners, acked }
  }

  it('registra listener para CB:status e confirma a stanza', () => {
    const { socket, listeners, acked } = createSocket()
    registerStatusAckHandler(socket, fakeLogger)

    assert.equal(listeners.has('CB:status'), true)

    const node = { tag: 'status', attrs: { id: 'abc', from: 'status@broadcast' } } as BinaryNode
    listeners.get('CB:status')?.(node)

    assert.equal(acked.length, 1)
    assert.equal(acked[0], node)
  })

  it('registra apenas o listener de status', () => {
    const { socket, listeners } = createSocket()
    registerStatusAckHandler(socket, fakeLogger)

    assert.deepEqual([...listeners.keys()], ['CB:status'])
  })

  it('engole erro do ack e registra em debug', async () => {
    const { socket, listeners } = createSocket({ ackError: new Error('socket closed') })
    const debugs: unknown[] = []
    const logger = { debug: (obj: unknown) => debugs.push(obj) } as unknown as LoggerLike

    registerStatusAckHandler(socket, logger)
    listeners.get('CB:status')?.({ tag: 'status', attrs: {} } as BinaryNode)

    await new Promise((resolve) => setImmediate(resolve))

    assert.equal(debugs.length, 1)
  })
})
