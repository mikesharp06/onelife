import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/schema'
import { dueCelebrations, markCelebrated } from '../domain/goals'
import { Milestone } from '../components/Milestone'
import { useDay } from './useDay'

/** Plays a goal's milestone moment once per period, from any page. */
export function Celebrations() {
  const day = useDay()
  const due = useLiveQuery(() => dueCelebrations(db, day), [day])
  const [cheer, setCheer] = useState<{ id: string; title: string } | null>(null)
  const nextId = due?.[0]?.id
  const nextTitle = due?.[0]?.goal.title
  useEffect(() => {
    if (!nextId || !nextTitle || cheer) return
    // Marking first means a reload can't replay it. Not cancelled on re-render: the write
    // itself changes `due`, and the moment should still play.
    markCelebrated(db, nextId).then(() => setCheer({ id: nextId, title: nextTitle }))
  }, [nextId, nextTitle, cheer])
  if (!cheer) return null
  return <Milestone message={`You did it: ${cheer.title.toLowerCase()}!`} onDone={() => setCheer(null)} />
}
