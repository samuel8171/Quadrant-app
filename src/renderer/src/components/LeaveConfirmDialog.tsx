import { useRef } from 'react'
import { useModalClosing } from '../hooks/useModalClosing'
import GlassModal from './glass/GlassModal'

interface Props {
  onResolve: (action: 'save' | 'discard') => void
  onCancel: () => void
}

export default function LeaveConfirmDialog({ onResolve, onCancel }: Props): JSX.Element {
  const action = useRef(onCancel)
  const { closing, close, reopen, finish: finishClose } = useModalClosing(() => action.current())

  const finish = (fn: () => void): void => {
    if (closing) return
    action.current = fn
    close()
  }

  return (
    <GlassModal
      closing={closing} onExitComplete={finishClose} onReopen={reopen}
      onMaskClick={() => finish(onCancel)}
      className="confirm-modal"
      contentWidth="min(312px, calc(100vw - 96px))"
    >
      <h3>是否保存草稿？</h3>
      <p className="confirm-message">当前复盘内容有未保存的修改。</p>
      <div className="modal-actions">
        <button className="modal-btn" onClick={() => finish(onCancel)}>
          取消
        </button>
        <button className="modal-btn" onClick={() => finish(() => onResolve('discard'))}>
          不保存
        </button>
        <button className="modal-btn primary" onClick={() => finish(() => onResolve('save'))}>
          保存草稿
        </button>
      </div>
    </GlassModal>
  )
}
