import { afterEach, describe, expect, it } from 'vitest'
import {
  PRESET_DRAG_MIME,
  COMMITMENT_DRAG_MIME,
  beginPresetDrag,
  carriesPresetDrag,
  endPresetDrag,
  getPresetDragTarget,
  readPresetDragTarget
} from '../src/renderer/src/lib/presetDrag'

afterEach(() => endPresetDrag())

describe('预设拖放登记簿', () => {
  it('MIME 与 dragstart 写入的键一致', () => {
    expect(PRESET_DRAG_MIME).toBe('application/x-preset-id')
    expect(COMMITMENT_DRAG_MIME).toBe('application/x-commitment-id')
  })

  it('dragstart 登记、dragend 清理', () => {
    expect(getPresetDragTarget()).toBeNull()
    beginPresetDrag('p1')
    expect(getPresetDragTarget()).toEqual({ kind: 'preset', id: 'p1' })
    endPresetDrag()
    expect(getPresetDragTarget()).toBeNull()
  })

  it('dragover 只能看到类型列表，据此判断是否接管这次拖放', () => {
    expect(carriesPresetDrag([PRESET_DRAG_MIME])).toBe(true)
    expect(carriesPresetDrag(['text/plain', PRESET_DRAG_MIME])).toBe(true)
    expect(carriesPresetDrag([COMMITMENT_DRAG_MIME])).toBe(true)
    // 从桌面拖进来一个文件时不应被时间轴接管（浏览器要保持"不可放置"反馈）
    expect(carriesPresetDrag(['Files'])).toBe(false)
    expect(carriesPresetDrag([])).toBe(false)
  })

  it('即使限期事项和普通预设的 id 相同，也按不同载荷解析', () => {
    beginPresetDrag('shared', 'commitment')
    expect(getPresetDragTarget()).toEqual({ kind: 'commitment', id: 'shared' })
    expect(readPresetDragTarget({ types: [COMMITMENT_DRAG_MIME], getData: () => '' }))
      .toEqual({ kind: 'commitment', id: 'shared' })
    expect(readPresetDragTarget({ types: [PRESET_DRAG_MIME], getData: () => '' })).toBeNull()
    expect(readPresetDragTarget({ types: [PRESET_DRAG_MIME], getData: () => 'shared' }))
      .toEqual({ kind: 'preset', id: 'shared' })
    expect(readPresetDragTarget({ types: ['text/plain'], getData: () => 'shared' })).toBeNull()
  })
})
