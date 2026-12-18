import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react'

interface ToastMsg {
  id: number
  message: string
  action?: { label: string; run: () => void | Promise<void> }
}

const Ctx = createContext<(t: Omit<ToastMsg, 'id'>) => void>(() => {})

export const useToast = () => useContext(Ctx)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastMsg | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const show = useCallback((t: Omit<ToastMsg, 'id'>) => {
    window.clearTimeout(timer.current)
    setToast({ ...t, id: Date.now() })
    timer.current = window.setTimeout(() => setToast(null), t.action ? 6000 : 3500)
  }, [])
  return (
    <Ctx.Provider value={show}>
      {children}
      {toast && (
        <div className="toast app-toast" role="status" key={toast.id}>
          <span>{toast.message}</span>
          {toast.action && (
            <button
              className="btn"
              onClick={async () => {
                await toast.action!.run()
                setToast(null)
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </Ctx.Provider>
  )
}
