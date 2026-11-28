import { DateTime } from 'luxon'

import type { Schedule } from '../modules/schedules/schedules.types.js'

export type OccurrenceSchedule = Pick<
  Schedule,
  | 'schedule_type'
  | 'days_of_week'
  | 'execution_time'
  | 'run_date'
  | 'start_date'
  | 'end_date'
  | 'timezone'
>

const RUN_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/**
 * Calcula as ocorrências de um schedule no intervalo (from, to] em UTC.
 *
 * - schedule_type "recurring": dias da semana + horário fixo (+ janela de vigência).
 * - schedule_type "once": um único disparo em run_date + execution_time.
 *
 * Regras de DST:
 * - horário local inexistente (spring forward) é ignorado;
 * - horário local ambíguo (fall back) gera uma única ocorrência.
 */
export function computeSlots(schedule: OccurrenceSchedule, from: Date, to: Date): Date[] {
  if (to.getTime() <= from.getTime()) return []

  if (schedule.schedule_type === 'once') {
    const slot = oneShotSlot(schedule)

    if (!slot) return []

    const timestamp = slot.getTime()

    return timestamp > from.getTime() && timestamp <= to.getTime() ? [slot] : []
  }

  const time = parseTime(schedule.execution_time)

  if (!time || schedule.days_of_week.length === 0) return []

  const fromLocal = DateTime.fromJSDate(from, { zone: schedule.timezone })
  const toLocal = DateTime.fromJSDate(to, { zone: schedule.timezone })

  if (!fromLocal.isValid || !toLocal.isValid) return []

  const lastDay = toLocal.endOf('day')
  let day = fromLocal.startOf('day')

  const slots: Date[] = []

  while (day <= lastDay) {
    const localDate = day.toFormat('yyyy-MM-dd')

    const withinRange =
      (!schedule.start_date || localDate >= schedule.start_date) &&
      (!schedule.end_date || localDate <= schedule.end_date)

    if (schedule.days_of_week.includes(day.weekday) && withinRange) {
      const slot = resolveLocalSlot(day, time.hour, time.minute)

      if (slot) {
        const timestamp = slot.getTime()

        if (timestamp > from.getTime() && timestamp <= to.getTime()) {
          slots.push(slot)
        }
      }
    }

    day = day.plus({ days: 1 })
  }

  return slots
}

export function nextOccurrence(
  schedule: OccurrenceSchedule,
  from: Date,
  horizonDays = 30,
): Date | null {
  if (schedule.schedule_type === 'once') {
    // Data única independe do horizonte: basta estar no futuro.
    const slot = oneShotSlot(schedule)

    return slot && slot.getTime() > from.getTime() ? slot : null
  }

  const to = new Date(from.getTime() + horizonDays * 24 * 60 * 60 * 1000)
  const slots = computeSlots(schedule, from, to)

  return slots[0] ?? null
}

function parseTime(executionTime: string): { hour: number; minute: number } | null {
  const [hour, minute] = executionTime.split(':').map(Number)

  if (
    hour === undefined ||
    minute === undefined ||
    Number.isNaN(hour) ||
    Number.isNaN(minute)
  ) {
    return null
  }

  return { hour, minute }
}

/** Instância absoluta (UTC) do disparo único, ou null se inválido. */
function oneShotSlot(schedule: OccurrenceSchedule): Date | null {
  if (!schedule.run_date || !RUN_DATE_PATTERN.test(schedule.run_date)) return null

  const time = parseTime(schedule.execution_time)

  if (!time) return null

  const day = DateTime.fromISO(schedule.run_date, { zone: schedule.timezone }).startOf('day')

  if (!day.isValid) return null

  return resolveLocalSlot(day, time.hour, time.minute)
}

function resolveLocalSlot(day: DateTime, hour: number, minute: number): Date | null {
  const slot = day.set({ hour, minute, second: 0, millisecond: 0 })

  // Em DST gap o Luxon desloca o horário; nesse caso a ocorrência não existe.
  if (!slot.isValid || slot.hour !== hour || slot.minute !== minute) return null

  return slot.toJSDate()
}
