import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useQuickAdd } from './QuickAdd'
import type { EventType } from '../db/schema'

type Command = {
  text: string
  label: string
} & ({ to: string } | { entry: EventType })

const commands: Command[] = [
  { text: 'open money', label: 'Money overview', to: '/money' },
  { text: 'open ledger', label: 'Monthly transactions', to: '/money?view=ledger' },
  { text: 'open savings', label: 'Manual savings entries', to: '/money?view=savings' },
  { text: 'open accounts', label: 'Account balances and history', to: '/money?view=accounts' },
  { text: 'open health', label: 'Health check-in', to: '/health' },
  { text: 'open workouts', label: 'Workout history', to: '/health?view=workouts' },
  { text: 'open fun', label: 'Fun journal', to: '/fun' },
  { text: 'open people', label: 'People and last contact', to: '/fun?view=people' },
  { text: 'log workout', label: 'Record a workout', entry: 'workout' },
  { text: 'log savings', label: 'Record savings', entry: 'saving' },
  { text: 'log social', label: 'Record time with someone', entry: 'social' },
  { text: 'log fun', label: 'Record something fun', entry: 'fun' },
  { text: 'log hobby', label: 'Record a hobby session', entry: 'hobby' },
  { text: 'open settings', label: 'OneLife settings', to: '/settings' },
]

export function CommandPrompt() {
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const { open } = useQuickAdd()
  const input = useRef<HTMLInputElement>(null)
  const buttons = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState(false)
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matches = commands.filter(({ text, label }) =>
    terms.every((term) => `${text} ${label.toLowerCase()}`.includes(term)),
  )
  const platform = navigator.platform
  const shortcut = /Mac|iPhone|iPad/.test(platform) ? '⌘ K' : 'Ctrl K'

  useEffect(() => {
    function focusPrompt(event: globalThis.KeyboardEvent) {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== 'k' ||
        document.querySelector('[aria-modal="true"]')
      )
        return
      event.preventDefault()
      input.current?.focus()
      setExpanded(true)
    }
    window.addEventListener('keydown', focusPrompt)
    return () => window.removeEventListener('keydown', focusPrompt)
  }, [])

  function execute(command: Command) {
    setQuery('')
    setExpanded(false)
    if ('to' in command) {
      const [target, query] = command.to.split('?')
      const params = new URLSearchParams(query)
      const month =
        pathname === '/money' && target === '/money' && new URLSearchParams(search).get('month')
      if (month) params.set('month', month)
      navigate({ pathname: target, search: params.toString() })
      trigger.current?.focus()
    } else {
      trigger.current?.focus()
      open(command.entry, trigger.current ?? undefined)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    const exact = matches.find(({ text }) => text === terms.join(' '))
    if (exact || matches.length === 1) execute(exact ?? matches[0])
    else {
      setExpanded(true)
      buttons.current?.querySelector('button')?.focus()
    }
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape' && expanded) {
      event.stopPropagation()
      input.current?.focus()
      setExpanded(false)
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const options = Array.from(buttons.current?.querySelectorAll('button') ?? [])
    if (!options.length) return
    event.preventDefault()
    const index = options.findIndex((button) => button === event.target)
    if (event.key === 'ArrowDown') options[Math.min(index + 1, options.length - 1)].focus()
    else if (index > 0) options[index - 1].focus()
    else input.current?.focus()
  }

  return (
    <form
      className="command-prompt"
      role="search"
      aria-label="Workspace commands"
      onSubmit={submit}
      onKeyDown={onKeyDown}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setExpanded(false)
      }}
    >
      <div className="command-input">
        <span className="command-caret" aria-hidden="true">
          ❯
        </span>
        <input
          ref={input}
          type="text"
          aria-label="Run a command"
          aria-controls="command-results"
          placeholder="Type a command…"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onFocus={() => setExpanded(true)}
          onChange={(event) => {
            setQuery(event.target.value)
            setExpanded(true)
          }}
        />
        <button
          className="command-key"
          ref={trigger}
          type="button"
          aria-label="Show commands"
          aria-expanded={expanded}
          aria-controls="command-results"
          onClick={() => {
            input.current?.focus()
            setExpanded(!expanded)
          }}
        >
          <kbd>{shortcut}</kbd>
        </button>
      </div>
      <div id="command-results" className="command-results" ref={buttons} hidden={!expanded}>
        {matches.length ? (
          matches.map((command) => (
            <button type="button" key={command.text} onClick={() => execute(command)}>
              <span>{command.text}</span>
              <span>{command.label}</span>
            </button>
          ))
        ) : (
          <p role="status">No matching command.</p>
        )}
      </div>
    </form>
  )
}
