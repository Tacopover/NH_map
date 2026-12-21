import { createContext, useContext } from 'react'

export type ToastKind = 'info' | 'error'

export const ToastContext = createContext<(message: string, kind?: ToastKind) => void>(() => undefined)

/** Show a short message at the bottom of the screen. Errors stay until closed. */
export const useToast = () => useContext(ToastContext)
