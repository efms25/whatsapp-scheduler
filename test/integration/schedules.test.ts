import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { authHeaders, createTestApp, createTextMessage } from '../helpers/test-app.js'

const GROUP_ID = '120363000000000001@g.us'

function jsonHeaders(): Record<string, string> {
  return { ...authHeaders, 'content-type': 'application/json' }
}

describe('schedules API (agendamento único)', () => {
  it('cria agendamento único com dia, hora e minuto', async () => {
    const { app, ctx, close } = await createTestApp()

    try {
      const message = await createTextMessage(ctx)

      const response = await app.inject({
        method: 'POST',
        url: '/api/schedules',
        headers: jsonHeaders(),
        payload: {
          message_id: message.id,
          group_id: GROUP_ID,
          schedule_type: 'once',
          days_of_week: [],
          run_date: '2027-01-15',
          execution_time: '14:35',
        },
      })

      assert.equal(response.statusCode, 201)

      const body = response.json()
      assert.equal(body.schedule_type, 'once')
      assert.equal(body.run_date, '2027-01-15')
      assert.equal(body.days_of_week.length, 0)
      assert.equal(body.start_date, null)
      assert.equal(body.end_date, null)
      // 14:35 na America/Bahia (UTC-3)
      assert.equal(body.next_run_at, '2027-01-15T17:35:00.000Z')
    } finally {
      await close()
    }
  })

  it('rejeita agendamento único sem run_date', async () => {
    const { app, ctx, close } = await createTestApp()

    try {
      const message = await createTextMessage(ctx)

      const response = await app.inject({
        method: 'POST',
        url: '/api/schedules',
        headers: jsonHeaders(),
        payload: {
          message_id: message.id,
          group_id: GROUP_ID,
          schedule_type: 'once',
          days_of_week: [],
          execution_time: '14:35',
        },
      })

      assert.equal(response.statusCode, 400)
      assert.match(response.json().error.message, /run_date/i)
    } finally {
      await close()
    }
  })

  it('rejeita agendamento único com data no passado', async () => {
    const { app, ctx, close } = await createTestApp()

    try {
      const message = await createTextMessage(ctx)

      const response = await app.inject({
        method: 'POST',
        url: '/api/schedules',
        headers: jsonHeaders(),
        payload: {
          message_id: message.id,
          group_id: GROUP_ID,
          schedule_type: 'once',
          days_of_week: [],
          run_date: '2026-01-01',
          execution_time: '14:35',
        },
      })

      assert.equal(response.statusCode, 400)
      assert.match(response.json().error.message, /future/i)
    } finally {
      await close()
    }
  })

  it('rejeita agendamento recorrente sem dias da semana', async () => {
    const { app, ctx, close } = await createTestApp()

    try {
      const message = await createTextMessage(ctx)

      const response = await app.inject({
        method: 'POST',
        url: '/api/schedules',
        headers: jsonHeaders(),
        payload: {
          message_id: message.id,
          group_id: GROUP_ID,
          schedule_type: 'recurring',
          days_of_week: [],
          execution_time: '08:00',
        },
      })

      assert.equal(response.statusCode, 400)
      assert.match(response.json().error.message, /days_of_week/i)
    } finally {
      await close()
    }
  })

  it('converte agendamento recorrente em único via PUT', async () => {
    const { app, ctx, close } = await createTestApp()

    try {
      const message = await createTextMessage(ctx)
      const schedule = ctx.services.schedules.create({
        message_id: message.id,
        group_id: GROUP_ID,
        days_of_week: [1],
        execution_time: '08:00',
        timezone: 'America/Bahia',
      })

      const response = await app.inject({
        method: 'PUT',
        url: `/api/schedules/${schedule.id}`,
        headers: jsonHeaders(),
        payload: {
          schedule_type: 'once',
          run_date: '2027-02-01',
          execution_time: '09:45',
        },
      })

      assert.equal(response.statusCode, 200)

      const body = response.json()
      assert.equal(body.schedule_type, 'once')
      assert.equal(body.run_date, '2027-02-01')
      assert.equal(body.days_of_week.length, 0)
      assert.equal(body.start_date, null)
      assert.equal(body.end_date, null)
    } finally {
      await close()
    }
  })
})
