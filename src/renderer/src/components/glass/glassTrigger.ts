export interface GlassTrigger {
  element: HTMLElement | null
  rect: DOMRect
  radius: number
  color?: string
  focused: HTMLElement | null
}

let recent: { trigger: GlassTrigger; at: number } | undefined

function captureGlassTrigger(element: HTMLElement, focused = document.activeElement): void {
  const rect = element.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  const style = getComputedStyle(element)
  recent = {
    at: performance.now(),
    trigger: {
      element, rect, focused: focused instanceof HTMLElement ? focused : null,
      radius: Math.min(parseFloat(style.borderTopLeftRadius) || 0, rect.width / 2, rect.height / 2),
      color: style.backgroundColor === 'rgba(0, 0, 0, 0)' ? undefined : style.backgroundColor
    }
  }
}

export function readGlassTrigger(): GlassTrigger {
  if (recent && performance.now() - recent.at < 900) {
    const trigger = recent.trigger
    const focused = document.activeElement
    return trigger.element?.closest('.gs-layer--menu') && focused instanceof HTMLElement &&
      !focused.closest('.gs-layer--menu') ? { ...trigger, focused } : trigger
  }
  const focused = document.activeElement
  return {
    element: null,
    focused: focused instanceof HTMLElement ? focused : null,
    rect: new DOMRect(innerWidth / 2 - 29, innerHeight * .47 - 15, 58, 30),
    radius: 15
  }
}

export function releaseGlassTrigger(trigger: GlassTrigger): void {
  if (recent?.trigger.rect === trigger.rect) recent = undefined
}

export function installGlassTriggerCapture(): () => void {
  const targetSelector = 'button, a[href], [role="button"], [role="menuitem"], [data-event-id], .goal-card, .preset-card, .planner-file'
  const capture = (event: Event): void => {
    if (!(event.target instanceof Element)) return
    const target = event.target.closest<HTMLElement>(targetSelector)
    if (target) captureGlassTrigger(target)
  }
  const events = ['pointerdown', 'click', 'dblclick', 'contextmenu']
  for (const type of events) document.addEventListener(type, capture, true)
  return () => { for (const type of events) document.removeEventListener(type, capture, true) }
}
