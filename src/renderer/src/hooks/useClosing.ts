import { useCallback, useEffect, useRef, useState } from 'react'

export function useClosing(onClose: () => void, duration = 160): {
  closing: boolean
  close: () => void
} {
  const [closing, setClosing] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const close = useCallback(() => {
    if (timerRef.current !== null) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      onClose()
      return
    }
    setClosing(true)
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      setClosing(false)
      onClose()
    }, duration)
  }, [duration, onClose])

  return { closing, close }
}
