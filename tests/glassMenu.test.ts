import { describe, expect, it } from 'vitest'
import { menuGeometry, submenuGeometry } from '../src/renderer/src/components/glass/glassMenu'

const viewport = { width: 400, height: 800 }

describe('glass menu placement', () => {
  it('starts under the pointer when the menu fits', () => {
    const menu = menuGeometry(110, 160, 3, 48, viewport)
    expect(menu.origin).toEqual({ x: 0, y: 0 })
    expect(menu.center.left).toContain('198.0px')
    expect(menu.center.top).toContain('238.0px')
  })

  it('opens toward the viewport from a right-bottom pointer', () => {
    const menu = menuGeometry(380, 780, 3, 48, viewport)
    expect(menu.origin).toEqual({ x: 1, y: 1 })
    expect(menu.center.left).toContain('292.0px')
    expect(menu.center.top).toContain('702.0px')
  })

  it('flips a submenu along the horizontal edge of its trigger', () => {
    const menu = submenuGeometry({ left: 210, right: 386, top: 120, bottom: 168 }, 2, 48, viewport)
    expect(menu.origin).toEqual({ x: 1, y: 0 })
    expect(menu.center.left).toContain('118.0px')
    expect(menu.center.top).toContain('174.0px')
  })

  it('limits a tall menu to the viewport and makes room for scrolling', () => {
    const menu = menuGeometry(330, 195, 7, 48, { width: 350, height: 210 })
    expect(menu.contentMaxHeight).toBe(182)
    expect(menu.center.top).toContain('105.0px')
    expect(menu.origin).toEqual({ x: 1, y: 1 })
  })
})
