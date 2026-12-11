import { useState, type CSSProperties } from 'react'
import { AnimatePresence } from 'motion/react'
import { CalendarPlus, Link2 } from 'lucide-react'
import {
  commitmentDateMatches, commitmentGraceEndDate, commitmentRange, commitmentToday, getCommitmentStatus,
  previewCommitmentPenalty, type Commitment, type CommitmentScope, type CommitmentSource, type CommitmentStatus
} from '../../../shared/commitments'
import { dateKey } from '../../../shared/dateKey'
import { canBillCommitmentOnDate } from '../../../shared/money'
import { overlappingCourses } from '../../../shared/timetable'
import { useModalClosing } from '../hooks/useModalClosing'
import { DAY_END_MIN, formatDuration, minutesToLabel } from '../lib/weekRules'
import { QUADRANT_META } from '../lib/quadrantMath'
import { useAppStore } from '../state/appStore'
import ConfirmDialog from '../components/ConfirmDialog'
import GlassModal from '../components/glass/GlassModal'

const statusLabels: Record<CommitmentStatus, string> = {
  pending: '待安排', scheduled: '已安排', grace: '待补录', expired: '已逾期',
  completed: '按期完成', 'late-completed': '逾期补做', canceled: '已取消'
}

function dateRange(item: Pick<Commitment, 'startDate' | 'endDate'>): string {
  return item.startDate === item.endDate ? item.startDate : `${item.startDate} 至 ${item.endDate}`
}

interface DialogProps {
  onClose: () => void
}

export function CommitmentBindingDialog({
  selectedDate, initialCardId, commitment, onSaved, onClose
}: DialogProps & {
  selectedDate: string
  initialCardId?: string
  commitment?: Commitment
  onSaved: (commitmentId: string, scope: CommitmentScope, date: string) => void
}): JSX.Element {
  const data = useAppStore((s) => s.data)
  const bind = useAppStore((s) => s.bindCommitment)
  const changeWindow = useAppStore((s) => s.changeCommitmentWindow)
  const { closing, close, reopen, finish: finishClose } = useModalClosing(onClose)
  const [cardId, setCardId] = useState(initialCardId ?? '')
  const [scope, setScope] = useState<CommitmentScope>(commitment?.scope ?? 'day')
  const [date, setDate] = useState(commitment?.startDate ?? selectedDate)
  const [duration, setDuration] = useState(commitment?.durationMin?.toString() ?? '')
  const [error, setError] = useState('')
  const schedule = data.weekEvents.find((event) => commitment
    ? event.commitmentId === commitment.id
    : event.quadrantEventId === cardId)
  const zone = commitment?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC'
  const now = new Date()
  const today = commitmentToday(now, zone)
  const range = commitmentRange(scope, date)
  const validRange = range && range.endDate >= today
  const eligibleCards = data.events.filter((card) => !(data.commitments ?? []).some((item) => {
    if (item.quadrantEventId !== card.id) return false
    const status = getCommitmentStatus(item, commitmentToday(now, item.timeZone))
    return status === 'pending' || status === 'grace'
  }))
  const currentCard = data.events.find((item) => item.id === cardId)
  const scheduleMatches = schedule && range && commitmentDateMatches(range, schedule.date)

  return <GlassModal closing={closing} onExitComplete={finishClose} onReopen={reopen} onMaskClick={close}>
    <form className="planner-form" onSubmit={(event) => {
      event.preventDefault()
      if (!validRange) return
      const fields = { scope, date, durationMin: duration === '' ? undefined : Number(duration) }
      const id = commitment
        ? changeWindow(commitment.id, fields) && commitment.id
        : bind(cardId, { ...fields, timeZone: zone })
      if (!id) {
        setError('无法保存。请检查事项是否已有有效绑定，或原日程能否放入这个期限。')
        return
      }
      onSaved(id, scope, date)
      close()
    }}>
      <h3>{commitment ? '调整期限' : '绑定四象限事项'}</h3>
      {commitment || initialCardId ? <p>{commitment?.title ?? currentCard?.text}</p> : <label>
        原事项
        <select required value={cardId} onChange={(event) => setCardId(event.target.value)}>
          <option value="">请选择事项</option>
          {eligibleCards.map((card) => <option key={card.id} value={card.id}>{card.text} · {QUADRANT_META[card.quadrant].label}</option>)}
        </select>
      </label>}
      <div className="planner-fields">
        <label>期限
          <select value={scope} onChange={(event) => setScope(event.target.value as CommitmentScope)}>
            <option value="day">按日</option><option value="week">按周</option>
          </select>
        </label>
        <label>{scope === 'day' ? '目标日期' : '该周中的任一天'}
          <input required type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        </label>
        <label>预计时长（分钟，可留空）
          <input type="number" min="5" max="600" value={duration} onChange={(event) => setDuration(event.target.value)} />
        </label>
      </div>
      {validRange ? <p className="planner-muted">{dateRange(range)}。可补录至 {commitmentGraceEndDate(range)}。</p> :
        <p className="planner-error">选择尚未结束的日期或周。</p>}
      {schedule && <p className="planner-muted">
        原日程 {schedule.date} {minutesToLabel(schedule.startMin)}。
        {scheduleMatches ? '保存后沿用该日程。' : commitment ? '保存后解除原日程占位。' : '请选择包含该日程的期限。'}
      </p>}
      {error && <p className="planner-error" role="alert">{error}</p>}
      <div className="modal-actions">
        <button className="modal-btn" type="button" onClick={close}>返回</button>
        <button className="modal-btn primary" type="submit" disabled={!validRange || (!commitment && (!cardId || Boolean(schedule && !scheduleMatches)))}>
          {commitment ? '确认改期' : '确认绑定'}
        </button>
      </div>
    </form>
  </GlassModal>
}

export function CommitmentScheduleDialog({
  commitment, selectedDate, initialStartMin, onSaved, onClose
}: DialogProps & { commitment: Commitment; selectedDate: string; initialStartMin?: number; onSaved: (date: string) => void }): JSX.Element {
  const timetable = useAppStore((s) => s.data.timetable)
  const existing = useAppStore((s) => s.data.weekEvents.find((event) => event.commitmentId === commitment.id))
  const schedule = useAppStore((s) => s.scheduleCommitment)
  const { closing, close, reopen, finish: finishClose } = useModalClosing(onClose)
  const today = commitmentToday(new Date(), commitment.timeZone)
  const earliest = commitment.startDate > today ? commitment.startDate : today
  const [date, setDate] = useState(existing?.date ?? (commitmentDateMatches(commitment, selectedDate) && selectedDate >= earliest ? selectedDate : earliest))
  const [start, setStart] = useState(minutesToLabel(existing?.startMin ?? initialStartMin ?? 9 * 60).padStart(5, '0'))
  const [duration, setDuration] = useState(String(existing ? existing.endMin - existing.startMin : commitment.durationMin ?? 30))
  const [error, setError] = useState('')
  const [confirmOverlap, setConfirmOverlap] = useState(false)
  const [hours, minutes] = start.split(':').map(Number)
  const startMin = hours * 60 + minutes
  const endMin = startMin + Number(duration)
  const conflicts = overlappingCourses(timetable, date, startMin, endMin)

  const submit = (): void => {
    if (!schedule(commitment.id, { date, startMin, endMin })) {
      setError('请选择期限内尚未开始的时间，安排须在 07:00 至 24:00 之间。')
      return
    }
    onSaved(date)
    close()
  }

  return <GlassModal closing={closing} onExitComplete={finishClose} onReopen={reopen} onMaskClick={close}>
    <form className="planner-form" onSubmit={(event) => {
      event.preventDefault()
      if (conflicts.length) setConfirmOverlap(true)
      else submit()
    }}>
      <h3>{existing ? '调整日程' : '排入日程'} · {commitment.title}</h3>
      <div className="planner-fields">
        <label>日期<input type="date" required min={earliest} max={commitment.endDate} value={date}
          onChange={(event) => setDate(event.target.value)} /></label>
        <label>开始<input type="time" required min="07:00" value={start}
          onChange={(event) => setStart(event.target.value)} /></label>
        <label>时长（分钟）<input type="number" required min="5" max="600" value={duration}
          onChange={(event) => setDuration(event.target.value)} /></label>
      </div>
      {Number.isFinite(endMin) && endMin <= DAY_END_MIN && <p className="planner-muted">结束时间 {minutesToLabel(endMin)}</p>}
      {conflicts.length > 0 && <p className="planner-error">与课程「{conflicts.map((course) => course.title).join('、')}」重叠。</p>}
      {error && <p className="planner-error" role="alert">{error}</p>}
      <div className="modal-actions">
        <button className="modal-btn" type="button" onClick={close}>返回</button>
        <button className="modal-btn primary" type="submit">确认安排</button>
      </div>
    </form>
    <AnimatePresence propagate>{confirmOverlap && <ConfirmDialog key="overlap" message="安排与课程重叠，仍要保留吗？"
      onCancel={() => setConfirmOverlap(false)} onConfirm={submit} />}
    </AnimatePresence>
  </GlassModal>
}

export function CommitmentCompletionDialog({
  commitment, source, defaultDate, onClose, onSaved
}: DialogProps & {
  commitment: Commitment
  source: CommitmentSource
  defaultDate?: string
  onSaved?: () => void
}): JSX.Element {
  const complete = useAppStore((s) => s.completeCommitment)
  const money = useAppStore((s) => s.data.money)
  const cardExists = useAppStore((s) => s.data.events.some((card) => card.id === commitment.quadrantEventId))
  const today = commitmentToday(new Date(), commitment.timeZone)
  const status = getCommitmentStatus(commitment, today)
  const latest = status === 'grace' ? commitment.endDate : today
  const [date, setDate] = useState(defaultDate && defaultDate >= commitment.startDate && defaultDate <= latest ? defaultDate : latest)
  const [duration, setDuration] = useState('')
  const [end, setEnd] = useState('')
  const [error, setError] = useState('')
  const { closing, close, reopen, finish: finishClose } = useModalClosing(onClose)
  const canBill = canBillCommitmentOnDate(money, date, today)

  return <GlassModal closing={closing} onExitComplete={finishClose} onReopen={reopen} onMaskClick={close}>
    <form className="planner-form" onSubmit={(event) => {
      event.preventDefault()
      const [hours, minutes] = end.split(':').map(Number)
      const billing = canBill && duration ? { actualMin: Number(duration), nowMin: hours * 60 + minutes } : undefined
      if (!complete(commitment.id, date, source, billing)) {
        setError('无法保存完成记录，请检查实际完成日期。')
        return
      }
      onSaved?.()
      close()
    }}>
      <h3>{status === 'grace' ? '补录完成' : status === 'expired' ? '记录补做' : '标记完成'} · {commitment.title}</h3>
      <label>实际完成日期
        <input type="date" required min={commitment.startDate} max={latest} value={date} onChange={(event) => setDate(event.target.value)} />
      </label>
      {canBill && <div className="planner-fields">
        <label>实际时长（分钟，可留空）
          <input type="number" min="1" max="1440" value={duration} onChange={(event) => setDuration(event.target.value)} />
        </label>
        {duration && <label>实际结束时间<input type="time" required value={end} onChange={(event) => setEnd(event.target.value)} /></label>}
      </div>}
      {cardExists && <p className="planner-muted">确认完成后，原四象限卡片会移出画布。</p>}
      {status === 'expired' && <p className="planner-muted">补录期已结束，这次记录为逾期补做。</p>}
      {error && <p className="planner-error" role="alert">{error}</p>}
      <div className="modal-actions">
        <button className="modal-btn" type="button" onClick={close}>返回</button>
        <button className="modal-btn primary" type="submit" disabled={latest < commitment.startDate}>确认完成</button>
      </div>
    </form>
  </GlassModal>
}

type Dialog = { kind: 'bind' } | { kind: 'window' | 'schedule' | 'complete' | 'cancel' | 'unschedule'; item: Commitment }

export default function CommitmentsPage({ selectedDate, initialScope = 'day', onOpenDay }: {
  selectedDate: string
  initialScope?: CommitmentScope
  onOpenDay: (date: string) => void
}): JSX.Element {
  const data = useAppStore((s) => s.data)
  const cancel = useAppStore((s) => s.cancelCommitment)
  const unschedule = useAppStore((s) => s.deleteWeekEvent)
  const locate = useAppStore((s) => s.openQuadrantCard)
  const recovery = useAppStore((s) => s.recoveryMode)
  const [scope, setScope] = useState<CommitmentScope>(initialScope)
  const [date, setDate] = useState(selectedDate)
  const [history, setHistory] = useState(false)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [error, setError] = useState('')
  const now = new Date()
  const range = commitmentRange(scope, date)
  const scheduledById = new Map(data.weekEvents.map((event) => [event.commitmentId, event]))
  const rows = (data.commitments ?? []).map((item) => {
    const scheduled = scheduledById.get(item.id)
    const today = commitmentToday(now, item.timeZone)
    return { item, scheduled, today, status: getCommitmentStatus(item, today, Boolean(scheduled)) }
  }).filter(({ item, status }) => history || status === 'grace' || status === 'expired' ||
    (item.scope === scope && range && item.startDate <= range.endDate && item.endDate >= range.startDate))
  const close = (): void => setDialog(null)

  return <section className="weekly-page planner-page" aria-label="待排事项">
    <div className="planner-controls planner-card">
      <button type="button" aria-pressed={scope === 'day'} className="modal-btn" onClick={() => setScope('day')}>按日</button>
      <button type="button" aria-pressed={scope === 'week'} className="modal-btn" onClick={() => setScope('week')}>按周</button>
      <label>{scope === 'day' ? '日期' : '选周'} <input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
      <label><input type="checkbox" checked={history} onChange={(event) => setHistory(event.target.checked)} /> 全部记录</label>
      <button type="button" className="modal-btn primary planner-bind" disabled={!data.events.length || recovery} onClick={() => setDialog({ kind: 'bind' })}>
        <Link2 size={16} aria-hidden="true" /> 绑定事项
      </button>
    </div>
    <div className="planner-commitment-list">
      {!rows.length && <p className="planner-muted planner-card">{data.events.length ? '所选日期没有待排事项。' : '创建四象限卡片后，即可绑定为待排事项。'}</p>}
      {rows.map(({ item, scheduled, today, status }) => {
        const open = status === 'pending' || status === 'scheduled'
        const completable = today >= item.startDate && (open || status === 'grace' || status === 'expired')
        const penalty = previewCommitmentPenalty(item, today)
        return <article className="planner-course planner-card planner-commitment" key={item.id}
          style={{ '--planner-item-color': QUADRANT_META[item.quadrant].color } as CSSProperties}>
          <strong>{item.title}</strong>
          <span>{QUADRANT_META[item.quadrant].label} · {statusLabels[status]} · {dateRange(item)}
            {item.durationMin !== undefined ? ` · 预计 ${formatDuration(item.durationMin)}` : ''}
          </span>
          {scheduled && <span>安排 {scheduled.date} {minutesToLabel(scheduled.startMin)}–{minutesToLabel(scheduled.endMin)}</span>}
          {status === 'grace' && <span>补录截止 {commitmentGraceEndDate(item)}</span>}
          {item.completion && <span>实际完成 {item.completion.actualDate}</span>}
          {penalty && <span>娱币预演 {penalty.deltaLT}</span>}
          <div className="planner-actions">
            {open && !recovery && <>
              <button type="button" className="modal-btn primary" onClick={() => setDialog({ kind: 'schedule', item })}>
                <CalendarPlus size={14} aria-hidden="true" /> {scheduled ? '改排' : '安排'}
              </button>
              <button type="button" className="modal-btn" onClick={() => setDialog({ kind: 'window', item })}>调整期限</button>
              {scheduled && <button type="button" className="modal-btn" onClick={() => setDialog({ kind: 'unschedule', item })}>移出日程</button>}
              <button type="button" className="modal-btn" onClick={() => setDialog({ kind: 'cancel', item })}>取消绑定</button>
            </>}
            {completable && !recovery && <button type="button" className="modal-btn" onClick={() => setDialog({ kind: 'complete', item })}>
              {status === 'grace' ? '补录完成' : status === 'expired' ? '记录补做' : '标记完成'}
            </button>}
            {scheduled && <button type="button" className="modal-btn" onClick={() => onOpenDay(scheduled.date)}>查看日程</button>}
            {data.events.some((card) => card.id === item.quadrantEventId) &&
              <button type="button" className="modal-btn" onClick={() => locate(item.quadrantEventId)}>查看原卡</button>}
          </div>
        </article>
      })}
    </div>
    {error && <p className="planner-error" role="alert">{error}</p>}
    <AnimatePresence>
      {(dialog?.kind === 'bind' || dialog?.kind === 'window') && <CommitmentBindingDialog key="commitment-binding"
        selectedDate={date || dateKey(now)} commitment={dialog.kind === 'window' ? dialog.item : undefined}
        onClose={close} onSaved={(_id, nextScope, nextDate) => { setScope(nextScope); setDate(nextDate); setError('') }} />}
      {dialog?.kind === 'schedule' && <CommitmentScheduleDialog key="commitment-schedule"
        commitment={dialog.item} selectedDate={date} onClose={close} onSaved={() => setError('')} />}
      {dialog?.kind === 'complete' && <CommitmentCompletionDialog key="commitment-completion"
        commitment={dialog.item} source="commitments" onClose={close} />}
      {dialog?.kind === 'cancel' && <ConfirmDialog key="commitment-cancel" message={`取消「${dialog.item.title}」的绑定？`}
        onCancel={close} onConfirm={() => {
          if (!cancel(dialog.item.id)) setError('该事项的修改期限已结束。')
        }} />}
      {dialog?.kind === 'unschedule' && <ConfirmDialog key="commitment-unschedule" message={`把「${dialog.item.title}」移出日程？`}
        onCancel={close} onConfirm={() => {
          const scheduled = scheduledById.get(dialog.item.id)
          if (scheduled) unschedule(scheduled.id)
        }} />}
    </AnimatePresence>
  </section>
}
