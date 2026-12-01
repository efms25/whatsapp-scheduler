import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { shouldForceReconnect } from '../../src/modules/whatsapp/baileys/baileys.provider.js'

describe('whatsapp watchdog', () => {
  it('força reconexão quando está conectado com o socket fechado', () => {
    assert.equal(shouldForceReconnect({ state: 'connected', isSocketOpen: false }), true)
  })

  it('não força reconexão quando está conectado com o socket aberto', () => {
    assert.equal(shouldForceReconnect({ state: 'connected', isSocketOpen: true }), false)
  })

  it('ignora quando a conexão não está estabelecida', () => {
    for (const state of ['idle', 'connecting', 'qr', 'logged_out', 'error'] as const) {
      assert.equal(shouldForceReconnect({ state, isSocketOpen: false }), false)
    }
  })

  it('não força reconexão sem informação sobre o socket', () => {
    assert.equal(shouldForceReconnect({ state: 'connected', isSocketOpen: undefined }), false)
  })
})
