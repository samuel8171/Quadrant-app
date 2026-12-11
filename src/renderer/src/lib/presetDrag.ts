/** HTML5 DnD 载荷类型：把预设卡拖到时间轴时携带的键。 */
export const PRESET_DRAG_MIME = 'application/x-preset-id'
export const COMMITMENT_DRAG_MIME = 'application/x-commitment-id'

export interface PresetDragTarget {
  kind: 'preset' | 'commitment'
  id: string
}

/**
 * 正在被拖动的卡片。
 *
 * 为什么需要这个模块级变量：`dragover` 阶段出于安全考虑**读不到 `dataTransfer`
 * 的内容**（只能看到类型列表），而落点预览必须在 `dragover` 时就画出正确的高度
 * 与颜色。所以在 `dragstart` 把 id 记在这里，`dragover` 用它反查预设。
 */
let dragTarget: PresetDragTarget | null = null

export function beginPresetDrag(id: string, kind: PresetDragTarget['kind'] = 'preset'): void {
  dragTarget = { id, kind }
}

export function endPresetDrag(): void {
  dragTarget = null
}

export function getPresetDragTarget(): PresetDragTarget | null {
  return dragTarget
}

/** dragover 只公开 MIME 类型，drop 才公开卡片 id。 */
export function carriesPresetDrag(types: readonly string[]): boolean {
  return types.includes(PRESET_DRAG_MIME) || types.includes(COMMITMENT_DRAG_MIME)
}

export function readPresetDragTarget(dataTransfer: Pick<DataTransfer, 'types' | 'getData'>): PresetDragTarget | null {
  if (!carriesPresetDrag(dataTransfer.types)) return null
  const kind = dataTransfer.types.includes(COMMITMENT_DRAG_MIME) ? 'commitment' : 'preset'
  const id = dataTransfer.getData(kind === 'commitment' ? COMMITMENT_DRAG_MIME : PRESET_DRAG_MIME)
  return id ? { id, kind } : dragTarget?.kind === kind ? dragTarget : null
}
