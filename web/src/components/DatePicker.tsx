import { DayPicker, getDefaultClassNames } from '@daypicker/react'
import { ptBR } from '@daypicker/react/locale'
import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'

import { Icon } from './icons'
import { formatDateOnly } from '../lib/format'
import { inputClass } from './ui'

const VALUE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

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
  const containerRef = useRef<HTMLDivElement>(null)
  const defaults = getDefaultClassNames()

  useEffect(() => {
    if (!open) return

    const handleMouseDown = (event: MouseEvent): void => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false)
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }

    document.addEventListener('mousedown', handleMouseDown)
    document.addEventListener('keydown', handleKeyDown)

    return () => {
      document.removeEventListener('mousedown', handleMouseDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const selected = toDate(value)
  const minDate = toDate(min)
  const now = new Date()

  return (
    <div ref={containerRef} className="relative">
      <div className="flex items-center gap-1">
        <button
          type="button"
          id={id}
          onClick={() => setOpen((current) => !current)}
          aria-haspopup="dialog"
          aria-expanded={open}
          className={`${inputClass} flex items-center justify-between gap-2 text-left`}
        >
          <span className={value ? '' : 'text-slate-500'}>
            {value ? formatDateOnly(value) : placeholder}
          </span>
          <Icon name="calendar" className="h-4 w-4 shrink-0 text-slate-500" />
        </button>

        {value ? (
          <button
            type="button"
            onClick={() => onChange('')}
            aria-label="Limpar data"
            className="shrink-0 rounded-md p-1.5 text-slate-500 transition hover:bg-slate-800 hover:text-slate-300"
          >
            <Icon name="x" className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>

      {open ? (
        <div className="absolute left-0 z-50 mt-1 rounded-lg border border-slate-700 bg-slate-900 shadow-xl shadow-black/40">
          <DayPicker
            mode="single"
            locale={ptBR}
            showOutsideDays
            captionLayout="dropdown"
            selected={selected}
            defaultMonth={selected ? new Date(selected.getFullYear(), selected.getMonth(), 1) : undefined}
            startMonth={new Date(now.getFullYear() - 5, 0)}
            endMonth={new Date(now.getFullYear() + 5, 11)}
            disabled={minDate ? { before: minDate } : undefined}
            onSelect={(date) => {
              if (date) onChange(toValue(date))
              setOpen(false)
            }}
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
      ) : null}
    </div>
  )
}
