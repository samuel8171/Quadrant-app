import { Check, ClipboardPaste, Copy, ImagePlus, Info, Save, Scissors, Trash2 } from 'lucide-react'
import AnimatedGlassMenu from './glass/AnimatedGlassMenu'

export interface ContextMenuState {
  x: number
  y: number
  eventId?: string
  worldX?: number
  worldY?: number
}

type MenuAction = 'complete' | 'cut' | 'copy' | 'paste' | 'delete' | 'save' | 'detail' | 'photo'

interface Props {
  menu: ContextMenuState | null
  canPaste: boolean
  /** 该事件还能不能再加照片（未达上限）。画布上的空白菜单不显示本项。 */
  canAddPhoto: boolean
  /**
   * 是否显示「标记完成」——**仅当金钱系统开启时**（spec §4.3：关闭时不得弹象限计费气泡）。
   * 关掉开关就要把原程序一字不差地还回去，这个入口因此必须整个消失，而不是禁用。
   */
  canComplete: boolean
  onAction: (action: MenuAction) => void
  onClose: () => void
}

const ITEMS: { action: MenuAction; label: string; icon: typeof Copy }[] = [
  { action: 'complete', label: '标记完成', icon: Check },
  { action: 'cut', label: '剪切', icon: Scissors },
  { action: 'copy', label: '复制', icon: Copy },
  { action: 'paste', label: '粘贴', icon: ClipboardPaste },
  { action: 'photo', label: '添加照片', icon: ImagePlus },
  { action: 'delete', label: '删除', icon: Trash2 },
  { action: 'save', label: '保存', icon: Save },
  { action: 'detail', label: '详细信息', icon: Info }
]

export default function ContextMenu({
  menu,
  canPaste,
  canAddPhoto,
  canComplete,
  onAction,
  onClose
}: Props): JSX.Element {
  const items = menu?.eventId
    ? ITEMS.filter(
        (item) =>
          (item.action !== 'photo' || canAddPhoto) &&
          (item.action !== 'complete' || canComplete)
      )
    : ITEMS.filter((item) => item.action === 'paste')

  return <AnimatedGlassMenu placement={menu} onClose={onClose} items={items.map(({ action, label, icon }) => ({
    key: action, label, icon, danger: action === 'delete', disabled: action === 'paste' && !canPaste,
    onSelect: () => onAction(action)
  }))} />
}
