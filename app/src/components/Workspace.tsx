import type { ReactNode } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router'
import { useDay } from '../app/useDay'
import { PixelIcon } from './PixelIcon'
import type { Area } from '../db/schema'

export type WorkspaceView = { id: string; label: string }

export function useWorkspaceView(views: readonly WorkspaceView[]) {
  const [params] = useSearchParams()
  return views.find(({ id }) => id === params.get('view'))?.id ?? views[0].id
}

export function Workspace({
  area,
  title,
  views,
  active,
  children,
}: {
  area: Area
  title: string
  views: readonly WorkspaceView[]
  active: string
  children: ReactNode
}) {
  const day = useDay()
  const { pathname, search } = useLocation()

  return (
    <div className="workspace" data-area={area}>
      <header className="workspace-heading">
        <div className="workspace-path">
          <span aria-hidden="true">~/</span>
          <h1>{title}</h1>
        </div>
        <time dateTime={day}>{day}</time>
      </header>
      <nav className="workspace-views" aria-label={`${title} views`}>
        {views.map(({ id, label }, index) => {
          const next = new URLSearchParams(search)
          if (index === 0) next.delete('view')
          else next.set('view', id)
          return (
            <Link
              key={id}
              to={{ pathname, search: next.toString() }}
              className={id === active ? 'workspace-view selected' : 'workspace-view'}
              aria-current={id === active ? 'page' : false}
            >
              <PixelIcon name="today" size={14} className="workspace-view-icon" />
              <span>{label}</span>
            </Link>
          )
        })}
      </nav>
      <div className="workspace-output">{children}</div>
    </div>
  )
}
