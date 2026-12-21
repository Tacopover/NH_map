import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { CloseIcon } from './icons'
import { ToastContext, type ToastKind as Kind } from './toastContext'

interface Toast {
  id: number
  kind: Kind
  message: string
}

let nextId = 1

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const close = useCallback((id: number) => setToasts((ts) => ts.filter((x) => x.id !== id)), [])
  const push = useCallback(
    (message: string, kind: Kind = 'info') => {
      const id = nextId++
      setToasts((ts) => [...ts.filter((x) => x.message !== message), { id, kind, message }])
      if (kind === 'info') setTimeout(() => close(id), 4000)
    },
    [close],
  )
  const value = useMemo(() => push, [push])
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast-${toast.kind}`}>
            <span>{toast.message}</span>
            <button className="icon-button" onClick={() => close(toast.id)} aria-label="Close">
              <CloseIcon />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
