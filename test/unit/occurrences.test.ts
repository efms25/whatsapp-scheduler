import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { computeSlots, nextOccurrence } from '../../src/scheduler/occurrences.js'

const SCHEDULE_BASE = {
  schedule_type: 'recurring' as const,
  run_date: null,
  start_date: null,
  end_date: null,
  timezone: 'America/Bahia',
}

const ONCE_BASE = {
  schedule_type: 'once' as const,
  days_of_week: [],
  run_date: '2026-11-28',
  start_date: null,
  end_date: null,
  timezone: 'America/Bahia',
}

describe('computeSlots', () => {
  it('gera ocorrência no horário local convertido para UTC', () => {
    const slots = computeSlots(
      { ...SCHEDULE_BASE, days_of_week: [1], execution_time: '08:00' },
      new Date('2026-11-23T10:00:00.000Z'),
      new Date('2026-11-23T12:00:00.000Z'),
    )

    assert.equal(slots.length, 1)
    assert.equal(slots[0]?.toISOString(), '2026-11-23T11:00:00.000Z')
  })

  it('respeita múltiplos dias da semana', () => {
    const slots = computeSlots(
      { ...SCHEDULE_BASE, days_of_week: [1, 2, 3, 4, 5, 6, 7], execution_time: '08:00' },
      new Date('2026-11-23T09:00:00.000Z'),
      new Date('2026-11-25T09:00:00.000Z'),
    )

    assert.deepEqual(
      slots.map((slot) => slot.toISOString()),
      ['2026-11-23T11:00:00.000Z', '2026-11-24T11:00:00.000Z'],
    )
  })

  it('respeita start_date e end_date', () => {
    const slots = computeSlots(
      {
        ...SCHEDULE_BASE,
        days_of_week: [1, 2],
        execution_time: '08:00',
        start_date: '2026-11-24',
        end_date: '2026-11-24',
      },
      new Date('2026-11-23T09:00:00.000Z'),
      new Date('2026-11-25T09:00:00.000Z'),
    )

    assert.deepEqual(
      slots.map((slot) => slot.toISOString()),
      ['2026-11-24T11:00:00.000Z'],
    )
  })

  it('ignora horário inexistente no DST (spring forward)', () => {
    const slots = computeSlots(
      {
        schedule_type: 'recurring',
        days_of_week: [7],
        execution_time: '02:30',
        run_date: null,
        start_date: null,
        end_date: null,
        timezone: 'America/New_York',
      },
      new Date('2026-03-08T05:00:00.000Z'),
      new Date('2026-03-09T04:00:00.000Z'),
    )

    assert.equal(slots.length, 0)
  })

  it('gera apenas uma ocorrência no horário ambíguo do DST (fall back)', () => {
    const slots = computeSlots(
      {
        schedule_type: 'recurring',
        days_of_week: [7],
        execution_time: '01:30',
        run_date: null,
        start_date: null,
        end_date: null,
        timezone: 'America/New_York',
      },
      new Date('2026-11-01T04:00:00.000Z'),
      new Date('2026-11-02T05:00:00.000Z'),
    )

    assert.equal(slots.length, 1)
  })

  it('não gera ocorrências fora do intervalo', () => {
    const slots = computeSlots(
      { ...SCHEDULE_BASE, days_of_week: [1], execution_time: '08:00' },
      new Date('2026-11-23T11:00:00.000Z'),
      new Date('2026-11-23T11:30:00.000Z'),
    )

    assert.equal(slots.length, 0)
  })
})

describe('computeSlots (agendamento único)', () => {
  it('gera um único slot no dia, hora e minuto definidos', () => {
    const slots = computeSlots(
      { ...ONCE_BASE, execution_time: '14:35' },
      new Date('2026-11-28T10:00:00.000Z'),
      new Date('2026-11-28T18:00:00.000Z'),
    )

    assert.equal(slots.length, 1)
    assert.equal(slots[0]?.toISOString(), '2026-11-28T17:35:00.000Z')
  })

  it('não gera slot antes do momento do disparo', () => {
    const slots = computeSlots(
      { ...ONCE_BASE, execution_time: '14:35' },
      new Date('2026-11-27T10:00:00.000Z'),
      new Date('2026-11-27T18:00:00.000Z'),
    )

    assert.equal(slots.length, 0)
  })

  it('não gera slot depois do momento do disparo', () => {
    const slots = computeSlots(
      { ...ONCE_BASE, execution_time: '14:35' },
      new Date('2026-11-28T18:00:00.000Z'),
      new Date('2026-11-29T18:00:00.000Z'),
    )

    assert.equal(slots.length, 0)
  })

  it('ignora run_date ausente ou inválida', () => {
    for (const run_date of [null, '28/11/2026', 'not-a-date']) {
      const slots = computeSlots(
        { ...ONCE_BASE, run_date, execution_time: '14:35' },
        new Date('2026-11-28T10:00:00.000Z'),
        new Date('2026-11-28T18:00:00.000Z'),
      )

      assert.equal(slots.length, 0, `run_date: ${run_date}`)
    }
  })

  it('ignora horário inexistente no DST (spring forward)', () => {
    const slots = computeSlots(
      {
        ...ONCE_BASE,
        run_date: '2026-03-08',
        execution_time: '02:30',
        timezone: 'America/New_York',
      },
      new Date('2026-03-08T05:00:00.000Z'),
      new Date('2026-03-09T04:00:00.000Z'),
    )

    assert.equal(slots.length, 0)
  })
})

describe('nextOccurrence', () => {
  it('encontra a próxima execução a partir de um instante', () => {
    const next = nextOccurrence(
      { ...SCHEDULE_BASE, days_of_week: [1], execution_time: '08:00' },
      new Date('2026-11-23T12:00:00.000Z'),
    )

    assert.equal(next?.toISOString(), '2026-11-30T11:00:00.000Z')
  })

  it('encontra data única futura mesmo além do horizonte de 30 dias', () => {
    const next = nextOccurrence(
      { ...ONCE_BASE, run_date: '2027-03-01', execution_time: '10:00' },
      new Date('2026-11-28T12:00:00.000Z'),
    )

    assert.equal(next?.toISOString(), '2027-03-01T13:00:00.000Z')
  })

  it('retorna null quando a data única já passou', () => {
    const next = nextOccurrence(
      { ...ONCE_BASE, run_date: '2026-11-27', execution_time: '10:00' },
      new Date('2026-11-28T12:00:00.000Z'),
    )

    assert.equal(next, null)
  })
})
