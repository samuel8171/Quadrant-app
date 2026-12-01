import { useRef, useState } from 'react'
import { clearDesktopWallpaper, hasDesktopWallpaper, setDesktopWallpaper } from '../lib/desktopWallpaper'

export default function DesktopWallpaperPicker(): JSX.Element {
  const input = useRef<HTMLInputElement>(null)
  const [enabled, setEnabled] = useState(hasDesktopWallpaper)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const selectImage = async (file: File): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await setDesktopWallpaper(file)
      setEnabled(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : '背景保存失败。')
    } finally {
      setBusy(false)
    }
  }

  const reset = (): void => {
    try {
      clearDesktopWallpaper()
      setEnabled(false)
      setError('')
    } catch {
      setError('无法恢复默认背景，请重试。')
    }
  }

  return (
    <fieldset className="desktop-wallpaper-picker" disabled={busy}>
      <legend>窗口背景</legend>
      <div className="desktop-wallpaper-actions">
        <button type="button" className="modal-btn" onClick={() => input.current?.click()}>
          选择图片
        </button>
        <button type="button" className="modal-btn" disabled={!enabled} onClick={reset}>
          恢复默认背景
        </button>
        <input
          ref={input}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) void selectImage(file)
          }}
        />
      </div>
      {error && <p role="alert">{error}</p>}
    </fieldset>
  )
}
