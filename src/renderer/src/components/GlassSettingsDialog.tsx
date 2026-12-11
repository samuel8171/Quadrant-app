import { useLayoutEffect, useRef, type CSSProperties, type PointerEvent } from 'react'
import { useReducedMotion } from 'motion/react'
import {
  GLASS_MODES,
  GLASS_SLIDERS,
  effectiveBlurPx,
  useGlassStore
} from '../lib/glassSettings'
import { useModalClosing } from '../hooks/useModalClosing'
import { supportsDesktopWallpaper } from '../lib/desktopWallpaper'
import DesktopWallpaperPicker from './DesktopWallpaperPicker'
import GlassModal from './glass/GlassModal'
import GlassSurface from './glass/GlassSurface'
import '../styles/glass-settings.css'

interface Props {
  onClose: () => void
}

const engineOptions = [
  { value: 'auto', label: '自动' },
  { value: 'chromium', label: '强制全效果' },
  { value: 'fallback', label: '强制降级' }
] as const

function movePreview(event: PointerEvent<HTMLDivElement>): void {
  const preview = event.currentTarget
  const bounds = preview.getBoundingClientRect()
  preview.style.setProperty('--gs-preview-x', String((event.clientX - bounds.left) * 2 / bounds.width - 1))
  preview.style.setProperty('--gs-preview-y', String((event.clientY - bounds.top) * 2 / bounds.height - 1))
}

function centerPreview(event: PointerEvent<HTMLDivElement>): void {
  event.currentTarget.style.removeProperty('--gs-preview-x')
  event.currentTarget.style.removeProperty('--gs-preview-y')
}

export default function GlassSettingsDialog({ onClose }: Props): JSX.Element {
  const { closing, close, reopen, finish: finishClose } = useModalClosing(onClose)
  const settings = useGlassStore()
  const reducedMotion = useReducedMotion()
  const blurPx = effectiveBlurPx(settings.blurAmount).toFixed(1)
  const isFallback = settings.engine === 'fallback'
  const modeHint = GLASS_MODES.find((mode) => mode.value === settings.mode)?.hint
  const previewTravel = isFallback || reducedMotion ? 0 : settings.elasticity * 20
  const header = useRef<HTMLElement>(null)
  const restoreControl = useRef<{ name: string; scrollTop: number }>()

  function rememberPosition(control: HTMLButtonElement, name: string): void {
    const viewport = control.closest('.gs-dialog-body')
    if (viewport) restoreControl.current = { name, scrollTop: viewport.scrollTop }
  }

  useLayoutEffect(() => {
    const saved = restoreControl.current
    const viewport = header.current?.closest<HTMLElement>('.gs-dialog-body')
    if (!saved || !viewport) return
    restoreControl.current = undefined
    viewport.scrollTop = saved.scrollTop
    viewport.querySelector<HTMLElement>(`[data-glass-control="${saved.name}"]`)?.focus({ preventScroll: true })
  }, [settings.engine, settings.forceEngine])

  return (
    <GlassModal closing={closing} onExitComplete={finishClose} onReopen={reopen} onMaskClick={close}
      className="glass-settings" contentWidth="min(490px, calc(100vw - 42px))" padding="14px 8px">
      <header ref={header} className="glass-settings-header">
        <h3>外观 · 液态玻璃</h3>
        <div className={`glass-engine${isFallback ? ' fallback' : ''}`}>
          <span className="glass-engine-tag">{isFallback ? '降级引擎' : 'Chromium 全效果'}</span>
        </div>
      </header>

      <div className="glass-preview" role="img" aria-label="液态玻璃实时预览"
        style={{ '--gs-preview-travel': `${previewTravel}px` } as CSSProperties}
        onPointerMove={movePreview} onPointerLeave={centerPreview} onPointerCancel={centerPreview}>
        <GlassSurface
          center={{
            top: 'calc(50% + var(--gs-preview-y, 0) * var(--gs-preview-travel, 0px))',
            left: 'calc(50% + var(--gs-preview-x, 0) * var(--gs-preview-travel, 0px))'
          }}
          contentWidth="130px"
          padding="14px 12px"
          layerClassName="gs-layer--preview"
        >
          <span className="glass-preview-chip">实时预览</span>
        </GlassSurface>
      </div>
      <div className="glass-effective">
        <span>磨砂半径 <strong>{blurPx}px</strong></span>
        {!isFallback && !reducedMotion && <span>在预览上移动指针体验弹性</span>}
      </div>

      <div className="modal-field glass-settings-section">
        <span>折射模式</span>
        <div className="glass-modes" role="group" aria-label="折射模式">
          {GLASS_MODES.map((mode) => (
            <button
              key={mode.value}
              type="button"
              aria-pressed={settings.mode === mode.value}
              className={`glass-mode${settings.mode === mode.value ? ' active' : ''}`}
              disabled={isFallback}
              onClick={() => settings.set({ mode: mode.value })}
            >
              {mode.label}
            </button>
          ))}
        </div>
        <span className="glass-hint">{isFallback ? '降级引擎保留磨砂、饱和度和圆角。' : modeHint}</span>
      </div>

      {GLASS_SLIDERS.map((slider) => {
        const value = settings[slider.key]
        const motionDisabled = reducedMotion && slider.key === 'elasticity'
        const disabled = Boolean(motionDisabled || (isFallback && slider.chromiumOnly))
        const progress = 100 * (value - slider.min) / (slider.max - slider.min)
        return (
          <label key={slider.key} className={`glass-row${disabled ? ' inert' : ''}`}>
            <span className="glass-row-head">
              <span className="glass-row-label">{slider.label}</span>
              <span className="glass-row-value">
                {slider.key === 'blurAmount' ? `${blurPx}px` : `${value}${slider.suffix}`}
              </span>
            </span>
            <input
              type="range"
              aria-label={slider.label}
              aria-valuetext={slider.key === 'blurAmount' ? `${blurPx} 像素` : undefined}
              min={slider.min}
              max={slider.max}
              step={slider.step}
              value={value}
              disabled={disabled}
              style={{ '--glass-slider-progress': `${progress}%` } as CSSProperties}
              onChange={(event) => settings.set({ [slider.key]: event.target.valueAsNumber })}
            />
            <span className="glass-hint">
              {motionDisabled ? '系统已开启减少动态效果。' : slider.hint}
            </span>
          </label>
        )
      })}

      <div className="modal-field glass-settings-section">
        <span>渲染引擎</span>
        <div className="glass-modes" role="group" aria-label="渲染引擎">
          {engineOptions.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={settings.forceEngine === value}
              className={`glass-mode${settings.forceEngine === value ? ' active' : ''}`}
              data-glass-control={value}
              onClick={(event) => {
                if (settings.forceEngine === value) return
                rememberPosition(event.currentTarget, value)
                settings.set({ forceEngine: value })
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {supportsDesktopWallpaper() && <DesktopWallpaperPicker />}

      <div className="modal-actions">
        <button type="button" className="modal-btn" data-glass-control="reset"
          onClick={(event) => {
            if (settings.forceEngine !== 'auto') rememberPosition(event.currentTarget, 'reset')
            settings.reset()
          }}>
          恢复默认
        </button>
        <button type="button" className="modal-btn primary" onClick={close}>
          完成
        </button>
      </div>
    </GlassModal>
  )
}
