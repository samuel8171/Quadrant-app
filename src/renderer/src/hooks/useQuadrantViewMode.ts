import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { hasDesktopWallpaper } from '../lib/desktopWallpaper'
import { MOTION_EASE, MOTION_SETTLE_MS } from '../lib/motion'

export type QuadrantViewMode = 'canvas' | 'list'

interface Motion {
  ghost?: HTMLDivElement
  exit?: Animation
  enter: Animation
}

function pane(root: HTMLDivElement, mode: QuadrantViewMode): HTMLDivElement | null {
  return root.querySelector<HTMLDivElement>(`:scope > [data-quadrant-view="${mode}"]`)
}

function snapshot(root: HTMLDivElement, source: HTMLDivElement): HTMLDivElement {
  const ghost = document.createElement('div')
  ghost.className = 'quadrant-view-snapshot'
  ghost.inert = true
  ghost.setAttribute('aria-hidden', 'true')
  const bounds = root.getBoundingClientRect()
  const box = source.getBoundingClientRect()
  Object.assign(ghost.style, {
    left: `${box.left - bounds.left}px`,
    top: `${box.top - bounds.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`
  })
  for (const property of Array.from(root.style)) {
    if (property.startsWith('--quadrant-')) ghost.style.setProperty(property, root.style.getPropertyValue(property))
  }

  const copy = source.cloneNode(true) as HTMLDivElement
  const canvas = source.querySelector('canvas')
  if (canvas?.width && canvas.height) copy.querySelector('canvas')?.getContext('2d')?.drawImage(canvas, 0, 0)
  ghost.append(copy)
  root.append(ghost)
  copy.scrollTop = source.scrollTop
  return ghost
}

export function useQuadrantViewMode() {
  const pageRef = useRef<HTMLDivElement>(null)
  const [viewMode, setViewMode] = useState<QuadrantViewMode>('canvas')
  const requested = useRef<QuadrantViewMode>('canvas')
  const active = useRef<Motion | null>(null)

  const stopViewMotion = useCallback((): boolean => {
    const motion = active.current
    if (!motion) return false
    active.current = null
    motion.exit?.cancel()
    motion.enter.cancel()
    motion.ghost?.remove()
    return true
  }, [])

  useEffect(() => () => { stopViewMotion() }, [stopViewMotion])

  const showView = (mode: QuadrantViewMode, animate = false): void => {
    const previous = requested.current
    if (previous === mode) return
    requested.current = mode

    const replaced = stopViewMotion()
    const root = pageRef.current
    const outgoing = root && pane(root, previous)
    if (replaced || !animate || !root || !outgoing || typeof outgoing.animate !== 'function' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setViewMode(mode)
      return
    }

    // Keep the real pane in its final geometry and available for the first press.
    const wallpaper = hasDesktopWallpaper()
    const ghost = wallpaper ? undefined : snapshot(root, outgoing)
    flushSync(() => setViewMode(mode))
    const incoming = pane(root, mode)
    if (!incoming) {
      ghost?.remove()
      return
    }
    const exit = ghost?.animate([
      { opacity: 1, transform: 'translateX(0)' },
      { opacity: 0, transform: `translateX(${mode === 'list' ? -6 : 6}px)` }
    ], { duration: 110, easing: MOTION_EASE, fill: 'forwards' })
    const enterFrames = wallpaper
      ? [{ left: mode === 'list' ? '12px' : '-12px' }, { left: '0px' }]
      : [{ opacity: .24 }, { opacity: 1 }]
    const enter = incoming.animate(enterFrames, {
      duration: MOTION_SETTLE_MS, easing: MOTION_EASE
    })
    const motion = { ghost, exit, enter }
    active.current = motion
    void exit?.finished.catch(() => {})
    void enter.finished.then(() => {
      if (active.current === motion) stopViewMotion()
    }, () => {})
  }

  return { pageRef, viewMode, showView, stopViewMotion }
}
