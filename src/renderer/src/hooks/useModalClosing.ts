import { useCallback, useRef, useState } from 'react'

export function useModalClosing(onClose: () => void) {
  const [closing, setClosing] = useState(false)
  const latest = useRef(onClose)
  latest.current = onClose

  return {
    closing,
    close: useCallback(() => setClosing(true), []),
    reopen: useCallback(() => setClosing(false), []),
    finish: useCallback(() => latest.current(), [])
  }
}
