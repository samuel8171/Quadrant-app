import { AnimatePresence } from 'motion/react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import DayView from '../components/weekly/DayView'
import WeekOverview, { WeekOverviewControls } from '../components/weekly/WeekOverview'
import TimetablePage from './TimetablePage'
import CommitmentsPage from './CommitmentsPage'
import SettleCard from '../components/money/SettleCard'
import SettlePanel from '../components/money/SettlePanel'
import { addDays, dateKey, mondayOf, parseDateKey } from '../lib/weekRules'
import { pendingDays } from '../../../shared/money'
import { useAppStore } from '../state/appStore'
import '../styles/planner.css'

type WeeklyView = { kind: 'week'; monday: Date } | { kind: 'day'; date: string }
const plannerSections = [['week', '周计划'], ['courses', '课表'], ['commitments', '待排事项']] as const
type PlannerSection = typeof plannerSections[number][0]
type PlannerSelection = { section: PlannerSection; entry?: 'from-left' | 'from-right' }

/**
 * 周计划页 —— 同时是**日结卡片的宿主**（spec 7.1：卡片常驻在周计划页顶部）。
 *
 * 卡片只在这一页出现：它是「时间即金钱」唯一的日常入口，挂在用户每天都会打开的
 * 视图上比单开一个页面更贴合使用动线。周视图与日视图都要显示它（这里用一个
 * `.weekly-shell` 包住两者），否则从周视图点进某一天卡片就消失了。
 */
export default function WeeklyPage(): JSX.Element {
  const [view, setView] = useState<WeeklyView>({ kind: 'week', monday: mondayOf(new Date()) })
  const [{ section, entry }, setSelection] = useState<PlannerSelection>({ section: 'week' })
  const [commitmentScope, setCommitmentScope] = useState<'day' | 'week'>('day')
  const [closing, setClosing] = useState(false)
  const [backAnim, setBackAnim] = useState(false)
  const [weekSlide, setWeekSlide] = useState<'left' | 'right' | null>(null)
  const [daySlide, setDaySlide] = useState<'left' | 'right' | null>(null)
  const [settleOpen, setSettleOpen] = useState(false)
  /**
   * 非 null = 正在为日结的**分支 B** 补计划：这一天的日视图要多出一个右上角「完成」，
   * 点它回到日结页（spec R2 §4.3）。离开日视图时清掉，正常浏览日视图不再显示该按钮。
   */
  const [backfill, setBackfill] = useState<string | null>(null)

  const money = useAppStore((s) => s.data.money)
  const plannerTarget = useAppStore((s) => s.plannerTarget)
  const clearPlannerTarget = useAppStore((s) => s.clearPlannerTarget)

  /*
   * 待结算天数。`money` 的引用只要没变（store 每次改动都换新对象）就不重算，
   * 所以周视图/日视图之间的切换、动画重渲染都不会反复跑选择器。
   * 关闭开关或从未启用时恒为 0，卡片随之不渲染。
   *
   * `today` 每次渲染都现算、并进依赖（与 `SettlePanel`、`MinePage` 取法一致）：
   * 若只在 `[money]` 上记忆，跨零点后卡片计数会一直停在旧值，直到 `money` 再次变化
   * （往往要等到用户结算某一天），与面板当场算出的数字对不上。不引入轮询定时器 ——
   * 理由同 `MinePage`：`today` 只在渲染时有意义，而本页在交互/状态变化时必然重渲染。
   */
  const today = dateKey(new Date())
  const selectedDate = view.kind === 'day' ? view.date :
    dateKey(mondayOf(new Date())) === dateKey(view.monday) ? today : dateKey(view.monday)
  const pendingCount = useMemo(
    () => (money?.enabled === true ? pendingDays(money, today).length : 0),
    [money, today]
  )

  const selectSection = useCallback((next: PlannerSection, resetEntry = false): void => {
    setSelection((current) => {
      if (current.section === next) return resetEntry && current.entry ? { section: next } : current
      const previousIndex = plannerSections.findIndex(([key]) => key === current.section)
      const nextIndex = plannerSections.findIndex(([key]) => key === next)
      return { section: next, entry: nextIndex > previousIndex ? 'from-right' : 'from-left' }
    })
  }, [])

  useEffect(() => {
    if (!plannerTarget) return
    setBackfill(null)
    setClosing(false)
    setWeekSlide(null)
    setDaySlide(null)
    setView({ kind: 'day', date: plannerTarget.date })
    selectSection(plannerTarget.kind === 'courses' || plannerTarget.kind === 'commitments' ? plannerTarget.kind : 'week', true)
    setSettleOpen(plannerTarget.kind === 'settlement' && pendingCount > 0)
    if (plannerTarget.kind === 'commitments') setCommitmentScope(plannerTarget.scope ?? 'day')
    clearPlannerTarget()
  }, [plannerTarget, pendingCount, clearPlannerTarget, selectSection])

  const openDay = (key: string): void => {
    selectSection('week', true)
    setBackAnim(false)
    setDaySlide(null)
    setView({ kind: 'day', date: key })
  }

  const closeDay = (): void => {
    setBackfill(null)
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) finishClose()
    else setClosing(true)
  }

  const finishClose = (): void => {
    if (view.kind !== 'day') return
    const day = parseDateKey(view.date)
    selectSection('week', true)
    setClosing(false)
    setBackAnim(true)
    setView({ kind: 'week', monday: mondayOf(day) })
  }

  const shiftDay = (n: number): void => {
    if (view.kind !== 'day') return
    setDaySlide(n > 0 ? 'left' : 'right')
    setView({ kind: 'day', date: dateKey(addDays(parseDateKey(view.date), n)) })
  }

  const shiftWeek = (weeks: number): void => {
    if (view.kind !== 'week') return
    setWeekSlide(weeks > 0 ? 'left' : 'right')
    setView({ kind: 'week', monday: addDays(view.monday, weeks * 7) })
  }

  /**
   * 日结分支 B 的去程（spec R2 §4.3）：面板收起、视图切到该日的**时间轴**（日视图）。
   * 复用既有编辑器，不新建界面；`backfill` 让日视图多出一个右上角「完成」。
   */
  const openDayForBackfill = (date: string): void => {
    selectSection('week', true)
    setBackfill(date)
    setSettleOpen(false)
    setBackAnim(false)
    setDaySlide(null)
    setView({ kind: 'day', date })
  }

  /** 日结分支 B 的回程：关掉补计划态、把日结面板重新打开（它仍会落在最早的那一天）。 */
  const finishBackfill = (): void => {
    setBackfill(null)
    setSettleOpen(true)
  }

  const content =
    view.kind === 'day' ? (
      <DayView
        date={parseDateKey(view.date)}
        onBack={closeDay}
        onShiftDay={shiftDay}
        onComplete={backfill ? finishBackfill : undefined}
        className={closing ? 'day-close' : entry ? undefined : 'day-open'}
        slideClass={daySlide ? `day-slide-${daySlide}` : undefined}
        onAnimationEnd={(e) => {
          if (closing && e.target === e.currentTarget &&
            (e.animationName === 'day-close' || e.animationName === 'glass-page-exit')) finishClose()
        }}
      />
    ) : (
      <WeekOverview
        monday={view.monday}
        onOpenDay={openDay}
        onOpenCommitments={() => selectSection('commitments')}
        className={backAnim && !entry ? 'page-enter-left' : undefined}
        slideClass={weekSlide ? `week-slide-${weekSlide}` : undefined}
      />
    )

  return (
    <div className="weekly-shell">
      {!backfill && <header className="planner-header">
        <nav className="planner-nav" aria-label="计划表页面">
          {plannerSections.map(([key, label]) => <button key={key} type="button" aria-pressed={section === key}
            onClick={() => selectSection(key)}>{label}</button>)}
        </nav>
        {section === 'week' && view.kind === 'week' && <WeekOverviewControls monday={view.monday} onShift={shiftWeek} />}
      </header>}
      <div className="planner-body" key={section} data-planner-direction={entry}>
        {section === 'week' && <><SettleCard count={pendingCount} onOpen={() => setSettleOpen(true)} />{content}</>}
        {section === 'courses' && <TimetablePage key={selectedDate} selectedDate={selectedDate} onOpenWeek={(date) => {
          setView({ kind: 'week', monday: mondayOf(parseDateKey(date)) })
          selectSection('week')
        }} />}
        {section === 'commitments' && <CommitmentsPage key={`${selectedDate}:${commitmentScope}`} selectedDate={selectedDate} initialScope={commitmentScope} onOpenDay={openDay} />}
      </div>
      <AnimatePresence>{settleOpen && (
        <SettlePanel key="settle-panel" onClose={() => setSettleOpen(false)} onOpenDay={openDayForBackfill} />
      )}
      </AnimatePresence>
    </div>
  )
}
