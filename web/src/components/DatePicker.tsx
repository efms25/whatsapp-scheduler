import { DayPicker, getDefaultClassNames } from '@daypicker/react'
import { ptBR } from '@daypicker/react/locale'
import type { ChangeEvent, ReactNode } from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { Icon } from './icons'
import { formatDateOnly } from '../lib/format'
import { inputClass } from './ui'

const VALUE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const BR_DATE_PATTERN = /^(\d{2})\/(\d{2})\/(\d{4})$/
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

/** Converte "YYYY-MM-DD" em Date local (meio-dia, imune a fuso/DST). */
function toDate(value: string | undefined): Date | undefined {
  if (!value) return undefined

  const match = VALUE_PATTERN.exec(value)
  if (!match) return undefined

  const [, year, month, day] = match
  const date = new Date(Number(year), Number(month) - 1, Number(day), 12, 0, 0)

  return Number.isNaN(date.getTime()) ? undefined : date
}

/** Converte Date local em "YYYY-MM-DD". */
function toValue(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')

  return `${year}-${month}-${day}`
}

/** Interpreta uma data digitada em DD/MM/YYYY ou YYYY-MM-DD. */
function parseDateInput(input: string): string {
  const trimmed = input.trim()

  const brMatch = BR_DATE_PATTERN.exec(trimmed)
  if (brMatch) {
    const [, day, month, year] = brMatch
    return makeDateValue(Number(year), Number(month), Number(day))
  }

  const isoMatch = ISO_DATE_PATTERN.exec(trimmed)
  if (isoMatch) {
    const [, year, month, day] = isoMatch
    return makeDateValue(Number(year), Number(month), Number(day))
  }

  return ''
}

/** Retorna YYYY-MM-DD somente quando a data existe no calendário. */
function makeDateValue(year: number, month: number, day: number): string {
  if (month < 1 || month > 12 || day < 1 || day > 31) return ''

  const date = new Date(year, month - 1, day, 12, 0, 0)
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return ''
  }

  return toValue(date)
}

export function todayValue(): string {
  return toValue(new Date())
}

interface DatePickerProps {
  /** Data selecionada no formato YYYY-MM-DD, ou string vazia. */
  value: string
  onChange: (value: string) => void
  /** Menor data selecionável (YYYY-MM-DD). */
  min?: string
  placeholder?: string
  id?: string
}

export function DatePicker({
  value,
  onChange,
  min,
  placeholder = 'Selecione…',
  id,
}: DatePickerProps): ReactNode {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [invalid, setInvalid] = useState(false)
  const [position, setPosition] = useState({ left: 0, top: 0 })
  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const defaults = getDefaultClassNames()

  const selected = toDate(value)
  const minDate = toDate(min)
  const now = new Date()

  useEffect(() => {
    if (!open) return

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }

    document.addEventListener('keydown', handleKeyDown)

    return () => {
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  useLayoutEffect(() => {
    if (!open) return

    const updatePosition = (): void => {
      const rect = containerRef.current?.getBoundingClientRect()
      if (!rect) return

      setPosition({ left: rect.left, top: rect.bottom + 4 })
    }

    updatePosition()

    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)

    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [open])

  function handleOpen(): void {
    setDraft(value)
    setInvalid(false)
    setOpen(true)
  }

  function handleInputChange(event: ChangeEvent<HTMLInputElement>): void {
    setDraft(event.target.value)
    setInvalid(false)
  }

  function handleInputBlur(): void {
    if (!draft.trim()) {
      setInvalid(false)
      return
    }

    const next = parseDateInput(draft)
    if (!next) {
      setInvalid(true)
      return
    }

    const nextDate = toDate(next)
    if (!nextDate || (minDate && nextDate.getTime() < minDate.getTime())) {
      setInvalid(true)
      return
    }

    setInvalid(false)
    onChange(next)
    setOpen(false)
  }

  function handleInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'Enter') {
      event.preventDefault()
      inputRef.current?.blur()
      return
    }

    if (event.key === 'Escape') {
      setOpen(false)
      setDraft(value)
      setInvalid(false)
    }
  }

  function selectDate(date: Date | undefined): void {
    if (!date) return

    onChange(toValue(date))
    setDraft('')
    setInvalid(false)
    setOpen(false)
  }

  return (
    <div ref={containerRef} className="relative">
      <div className="flex items-center gap-1">
        <input
          ref={inputRef}
          type="text"
          inputMode="numeric"
          id={id}
          value={draft || value}
          placeholder={placeholder}
          onClick={handleOpen}
          onChange={handleInputChange}
          onBlur={handleInputBlur}
          onKeyDown={handleInputKeyDown}
          onMouseDown={(event) => {
            if (open) event.preventDefault()
          }}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-invalid={invalid}
          className={`${inputClass} flex items-center justify-between gap-2 text-left ${
            invalid ? 'border-rose-500/70 focus:border-rose-500/70 focus:ring-rose-500/20' : ''
          }`}
        />

        <button
          type="button"
          onClick={handleOpen}
          aria-label="Abrir calendário"
          className="shrink-0 rounded-md p-1.5 text-slate-500 transition hover:bg-slate-800 hover:text-slate-300"
        >
          <Icon name="calendar" className="h-4 w-4" />
        </button>

        {value ? (
          <button
            type="button"
            onClick={() => {
              onChange('')
              setDraft('')
              setInvalid(false)
            }}
            aria-label="Limpar data"
            className="shrink-0 rounded-md p-1.5 text-slate-500 transition hover:bg-slate-800 hover:text-slate-300"
          >
            <Icon name="x" className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>

      {invalid ? <p className="mt-1 text-xs text-rose-400">Data inválida</p> : null}

      {open
        ? createPortal(
            <>
              <div className="fixed inset-0 z-[100]" onClick={() => setOpen(false)} />
              <div
                role="dialog"
                className="fixed z-[101] mt-1 rounded-lg border border-slate-700 bg-slate-900 shadow-xl shadow-black/40"
                style={{ left: position.left, top: position.top }}
              >
                <DayPicker
                  mode="single"
                  locale={ptBR}
                  showOutsideDays
                  captionLayout="dropdown"
                  selected={selected}
                  defaultMonth={
                    selected ? new Date(selected.getFullYear(), selected.getMonth(), 1) : undefined
                  }
                  startMonth={new Date(now.getFullYear() - 5, 0)}
                  endMonth={new Date(now.getFullYear() + 5, 11)}
                  disabled={minDate ? { before: minDate } : undefined}
                  onSelect={selectDate}
                  classNames={{
                    root: `${defaults.root} p-3 text-sm`,
                    months: defaults.months,
                    month: defaults.month,
                    nav: `${defaults.nav} flex items-center justify-between pb-1`,
                    button_previous: `${defaults.button_previous} rounded-md p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200 disabled:opacity-30`,
                    button_next: `${defaults.button_next} rounded-md p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200 disabled:opacity-30`,
                    month_caption: `${defaults.month_caption} flex items-center justify-center gap-2 pb-2`,
                    dropdowns: `${defaults.dropdowns} flex items-center justify-center gap-2`,
                    dropdown_root: defaults.dropdown_root,
                    months_dropdown: `${defaults.months_dropdown} rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-sm font-medium text-slate-200`,
                    years_dropdown: `${defaults.years_dropdown} rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-sm font-medium text-slate-200`,
                    chevron: `${defaults.chevron} fill-slate-400`,
                    month_grid: `${defaults.month_grid} border-collapse`,
                    weekdays: defaults.weekdays,
                    weekday: `${defaults.weekday} w-10 pb-1 text-center text-xs font-medium text-slate-500`,
                    weeks: defaults.weeks,
                    week: defaults.week,
                    day: `${defaults.day} h-9 w-10 rounded-md text-center align-middle`,
                    day_button: `${defaults.day_button} flex h-9 w-10 items-center justify-center rounded-md text-sm text-slate-300 transition hover:bg-slate-800`,
                    selected: `${defaults.selected} bg-emerald-500 hover:bg-emerald-500 [&>button]:font-semibold [&>button]:text-slate-950`,
                    today: `${defaults.today} [&>button]:ring-1 [&>button]:ring-emerald-500/60`,
                    outside: `${defaults.outside} opacity-40 [&>button]:text-slate-600`,
                    disabled: `${defaults.disabled} opacity-30 [&>button]:cursor-not-allowed [&>button]:text-slate-600 [&>button]:hover:bg-transparent`,
                    hidden: `${defaults.hidden} invisible`,
                  }}
                />
              </div>
            </>,
            document.body,
          )
        : null}
    </div>
  )
}
