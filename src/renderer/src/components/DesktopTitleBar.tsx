import { useEffect, useState } from 'react'
import { Copy, Minus, Square, X } from 'lucide-react'
import type { WindowControlsApi } from '../../../shared/windowControls'
import { useAppStore } from '../state/appStore'
import '../styles/desktop-titlebar.css'

export default function DesktopTitleBar({ controls }: { controls: WindowControlsApi }): JSX.Element {
  const [maximized, setMaximized] = useState(false)
  const [closing, setClosing] = useState(false)

  useEffect(() => {
    let receivedState = false
    const unsubscribe = controls.onMaximizedChange((value) => {
      receivedState = true
      setMaximized(value)
    })
    void controls.isMaximized().then((value) => {
      if (!receivedState) setMaximized(value)
    }).catch(() => {})
    return () => {
      receivedState = true
      unsubscribe()
    }
  }, [controls])

  const maximizeLabel = maximized ? '还原窗口' : '最大化窗口'
  const closeWindow = async (): Promise<void> => {
    setClosing(true)
    try {
      await useAppStore.getState().saveNow()
      controls.run('close')
    } catch {
      setClosing(false)
    }
  }

  return (
    <header className="desktop-titlebar">
      <div className="desktop-titlebar-brand">
        <span className="brand-logo" aria-hidden="true"><i /><i /><i /><i /></span>
        <span>象限</span>
      </div>
      <div className="desktop-window-actions" role="group" aria-label="窗口控制">
        <button type="button" title="最小化窗口" aria-label="最小化窗口"
          onClick={() => controls.run('minimize')}>
          <Minus size={15} aria-hidden="true" />
        </button>
        <button type="button" title={maximizeLabel} aria-label={maximizeLabel}
          onClick={() => controls.run('toggle-maximize')}>
          {maximized ? <Copy size={13} aria-hidden="true" /> : <Square size={12} aria-hidden="true" />}
        </button>
        <button type="button" className="desktop-window-close" title="关闭窗口" aria-label="关闭窗口"
          disabled={closing} onClick={() => void closeWindow()}>
          <X size={15} aria-hidden="true" />
        </button>
      </div>
    </header>
  )
}
