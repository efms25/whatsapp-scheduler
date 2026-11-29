import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { Icon, type IconName } from './icons'

type GroupAction = {
  label: string
  icon: IconName
  path: string
  opensForm: boolean
}

const ACTIONS: GroupAction[] = [
  { label: 'Nova mensagem', icon: 'plus', path: '/messages', opensForm: true },
  { label: 'Novo agendamento', icon: 'clock', path: '/schedules', opensForm: true },
  { label: 'Enviar agora', icon: 'send', path: '/send', opensForm: false },
]

export function GroupActionsButton({
  groupId,
  groupSubject,
}: {
  groupId: string
  groupSubject?: string
}): ReactNode {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return

    function handleClickOutside(event: MouseEvent): void {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false)
    }

    function handleEscape(event: KeyboardEvent): void {
      if (event.key === 'Escape') setOpen(false)
    }

    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleEscape)

    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [open])

  function go(action: GroupAction): void {
    setOpen(false)

    const params = new URLSearchParams({ group: groupId })
    if (action.opensForm) params.set('new', '1')

    navigate(`${action.path}?${params.toString()}`)
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        className="inline-flex items-center justify-center rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800/70 hover:text-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50"
        onClick={() => setOpen((current) => !current)}
        aria-label={`Ações rápidas para o grupo ${groupSubject ?? groupId}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Criar mensagem, agendamento ou envio individual"
      >
        <Icon name="zap" />
      </button>

      {open ? (
        <div
          role="menu"
          className="absolute right-0 top-full z-10 mt-1 w-44 overflow-hidden rounded-xl border border-slate-800 bg-slate-900 py-1 shadow-lg shadow-slate-950/40"
        >
          {ACTIONS.map((action) => (
            <button
              key={action.path}
              type="button"
              role="menuitem"
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-300 transition hover:bg-slate-800/70 hover:text-white"
              onClick={() => go(action)}
            >
              <Icon name={action.icon} />
              {action.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
