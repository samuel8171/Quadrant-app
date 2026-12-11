import { create } from 'zustand'
import type {
  AppData,
  EventGroup,
  LedgerDay,
  LedgerEntry,
  MoneyConfig,
  MoneyState,
  Quadrant,
  QuadrantEvent,
  ReviewDraft,
  WeekEvent,
  WeekPreset
} from '../../../shared/types'
import { defaultData } from '../../../shared/defaults'
import { addDays, dateKey, parseDateKey } from '../../../shared/dateKey'
import { validTimetable, type Timetable } from '../../../shared/timetable'
import {
  cancelCommitment,
  commitmentDateMatches,
  commitmentToday,
  createCommitment,
  findOpenCommitmentForCard,
  isFutureCommitmentSlot,
  recordCommitmentCompletion,
  rescheduleCommitment,
  selectCommitmentsForSettlement,
  type Commitment,
  type CommitmentScope,
  type CommitmentSource
} from '../../../shared/commitments'
import {
  DEFAULT_MONEY_CONFIG,
  abandonExpiredDays,
  canBillCommitmentOnDate,
  costOfEntry,
  dayLimitOf,
  ensureLedgerDays,
  ensureWeekRollover,
  isEventBilledOn,
  isFreeUnplannedSettlement,
  leisureDelta,
  nightMinutesOf,
  previousLatePhone,
  quadrantEntryOf,
  settleDay
} from '../../../shared/money'
import * as eventRules from '../lib/eventRules'
import * as goalRules from '../lib/goalRules'
import * as quadrantSync from '../lib/quadrantSync'
import * as weekRules from '../lib/weekRules'
import { reviewDirty } from '../lib/reviewRules'
import { boundsForEvents, clampEventToQuadrant, DEFAULT_WORLD_BOUNDS, EVENT_HEIGHT_UNITS, MIN_EVENT_WIDTH_UNITS, type ViewState } from '../lib/quadrantMath'
import { createSnapshotSync } from '../lib/snapshotSync'
import { getPlatformApi, isDesktopRuntime } from '../lib/platformApi'
import {
  announceSync,
  fetchCloudData,
  fetchCloudMeta,
  hasCloudSession,
  pushCloudData
} from '../lib/cloudSync2'
import {
  buildSyncDetail,
  countEntities,
  formatSyncDetail,
  type SyncAction
} from '../lib/syncSummary'
import { isCloudChangedElsewhere, readSyncMeta } from '../lib/syncMeta'

export type Page = 'goals' | 'quadrant' | 'weekly' | 'review' | 'mine'
export type PlannerTarget = { kind: 'courses' | 'day' | 'commitments' | 'settlement'; date: string; scope?: 'day' | 'week' }

function withQuadrantLayout(current: AppData, events: QuadrantEvent[], eventGroups = current.eventGroups): AppData {
  const base = current.canvasBounds ?? DEFAULT_WORLD_BOUNDS
  const widths = new Map<string, number>()
  for (const event of events) {
    if (event.groupId) {
      widths.set(event.groupId, Math.max(widths.get(event.groupId) ?? MIN_EVENT_WIDTH_UNITS, event.width))
    }
  }
  const anchors = (eventGroups ?? []).map((group) => ({
    x: group.anchorX, y: group.anchorY, width: widths.get(group.id) ?? MIN_EVENT_WIDTH_UNITS
  }))
  const required = boundsForEvents([...events, ...anchors], base)
  const expanded = required.minX < base.minX || required.minY < base.minY ||
    required.maxX > base.maxX || required.maxY > base.maxY
  return { ...current, events, eventGroups, ...(expanded ? { canvasBounds: required } : {}) }
}

function pruneEmptyEventGroups(events: QuadrantEvent[], groups: EventGroup[] | undefined): EventGroup[] | undefined {
  if (!groups) return groups
  const used = new Set(events.map((event) => event.groupId).filter((id): id is string => Boolean(id)))
  const next = groups.filter((group) => used.has(group.id))
  return next.length === groups.length ? groups : next
}

function setEventQuadrant(event: QuadrantEvent, quadrant: Quadrant): QuadrantEvent {
  return clampEventToQuadrant({ ...event, quadrant }, { zoom: 1, panX: 0, panY: 0 })
}

function positionInQuadrant(x: number, y: number, width: number, from: Quadrant, to: Quadrant): { x: number; y: number } {
  const left = (quadrant: Quadrant): boolean => quadrant === 2 || quadrant === 3
  const top = (quadrant: Quadrant): boolean => quadrant === 1 || quadrant === 2
  return {
    x: left(from) === left(to) ? x : -x - width,
    y: top(from) === top(to) ? y : EVENT_HEIGHT_UNITS - y
  }
}

function placeGroupAnchor(group: EventGroup, quadrant: Quadrant, point: { x: number; y: number }): EventGroup {
  const anchor = setEventQuadrant({ id: group.id, text: '', remark: '', quadrant,
    ...point, width: MIN_EVENT_WIDTH_UNITS, createdAt: '' }, quadrant)
  return { ...group, anchorQuadrant: quadrant, anchorX: anchor.x, anchorY: anchor.y }
}

/**
 * 日结面板三问的答案 —— **日级**输入，不属于任何单条条目。
 *
 * 它们与 `entries` 一起交给 `settleDay`：`videoMin` / `gameMin` 是本日两条纯消费
 * （只扣娱币），`latePhone` 是本日对「昨天 24:00 后有没有刷手机」的答案（**记在本日、
 * 扣在次日**）。三个字段都必须随每次结算一起透传，漏传任一都会被 `settleDay` 的缺省值
 * 静默抹成 0 / false（见 `confirmNight` 的重跑）。
 */
export interface DayAnswers {
  videoMin: number
  gameMin: number
  latePhone: boolean
}

export interface CloudConfirmation {
  ownerId?: string
  revision: string | null
  local: AppData
}

export interface CloudInspect {
  confirmation?: CloudConfirmation
  ok: boolean
  /** 差异摘要正文（失败时是错误原因）。 */
  detail: string
  /** 摘要中是否含需要用户额外注意的警示。 */
  hasWarning: boolean
}

interface CommitmentWindowFields {
  scope: CommitmentScope
  date: string
  durationMin?: number
}

type CommitmentSlot = Pick<WeekEvent, 'date' | 'startMin' | 'endMin'>
type CompletionBilling = { actualMin: number; nowMin: number }

interface AppState {
  data: AppData
  page: Page
  activeGoalId: string | null
  loaded: boolean
  storageNotice: string
  recoveryMode: boolean
  hasConflictCopies: boolean
  init: () => Promise<void>
  inspectCloud: (action: SyncAction) => Promise<CloudInspect>
  pushToCloud: (confirmation: CloudConfirmation) => Promise<{ ok: boolean; message: string }>
  pullFromCloud: (confirmation: CloudConfirmation) => Promise<{ ok: boolean; message: string }>
  /** 前台恢复 / 网络恢复时对账一次。 */
  syncOnResume: () => Promise<void>
  setPage: (page: Page) => void
  quadrantCardToOpen: string | null
  openQuadrantCard: (id: string) => void
  clearQuadrantCardToOpen: () => void
  openGoal: (id: string) => void
  closeGoal: () => void
  addGoal: (type: 'long' | 'short', title: string) => void
  toggleGoal: (id: string) => void
  updateGoalTitle: (id: string, title: string) => void
  updateGoalRemark: (id: string, remark: string) => void
  deleteGoal: (id: string) => void
  addGroup: (goalId: string) => void
  renameGroup: (goalId: string, group: number, title: string) => void
  removeGroup: (goalId: string, group: number) => void
  addSubtask: (goalId: string, title: string, group: number) => void
  toggleSubtask: (goalId: string, subtaskId: string) => void
  updateSubtaskTitle: (goalId: string, subtaskId: string, title: string) => void
  updateSubtaskRemark: (goalId: string, subtaskId: string, remark: string) => void
  deleteSubtask: (goalId: string, subtaskId: string) => void
  addEvent: (text: string, quadrant: Quadrant, worldX: number, worldY: number, view: ViewState) => void
  updateEvent: (id: string, patch: Partial<QuadrantEvent>, view: ViewState) => void
  deleteEvent: (id: string, cancelBinding?: boolean) => void
  moveEvent: (id: string, worldX: number, worldY: number, view: ViewState) => void
  moveEventToQuadrant: (id: string, quadrant: Quadrant) => void
  createEventGroupWithEvents: (fields: Omit<EventGroup, 'id'>, eventIds: string[], moveEventId?: string, quadrant?: Quadrant) => string
  renameEventGroup: (id: string, name: string) => void
  assignEventToGroup: (eventId: string, groupId: string | undefined, quadrant?: Quadrant, targetPoint?: { x: number; y: number }) => void
  moveEventGroup: (eventId: string, quadrant: Quadrant, deltaX?: number, deltaY?: number, anchorPoint?: { x: number; y: number }) => void
  moveEventGroupAnchor: (groupId: string, x: number, y: number) => void
  copyEvent: (id: string) => void
  cutEvent: (id: string) => void
  pasteEvent: (view: ViewState, targetX?: number, targetY?: number) => void
  applyEscalations: () => void
  addPreset: (fields: {
    title: string
    color: string
    quadrant: Quadrant
    durationMin: number
    remark: string
  }) => void
  updatePreset: (id: string, patch: Partial<WeekPreset>) => void
  deletePreset: (id: string) => void
  /**
   * 按给定的 id 全序列重排预设 —— 预设列表的**显示顺序就是 `weekPresets` 的数组顺序**。
   *
   * 顺序未变时是空操作（`reorderPresetsInList` 原对象返回）：拖动一次却没跨过中线、
   * 或上移已在首位的项，都不该白写一次盘、白推一次云。
   */
  setPresetOrder: (ids: string[]) => void
  addWeekEvent: (fields: {
    date: string
    title: string
    color: string
    quadrant: Quadrant
    startMin: number
    endMin: number
    remark: string
    presetId?: string
    showInQuadrant?: boolean
  }) => WeekSyncResult
  updateWeekEvent: (id: string, patch: Partial<WeekEvent>) => WeekSyncResult
  deleteWeekEvent: (id: string) => void
  moveWeekEvent: (id: string, startMin: number) => void
  setWeekCounterOffset: (offset: number) => void
  setTimetable: (timetable: Timetable) => boolean
  bindCommitment: (cardId: string, fields: CommitmentWindowFields & { timeZone: string }) => string | null
  changeCommitmentWindow: (id: string, fields: CommitmentWindowFields) => boolean
  scheduleCommitment: (id: string, slot: CommitmentSlot) => boolean
  cancelCommitment: (id: string) => boolean
  completeCommitment: (id: string, actualDate: string, source: CommitmentSource, billing?: CompletionBilling) => boolean
  saveNow: () => Promise<void>
  reviewDraft: ReviewDraft
  reviewEdit: ReviewDraft
  pendingPage: Page | null
  setReviewEdit: (patch: Partial<ReviewDraft>) => void
  saveReviewDraft: () => void
  discardReviewDraft: () => void
  requestPage: (page: Page) => void
  plannerTarget: PlannerTarget | null
  openPlannerTarget: (target: PlannerTarget) => void
  clearPlannerTarget: () => void
  resolveLeave: (action: 'save' | 'discard' | 'cancel') => void
  setMoneyEnabled: (enabled: boolean) => void
  rolloverMoneyWeek: () => void
  /** 补出 `[今天 − 7, 今天)` 里每一天的未结算日账本（日结卡片的入口）。 */
  materializeLedgerDays: () => void
  /** 把掉出 7 天窗口仍未结算的日账本按满额扣款并冻结（spec R2 §4「逾期即放弃」）。 */
  abandonExpiredLedgerDays: () => void
  /**
   * 用 `entries` + 日级答案 `answers` 结算 `date`（Task 8 的正向路径，快照只有这里能首次冻结）。
   *
   * 无计划之日若会被结算成 0 花费，本动作直接拒绝（见 `isFreeUnplannedSettlement`）。
   */
  commitDaySettlement: (date: string, entries: LedgerEntry[], answers: DayAnswers) => void
  /** 把 `date` 申报为**休息日**并当场结算（spec R2 §4.3 的分支 A，固定扣 64 币、娱币不动）。 */
  markRestDay: (date: string, answers: DayAnswers) => void
  /** 把一条计划外条目追加进 `date`（未结算）的账本。 */
  addUnplannedEntry: (date: string, entry: LedgerEntry) => void
  /**
   * 象限事件「标记完成」：**记账可选、卡片离场必做**（spec 7.4）。
   *
   * `answer.billable` 为真时，为今天记一条 `kind: 'planned'` 的条目；无论真假，
   * 这一张 `QuadrantEvent` 都会被删除，并解除它与周计划事件之间的镜像链接。
   * 「删除」是需求里「标记完成并确认是否计时后应该消失」的直接落点 —— 用户已经在
   * 气泡里回答过那一问，把卡片留在原地会让人以为没生效。
   *
   * 删除必须和记账放进**同一次 `set`**：分两次写会让界面出现"卡片没了但账还没记上"
   * 的中间态，也让一次落盘变成两次。
   *
   * 记账侧两道闸不变：
   * - **当天已结算** → 不记账（已冻结的一天只能由 `confirmNight` 改动），但卡片照样删；
   * - **当天已为同一事件记过账** → 不重复记账（判据见 `isEventBilledOn`）。
   *
   * `nowMin` 与 `date` 都由气泡（页面）传入，**不在这里现取时钟**：气泡里的实时预览
   * 用的是同一个 `nowMin`，而 `alreadyBilled` 用的是同一个 `date`，整条路径必须跑在
   * 同一个时钟、同一个日期上（见 `QuadrantPage` 的跨零点说明）。
   */
  completeQuadrantEvent: (
    event: QuadrantEvent,
    answer: { billable: boolean; actualMin: number },
    nowMin: number,
    date: string
  ) => boolean
  /** 深夜补记：回写 `previousDate` 这一份**已结算**快照（全库唯一例外，见实现处注释）。 */
  confirmNight: (previousDate: string, answer: { worked: boolean; endMin?: number }) => void
}

let clipboard: QuadrantEvent | null = null

export function hasClipboardEvent(): boolean {
  return clipboard !== null
}

export type WeekSyncResult = { ok: true } | { ok: false; reason: 'quadrant-full' | 'commitment-schedule' }

function validCommitmentSlot(commitment: Commitment, slot: CommitmentSlot, now: Date): boolean {
  return !commitment.completion && !commitment.canceledAt &&
    commitmentDateMatches(commitment, slot.date) &&
    Number.isSafeInteger(slot.startMin) && Number.isSafeInteger(slot.endMin) &&
    slot.startMin >= weekRules.DAY_START_MIN && slot.endMin <= weekRules.DAY_END_MIN &&
    slot.endMin - slot.startMin >= weekRules.MIN_DURATION_MIN &&
    weekRules.validateEventTimes(slot.startMin, slot.endMin) === null &&
    isFutureCommitmentSlot(commitment.timeZone, slot, now)
}

function writeCommitment(data: AppData, commitment: Commitment, weekEvents = data.weekEvents): AppData {
  const commitments = data.commitments ?? []
  const exists = commitments.some((item) => item.id === commitment.id)
  return {
    ...data, version: 3, weekEvents,
    commitments: exists
      ? commitments.map((item) => item.id === commitment.id ? commitment : item)
      : [...commitments, commitment]
  }
}

function preservePastSchedule(events: WeekEvent[], commitment: Commitment, now: Date): WeekEvent[] {
  return events.filter((event) => event.commitmentId !== commitment.id ||
    !isFutureCommitmentSlot(commitment.timeZone, event, now))
}

function withQuadrantBilling(
  data: AppData, event: Pick<QuadrantEvent, 'id' | 'text' | 'quadrant'>, date: string,
  billing: CompletionBilling, commitmentId?: string
): AppData {
  const money = data.money
  if (money?.enabled !== true || !Number.isSafeInteger(billing.actualMin) || billing.actualMin < 0 ||
      !Number.isFinite(billing.nowMin)) return data
  const existing = money.days.find((day) => day.date === date)
  if (existing?.settledAt != null || isEventBilledOn(money.days, date, event.id)) return data
  if (commitmentId && money.days.some((day) => day.entries.some((entry) => entry.commitmentId === commitmentId))) return data

  const entry = quadrantEntryOf({ id: crypto.randomUUID(), event, ...billing }, money.config)
  if (commitmentId) entry.commitmentId = commitmentId
  const day: LedgerDay = existing
    ? { ...existing, entries: [...existing.entries, entry] }
    : {
        date, settledAt: null, entries: [entry], videoMin: 0, gameMin: 0, latePhone: false,
        dayLimit: 0, spentTC: 0, overdraft: 0, deltaLT: 0, nightPending: true, isRestDay: false
      }
  return { ...data, money: { ...money, days: upsertLedgerDay(money.days, day) } }
}

function maintainLedger(): void {
  const state = useAppStore.getState()
  state.materializeLedgerDays()
  state.abandonExpiredLedgerDays()
  state.rolloverMoneyWeek()
}

const snapshotSync = createSnapshotSync({
  platform: getPlatformApi,
  desktop: isDesktopRuntime,
  current: () => useAppStore.getState().data,
  install: (data, recoveryMode = false) => useAppStore.setState({ data, loaded: true, recoveryMode }),
  maintain: maintainLedger,
  report: (storageNotice) => useAppStore.setState({ storageNotice }),
  conflictCopyAvailable: () => useAppStore.setState({ hasConflictCopies: true }),
  cloud: {
    hasSession: hasCloudSession,
    readMeta: fetchCloudMeta,
    read: fetchCloudData,
    write: pushCloudData,
    notify: announceSync
  }
})

function saveSoon(data: AppData): void {
  snapshotSync.edit(data)
}

export function resetSyncGate(): void {
  snapshotSync.resetForTests()
}

/**
 * 把一条日账本按日期升序写回账本数组，**同日的旧记录整体替换**。
 *
 * 「整体替换」正是结算的语义：一天的快照是原子的，不存在「半个快照」。
 * 日账本的唯一真源是 `date`，`upsert` 而不是 `push` 才能保证重复结算（异常重入）
 * 不会在同一天留下两条记录。
 */
function upsertLedgerDay(days: LedgerDay[], day: LedgerDay): LedgerDay[] {
  const next = days.filter((d) => d.date !== day.date)
  next.push(day)
  next.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  return next
}

/**
 * 结算 `date` 时该带入的「前一日透支额」。
 *
 * 透支只带入**次日**（与 `settleDay` / `selectMoneyStats` 同一条规则），所以这里只看
 * 日历上的昨天：昨天没有账本 → 0；昨天已结算 → 直接取冻结快照的 `overdraft`。
 *
 * 「昨天未结算」这一支在正常路径上到不了 —— 结算按最早优先，昨天必定已结算。
 * 保留它是为了让异常输入也算出正确的额度，而不是悄悄按 0 处理（那会把额度算高）。
 */
function carriedOverdraft(money: MoneyState, date: string): number {
  const prevDate = dateKey(addDays(parseDateKey(date), -1))
  const prev = money.days.find((d) => d.date === prevDate)
  if (!prev) return 0
  if (prev.settledAt !== null) return prev.overdraft
  const limit = dayLimitOf(carriedOverdraft(money, prevDate), money.config)
  const spent = prev.entries.reduce(
    (sum, e) =>
      sum + costOfEntry({ actualMin: e.actualMin, nightMin: e.nightMin, quadrant: e.quadrant }, money.config),
    0
  )
  return Math.max(0, spent - limit)
}

/**
 * 深夜补记条目：从 `nightStartMin`（23:30）起算、到 `endMin` 结束的那一段，
 * **扣除当天已经计过费的深夜分钟**（`alreadyNightMin`）—— 见下面的不变量。
 *
 * `endMin` 是「持续到几点」的钟点（自 0 点起算）；不大于 `nightEndMin`（06:00）即
 * 跨过零点，加 1440 归一。时长上限一个深夜窗口（390 分钟）——
 * 补记只回答「深夜还在做什么」，超过窗口的部分不属于这一问。
 *
 * 记成 `kind: 'unplanned'`：这段工作没有计划基准（`plannedMin` 只能为 null），
 * 因此按 `leisureDelta` 的口径它不参与娱币，只按时长计 TC（深夜部分带倍率）。
 *
 * **不变量（终审裁定的那一句）：同一段深夜分钟只许计一次费。**
 * 实时计费（象限事件完成）与次日深夜补记是两条**各自都正确**的路径，但它们的合成
 * 会把同一分钟收两遍：卡片 23:45 完成、报 2 小时 ⇒ 条目覆盖 21:45–23:45，其中
 * 23:30–23:45 已按「深夜 × 象限倍率」计入当天 `spentTC`；次日补记答「直到 00:00」
 * 时，窗口 23:30–00:00 又会把 23:30–23:45 再收一遍 —— 用户只是如实回答了一句话。
 *
 * 兑现方式：补记可计分钟 = 窗口内分钟 − 当天**已计**深夜分钟（各条 `nightMin` 之和）。
 * 减完 ≤ 0 即这一段已被完全覆盖，返回 `null`（`confirmNight` 据此不追加条目，
 * 但仍照常清 `nightPending` —— 这一问已经问过了，不能因此把周滚动永久堵死）。
 *
 * 为什么用「`nightMin` 之和」而不是逐条算重叠区间：`LedgerEntry` 不存开始时刻，
 * 补记侧无从还原每条深夜分钟落在窗口的哪一段，只有总量可用。这一天里能落进本窗口的
 * 深夜分钟本就集中在 [23:30, 24:00) 这一段连续区间，扣总量与扣实际重叠是同一个数；
 * 而任一分钟一旦被扣，就绝不会被补记重复计费 —— 这正是本裁定要守的那条线。
 */
function buildNightEntry(
  endMin: number,
  alreadyNightMin: number,
  config: MoneyConfig
): LedgerEntry | null {
  const window = config.nightEndMin + 1440 - config.nightStartMin
  const normalizedEnd = endMin <= config.nightEndMin ? endMin + 1440 : endMin
  const claimed = Math.max(1, Math.min(normalizedEnd - config.nightStartMin, window))
  // 扣掉当天已计的深夜分钟；≤ 0 表示这段已被完全覆盖，不记任何账（不重复收费）。
  const actualMin = claimed - alreadyNightMin
  if (actualMin <= 0) return null
  const nightMin = nightMinutesOf({ startMin: config.nightStartMin, actualMin }, config)
  return {
    id: crypto.randomUUID(),
    kind: 'unplanned',
    sourceId: null,
    title: '深夜做事',
    quadrant: null,
    plannedMin: null,
    actualMin,
    done: true,
    nightMin,
    costTC: costOfEntry({ actualMin, nightMin, quadrant: null }, config),
    deltaLT: leisureDelta(
      { kind: 'unplanned', done: true, actualMin, plannedMin: null },
      config
    )
  }
}

/**
 * 某一天账本里**已经计过费**的深夜分钟（各条 `nightMin` 之和）—— 深夜补记的扣减基数。
 *
 * 抽成命名函数而不是在 `confirmNight` 里内联 `reduce`：它是上面那条不变量的唯一实现，
 * 「哪些分钟不能再收」这个问题只能由它回答。休假日条目恒为空，和自然是 0 —— 无需特判。
 */
function billedNightMin(day: LedgerDay): number {
  return day.entries.reduce((sum, entry) => sum + entry.nightMin, 0)
}

export const useAppStore = create<AppState>((set, get) => ({
  data: defaultData(),
  page: 'goals',
  activeGoalId: null,
  loaded: false,
  storageNotice: '',
  recoveryMode: false,
  hasConflictCopies: false,
  reviewDraft: { completion: 0, quality: 0, stress: 0, text: '' },
  reviewEdit: { completion: 0, quality: 0, stress: 0, text: '' },
  pendingPage: null,
  plannerTarget: null,
  openPlannerTarget: (target) => {
    set({ plannerTarget: target })
    get().requestPage('weekly')
  },
  clearPlannerTarget: () => set({ plannerTarget: null }),

  init: () => snapshotSync.init(),

  inspectCloud: async (action) => {
    const local = get().data
    try {
      const meta = await readSyncMeta()
      const { ownerId, revision, updatedAt, data } = await snapshotSync.inspectCloud()
      const detail = buildSyncDetail({
        action,
        local: countEntities(local),
        cloud: data ? countEntities(data) : null,
        cloudUpdatedAt: updatedAt ?? revision,
        cloudChangedElsewhere: isCloudChangedElsewhere({ exists: revision !== null, revision }, meta),
        localDirty: meta.dirty || snapshotSync.hasPendingEdit()
      })
      return {
        ok: true,
        detail: formatSyncDetail(detail),
        hasWarning: detail.warning !== null,
        confirmation: { ownerId, revision, local }
      }
    } catch (error) {
      return {
        ok: false,
        detail: error instanceof Error ? error.message : '无法读取云端信息',
        hasWarning: true
      }
    }
  },

  pushToCloud: async (confirmation) => {
    try {
      await snapshotSync.push(confirmation.revision, confirmation.local, confirmation.ownerId)
      return { ok: true, message: '已上传到云端' }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : '上传失败' }
    }
  },

  pullFromCloud: async (confirmation) => {
    try {
      await snapshotSync.pull(confirmation.revision, confirmation.local, confirmation.ownerId)
      return { ok: true, message: '已从云端恢复' }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : '恢复失败' }
    }
  },

  syncOnResume: () => snapshotSync.resume(),

  setPage: (page) => set({ page }),
  quadrantCardToOpen: null,
  openQuadrantCard: (id) => set({ page: 'quadrant', quadrantCardToOpen: id }),
  clearQuadrantCardToOpen: () => set({ quadrantCardToOpen: null }),
  setReviewEdit: (patch) => set((s) => ({ reviewEdit: { ...s.reviewEdit, ...patch } })),
  saveReviewDraft: () => set((s) => ({ reviewDraft: s.reviewEdit })),
  discardReviewDraft: () => set((s) => ({ reviewEdit: s.reviewDraft })),
  requestPage: (page) => {
    const s = get()
    if (s.page === 'review' && reviewDirty(s.reviewEdit, s.reviewDraft)) {
      set({ pendingPage: page })
    } else {
      set({ page })
    }
  },
  resolveLeave: (action) => {
    const s = get()
    const target = s.pendingPage
    if (!target) return
    if (action === 'save') set({ reviewDraft: s.reviewEdit })
    if (action === 'discard') set({ reviewEdit: s.reviewDraft })
    if (action !== 'cancel') set({ page: target })
    else if (target === 'weekly') set({ plannerTarget: null })
    set({ pendingPage: null })
  },
  openGoal: (id) => set({ activeGoalId: id }),
  closeGoal: () => set({ activeGoalId: null }),

  addGoal: (type, title) => {
    const data = { ...get().data, goals: goalRules.addGoalToList(get().data.goals, type, title) }
    saveSoon(data)
    set({ data })
  },

  toggleGoal: (id) => {
    const data = { ...get().data, goals: goalRules.toggleGoalInList(get().data.goals, id) }
    saveSoon(data)
    set({ data })
  },

  updateGoalTitle: (id, title) => {
    const data = {
      ...get().data,
      goals: goalRules.updateGoalTitleInList(get().data.goals, id, title)
    }
    saveSoon(data)
    set({ data })
  },

  updateGoalRemark: (id, remark) => {
    const data = {
      ...get().data,
      goals: goalRules.updateGoalRemarkInList(get().data.goals, id, remark)
    }
    saveSoon(data)
    set({ data })
  },

  deleteGoal: (id) => {
    const data = { ...get().data, goals: goalRules.removeGoalFromList(get().data.goals, id) }
    saveSoon(data)
    set({ data })
  },

  addGroup: (goalId) => {
    const data = {
      ...get().data,
      goals: get().data.goals.map((g) => (g.id === goalId ? goalRules.addGroupToGoal(g) : g))
    }
    saveSoon(data)
    set({ data })
  },

  renameGroup: (goalId, group, title) => {
    const data = {
      ...get().data,
      goals: get().data.goals.map((g) =>
        g.id === goalId ? goalRules.renameGroupInGoal(g, group, title) : g
      )
    }
    saveSoon(data)
    set({ data })
  },

  removeGroup: (goalId, group) => {
    const data = {
      ...get().data,
      goals: get().data.goals.map((g) =>
        g.id === goalId ? goalRules.removeGroupFromGoal(g, group) : g
      )
    }
    saveSoon(data)
    set({ data })
  },

  addSubtask: (goalId, title, group) => {
    const data = {
      ...get().data,
      goals: get().data.goals.map((g) =>
        g.id === goalId ? goalRules.addSubtaskToGoal(g, title, group) : g
      )
    }
    saveSoon(data)
    set({ data })
  },

  toggleSubtask: (goalId, subtaskId) => {
    const data = {
      ...get().data,
      goals: get().data.goals.map((g) =>
        g.id === goalId ? goalRules.toggleSubtaskInGoal(g, subtaskId) : g
      )
    }
    saveSoon(data)
    set({ data })
  },

  updateSubtaskTitle: (goalId, subtaskId, title) => {
    const data = {
      ...get().data,
      goals: get().data.goals.map((g) =>
        g.id === goalId ? goalRules.updateSubtaskTitleInGoal(g, subtaskId, title) : g
      )
    }
    saveSoon(data)
    set({ data })
  },

  updateSubtaskRemark: (goalId, subtaskId, remark) => {
    const data = {
      ...get().data,
      goals: get().data.goals.map((g) =>
        g.id === goalId ? goalRules.updateSubtaskRemarkInGoal(g, subtaskId, remark) : g
      )
    }
    saveSoon(data)
    set({ data })
  },

  deleteSubtask: (goalId, subtaskId) => {
    const data = {
      ...get().data,
      goals: get().data.goals.map((g) =>
        g.id === goalId ? goalRules.removeSubtaskFromGoal(g, subtaskId) : g
      )
    }
    saveSoon(data)
    set({ data })
  },

  addEvent: (text, quadrant, worldX, worldY, view) => {
    const event = eventRules.createEvent(text, quadrant, worldX, worldY, view)
    const current = get().data
    const data = withQuadrantLayout(current, [...current.events, event])
    saveSoon(data)
    set({ data })
  },

  updateEvent: (id, patch, view) => {
    const current = get().data
    const events = eventRules.updateEventInList(current.events, id, patch, view)
    const data = withQuadrantLayout(current, events)
    saveSoon(data)
    set({ data })
  },

  deleteEvent: (id, cancelBinding) => {
    const current = get().data
    const events = eventRules.deleteEventFromList(current.events, id)
    let data: AppData = {
      ...current,
      events,
      eventGroups: pruneEmptyEventGroups(events, current.eventGroups),
      /*
       * 顺带解除周计划的镜像链接。**这不是可选的清理**：留着悬空的
       * `quadrantEventId` 会让用户下次编辑那条周事件时凭空长出一张新卡片
       * （见 `weekRules.unlinkQuadrantEvent` 的推导）。
       */
      weekEvents: weekRules.unlinkQuadrantEvent(current.weekEvents, id)
    }
    if (cancelBinding) {
      const now = new Date()
      const binding = findOpenCommitmentForCard(current.commitments ?? [], id)
      const canceled = binding && cancelCommitment(binding, now.toISOString())
      if (!canceled) return
      data = writeCommitment(data, canceled, preservePastSchedule(data.weekEvents, canceled, now))
    }
    saveSoon(data)
    set({ data })
  },

  moveEvent: (id, worldX, worldY, view) => {
    const current = get().data
    const events = eventRules.moveEvent(current.events, id, worldX, worldY, view)
    const data = withQuadrantLayout(current, events)
    saveSoon(data)
    set({ data })
  },

  moveEventToQuadrant: (id, quadrant) => {
    const current = get().data
    const target = current.events.find((event) => event.id === id)
    if (!target || target.quadrant === quadrant) return
    const point = positionInQuadrant(target.x, target.y, target.width, target.quadrant, quadrant)
    const events = current.events.map((event) => event === target ? setEventQuadrant({ ...event, ...point }, quadrant) : event)
    const data = withQuadrantLayout(current, events)
    saveSoon(data)
    set({ data })
  },

  createEventGroupWithEvents: (fields, eventIds, moveEventId, quadrant) => {
    const group: EventGroup = { ...fields, id: crypto.randomUUID(), name: fields.name.trim() }
    const current = get().data
    const ids = new Set(eventIds)
    const events = current.events.map((event) => {
      if (!ids.has(event.id)) return event
      const member = { ...event, groupId: group.id }
      if (event.id !== moveEventId || quadrant === undefined) return member
      return setEventQuadrant({ ...member, x: group.anchorX, y: group.anchorY }, quadrant)
    })
    const groups = pruneEmptyEventGroups(events, [...(current.eventGroups ?? []), group])
    const data = withQuadrantLayout(current, events, groups)
    saveSoon(data)
    set({ data })
    return group.id
  },

  renameEventGroup: (id, name) => {
    const groupName = name.trim()
    const data = {
      ...get().data,
      eventGroups: (get().data.eventGroups ?? []).map((group) => group.id === id ? { ...group, name: groupName } : group)
    }
    saveSoon(data)
    set({ data })
  },

  assignEventToGroup: (eventId, groupId, quadrant, targetPoint) => {
    const current = get().data
    const target = current.events.find((event) => event.id === eventId)
    const group = current.eventGroups?.find((item) => item.id === groupId)
    if (!target || (groupId !== undefined && !group)) return
    const { groupId: _previousGroup, ...independent } = target
    let updated: QuadrantEvent = group ? { ...independent, groupId: group.id } : independent
    if (quadrant !== undefined) {
      const destination = targetPoint ?? (group ? { x: group.anchorX, y: group.anchorY } : target)
      updated = setEventQuadrant({ ...updated, x: destination.x, y: destination.y }, quadrant)
    }
    const events = current.events.map((event) => event === target ? updated : event)
    const data = withQuadrantLayout(current, events, pruneEmptyEventGroups(events, current.eventGroups))
    saveSoon(data)
    set({ data })
  },

  moveEventGroup: (eventId, quadrant, deltaX, deltaY, anchorPoint) => {
    const current = get().data
    const event = current.events.find((item) => item.id === eventId)
    if (!event) return
    const groupId = event.groupId
    const point = (x: number, y: number, width: number, from: Quadrant): { x: number; y: number } =>
      deltaX !== undefined || deltaY !== undefined
        ? { x: x + (deltaX ?? 0), y: y + (deltaY ?? 0) }
        : positionInQuadrant(x, y, width, from, quadrant)
    const events = current.events.map((item) => item === event || (groupId && item.groupId === groupId)
      ? setEventQuadrant({ ...item, ...point(item.x, item.y, item.width, item.quadrant) }, quadrant)
      : item)
    const groups = current.eventGroups?.map((group) => group.id === groupId
      ? placeGroupAnchor(group, quadrant, anchorPoint ?? point(group.anchorX, group.anchorY, MIN_EVENT_WIDTH_UNITS, group.anchorQuadrant))
      : group)
    const data = withQuadrantLayout(current, events, groups)
    saveSoon(data)
    set({ data })
  },

  moveEventGroupAnchor: (groupId, x, y) => {
    const current = get().data
    const target = current.eventGroups?.find((group) => group.id === groupId)
    if (!target) return
    const groups = current.eventGroups?.map((group) => group === target
      ? placeGroupAnchor(group, group.anchorQuadrant, { x, y }) : group)
    const data = withQuadrantLayout(current, current.events, groups)
    saveSoon(data)
    set({ data })
  },

  copyEvent: (id) => {
    clipboard = get().data.events.find((e) => e.id === id) ?? null
  },

  cutEvent: (id) => {
    const current = get().data
    clipboard = current.events.find((e) => e.id === id) ?? null
    if (clipboard) {
      const events = eventRules.deleteEventFromList(current.events, id)
      const data = {
        ...current,
        events,
        eventGroups: pruneEmptyEventGroups(events, current.eventGroups),
        // 剪切同样是一次"删除"：镜像没了，链接必须一起解除（粘贴出来的那张是**新 id**，
        // 永远不会自动接回原来的周事件上）。理由见 weekRules.unlinkQuadrantEvent。
        weekEvents: weekRules.unlinkQuadrantEvent(current.weekEvents, id)
      }
      saveSoon(data)
      set({ data })
    }
  },

  pasteEvent: (view, targetX, targetY) => {
    if (!clipboard) return
    const current = get().data
    const { groupId, ...ungrouped } = clipboard
    const source = current.eventGroups?.some((group) => group.id === groupId) ? clipboard : ungrouped
    const events = eventRules.pasteEvent(current.events, source, view, targetX, targetY)
    const data = withQuadrantLayout(current, events)
    saveSoon(data)
    set({ data })
  },

  addPreset: (fields) => {
    if (!fields.title.trim()) return
    const preset = weekRules.createPreset(
      fields.title,
      fields.color,
      fields.quadrant,
      fields.durationMin,
      fields.remark
    )
    const data = { ...get().data, weekPresets: [...get().data.weekPresets, preset] }
    saveSoon(data)
    set({ data })
  },

  updatePreset: (id, patch) => {
    const data = {
      ...get().data,
      weekPresets: weekRules.updatePresetInList(get().data.weekPresets, id, patch)
    }
    saveSoon(data)
    set({ data })
  },

  deletePreset: (id) => {
    const data = {
      ...get().data,
      weekPresets: weekRules.deletePresetFromList(get().data.weekPresets, id)
    }
    saveSoon(data)
    set({ data })
  },

  setPresetOrder: (ids) => {
    const list = weekRules.reorderPresetsInList(get().data.weekPresets, ids)
    if (list === get().data.weekPresets) return
    const data = { ...get().data, weekPresets: list }
    saveSoon(data)
    set({ data })
  },

  setTimetable: (timetable) => {
    const { data, recoveryMode } = get()
    if (recoveryMode || !validTimetable(timetable)) return false
    const next: AppData = { ...data, version: 3, timetable }
    saveSoon(next)
    set({ data: next })
    return true
  },

  bindCommitment: (cardId, fields) => {
    const { data, recoveryMode } = get()
    const card = data.events.find((event) => event.id === cardId)
    if (recoveryMode || !card) return null
    const now = new Date()
    const commitment = createCommitment(data.commitments ?? [], {
      ...fields, id: crypto.randomUUID(), quadrantEventId: card.id,
      title: card.text, quadrant: card.quadrant, createdAt: now.toISOString()
    })
    if (!commitment) return null
    const linked = data.weekEvents.filter((event) => event.quadrantEventId === cardId)
    if (linked.length > 1 || (linked[0] && !validCommitmentSlot(commitment, linked[0], now))) return null
    const weekEvents = linked[0] ? data.weekEvents.map((event) => event.id === linked[0].id
      ? { ...event, showInQuadrant: false, quadrantEventId: undefined, commitmentId: commitment.id }
      : event) : data.weekEvents
    const next = writeCommitment(data, commitment, weekEvents)
    saveSoon(next)
    set({ data: next })
    return commitment.id
  },

  changeCommitmentWindow: (id, fields) => {
    const { data, recoveryMode } = get()
    const commitment = data.commitments?.find((item) => item.id === id)
    if (recoveryMode || !commitment) return false
    const now = new Date()
    const updated = rescheduleCommitment(commitment, { ...fields, recordedAt: now.toISOString() })
    if (!updated) return false
    const weekEvents = data.weekEvents.filter((event) =>
      event.commitmentId !== id || commitmentDateMatches(updated, event.date))
    const next = writeCommitment(data, updated, weekEvents)
    saveSoon(next)
    set({ data: next })
    return true
  },

  scheduleCommitment: (id, slot) => {
    const { data, recoveryMode } = get()
    const commitment = data.commitments?.find((item) => item.id === id)
    const now = new Date()
    if (recoveryMode || !commitment || !validCommitmentSlot(commitment, slot, now)) return false
    const { date, startMin, endMin } = slot
    const existing = data.weekEvents.find((event) => event.commitmentId === id)
    const event: WeekEvent = existing ? { ...existing, date, startMin, endMin } : {
      date, startMin, endMin, id: crypto.randomUUID(), commitmentId: id, title: commitment.title, quadrant: commitment.quadrant,
      color: '#8AB4F8', remark: '', showInQuadrant: false, createdAt: now.toISOString()
    }
    const weekEvents = existing
      ? data.weekEvents.map((item) => item.id === existing.id ? event : item)
      : [...data.weekEvents, event]
    const next = { ...data, weekEvents }
    saveSoon(next)
    set({ data: next })
    return true
  },

  cancelCommitment: (id) => {
    const { data, recoveryMode } = get()
    const commitment = data.commitments?.find((item) => item.id === id)
    if (recoveryMode || !commitment) return false
    const now = new Date()
    const canceled = cancelCommitment(commitment, now.toISOString())
    if (!canceled) return false
    const next = writeCommitment(data, canceled, preservePastSchedule(data.weekEvents, canceled, now))
    saveSoon(next)
    set({ data: next })
    return true
  },

  completeCommitment: (id, actualDate, source, billing) => {
    const { data, recoveryMode } = get()
    const commitment = data.commitments?.find((item) => item.id === id)
    if (recoveryMode || !commitment) return false
    const now = new Date()
    const completed = recordCommitmentCompletion(commitment, { actualDate, source, recordedAt: now.toISOString() })
    if (!completed) return false
    // Recording an older expired commitment must not close a newer booking for the same card.
    const newerBinding = data.commitments?.some((item) => item.quadrantEventId === commitment.quadrantEventId &&
      item.createdAt > commitment.createdAt && !item.canceledAt)
    const card = newerBinding ? undefined : data.events.find((event) => event.id === commitment.quadrantEventId)
    const events = card ? eventRules.deleteEventFromList(data.events, card.id) : data.events
    const past = preservePastSchedule(data.weekEvents, completed, now)
    const weekEvents = card ? weekRules.unlinkQuadrantEvent(past, card.id) : past
    let next = writeCommitment({ ...data, events, eventGroups: pruneEmptyEventGroups(events, data.eventGroups) },
      completed, weekEvents)
    if (billing && canBillCommitmentOnDate(data.money, actualDate, commitmentToday(now, commitment.timeZone))) {
      const sourceEvent = card ?? { id: commitment.quadrantEventId, text: commitment.title, quadrant: commitment.quadrant }
      next = withQuadrantBilling(next, sourceEvent, actualDate, billing, id)
    }
    saveSoon(next)
    set({ data: next })
    return true
  },

  addWeekEvent: (fields) => {
    if (!fields.title.trim()) return { ok: true }
    const times = weekRules.clampEventTimes(fields.startMin, fields.endMin)
    const event: WeekEvent = {
      id: crypto.randomUUID(),
      date: fields.date,
      title: fields.title.trim(),
      color: fields.color,
      quadrant: fields.quadrant,
      startMin: times.startMin,
      endMin: times.endMin,
      remark: fields.remark,
      presetId: fields.presetId,
      showInQuadrant: fields.showInQuadrant ?? false,
      createdAt: new Date().toISOString()
    }
    let events = get().data.events
    if (event.showInQuadrant) {
      const pos = quadrantSync.findFreePosition(
        events,
        event.quadrant,
        quadrantSync.widthForTitle(event.title)
      )
      if (!pos) return { ok: false, reason: 'quadrant-full' }
      const synced = quadrantSync.buildQuadrantEvent(event, pos.x, pos.y)
      event.quadrantEventId = synced.id
      events = [...events, synced]
    }
    const data = { ...get().data, events, weekEvents: [...get().data.weekEvents, event] }
    saveSoon(data)
    set({ data })
    return { ok: true }
  },

  updateWeekEvent: (id, patch) => {
    const currentData = get().data
    const current = currentData.weekEvents.find((e) => e.id === id)
    if (!current) return { ok: true }
    const nextWeekEvents = weekRules.updateWeekEventInList(currentData.weekEvents, id, patch)
    const nextEvent = nextWeekEvents.find((e) => e.id === id)
    if (!nextEvent) return { ok: true }
    if (nextEvent.commitmentId !== current.commitmentId) return { ok: false, reason: 'commitment-schedule' }
    if (current.commitmentId) {
      const commitment = currentData.commitments?.find((item) => item.id === current.commitmentId)
      const slotChanged = nextEvent.date !== current.date ||
        nextEvent.startMin !== current.startMin || nextEvent.endMin !== current.endMin
      if (nextEvent.showInQuadrant || nextEvent.quadrantEventId ||
          (slotChanged && (!commitment || !validCommitmentSlot(commitment, nextEvent, new Date())))) {
        return { ok: false, reason: 'commitment-schedule' }
      }
    }
    let events = currentData.events
    const show =
      patch.showInQuadrant !== undefined ? patch.showInQuadrant : current.showInQuadrant

    if (show && !nextEvent.quadrantEventId) {
      const pos = quadrantSync.findFreePosition(
        events,
        nextEvent.quadrant,
        quadrantSync.widthForTitle(nextEvent.title)
      )
      if (!pos) return { ok: false, reason: 'quadrant-full' }
      const synced = quadrantSync.buildQuadrantEvent(nextEvent, pos.x, pos.y)
      nextEvent.quadrantEventId = synced.id
      events = [...events, synced]
    } else if (!show && current.quadrantEventId) {
      events = events.filter((e) => e.id !== current.quadrantEventId)
      nextEvent.quadrantEventId = undefined
    } else if (show && current.quadrantEventId) {
      const existing = events.find((e) => e.id === current.quadrantEventId)
      const width = quadrantSync.widthForTitle(nextEvent.title)
      if (existing) {
        // The quadrant card is independently movable. A title/remark/time-only
        // edit must not pull it back to the stale quadrant stored on WeekEvent.
        // Only an actual WeekEvent quadrant change moves the existing card.
        const quadrant = patch.quadrant !== undefined && patch.quadrant !== current.quadrant
          ? nextEvent.quadrant
          : existing.quadrant
        const updated = { ...existing }
        if (nextEvent.title !== current.title) {
          updated.text = nextEvent.title
          updated.width = width
        }
        if (nextEvent.remark !== current.remark) updated.remark = nextEvent.remark
        if (quadrant !== existing.quadrant) {
          const point = quadrantSync.findFreePosition(events, quadrant, updated.width)
          if (!point) return { ok: false, reason: 'quadrant-full' }
          Object.assign(updated, point, { quadrant })
        }
        const card = updated.width === existing.width && quadrant === existing.quadrant
          ? updated : setEventQuadrant(updated, quadrant)
        events = events.map((e) => e.id === existing.id ? card : e)
      } else {
        const withoutOld = events.filter((e) => e.id !== current.quadrantEventId)
        const pos = quadrantSync.findFreePosition(withoutOld, nextEvent.quadrant, width)
        if (!pos) return { ok: false, reason: 'quadrant-full' }
        const synced = quadrantSync.buildQuadrantEvent(nextEvent, pos.x, pos.y)
        nextEvent.quadrantEventId = synced.id
        events = [...withoutOld, synced]
      }
    }
    const data = {
      ...withQuadrantLayout(currentData, events, pruneEmptyEventGroups(events, currentData.eventGroups)),
      weekEvents: nextWeekEvents
    }
    saveSoon(data)
    set({ data })
    return { ok: true }
  },

  deleteWeekEvent: (id) => {
    const currentData = get().data
    const current = currentData.weekEvents.find((e) => e.id === id)
    const events = current?.quadrantEventId
      ? currentData.events.filter((e) => e.id !== current.quadrantEventId)
      : currentData.events
    const data = {
      ...currentData,
      events,
      eventGroups: pruneEmptyEventGroups(events, currentData.eventGroups),
      weekEvents: weekRules.deleteWeekEventFromList(currentData.weekEvents, id)
    }
    saveSoon(data)
    set({ data })
  },

  moveWeekEvent: (id, startMin) => {
    const current = get().data.weekEvents.find((event) => event.id === id)
    if (current?.commitmentId) {
      const moved = weekRules.moveWeekEventInList([current], id, startMin)[0]
      get().scheduleCommitment(current.commitmentId, moved)
      return
    }
    const data = {
      ...get().data,
      weekEvents: weekRules.moveWeekEventInList(get().data.weekEvents, id, startMin)
    }
    saveSoon(data)
    set({ data })
  },

  setWeekCounterOffset: (offset) => {
    const data = { ...get().data, weekCounterOffset: offset }
    saveSoon(data)
    set({ data })
  },

  applyEscalations: () => {
    const current = get().data
    const events = eventRules.applyEscalations(current.events, new Date())
    if (events === current.events) return
    const data = withQuadrantLayout(current, events)
    saveSoon(data)
    set({ data })
  },

  /**
   * 金钱系统的总开关。
   *
   * **首次开启必须写一份完整的 `MoneyState`**：网页端的校验器要求四个顶层字段
   * 齐全、`config` 十个键齐全，否则**整份 `AppData` 都会被判非法**，
   * `loadData()` 随之回退到 `defaultData()` —— 用户的目标与事件会被无声清空。
   * 所以 `config` 直接引用 `DEFAULT_MONEY_CONFIG`，不手抄字面量（抄一份就会漂移）。
   *
   * **关闭只翻 `enabled`**：`days` / `weeks` / `enabledAt` 原样保留（spec 4.3）。
   * 关一下开关不该等于把账本删了 —— 那是不可逆的。
   *
   * **每次「关 → 开」都刷新 `enabledAt`（不只是首次）**：记账窗口的下界会被夹到
   * `max(今天 − 7, enabledAt)`（见 `shared/money.ts` 的 `ledgerWindowStart`）。中途停用
   * 三天的用户在那三天同样「不在场」，重新开启后不能被追溯扣款，所以启用日必须跟着这次
   * 开启走。`enabled` 已经是 `true` 时再调本动作不是「转换」，不刷新 —— 否则一次多余的
   * 重开就会把窗口往前推、把已经物化出来的待结算日全部夹掉。
   */
  setMoneyEnabled: (enabled) => {
    const current = get().data
    // 从未启用过又要关：没有可改的状态，不凭空写出一份空账本。
    if (!current.money && !enabled) return
    // false → true 才算「开启」；首次启用时 current.money 为 undefined，同样是开启。
    const entering = enabled && current.money?.enabled !== true
    const enabledAt = dateKey(new Date())
    const money: MoneyState = current.money
      ? { ...current.money, enabled, ...(entering ? { enabledAt } : {}) }
      : { enabled: true, config: DEFAULT_MONEY_CONFIG, days: [], weeks: [], enabledAt }
    const data = { ...current, money }
    saveSoon(data)
    set({ data })
  },

  /**
   * 补出 `[今天 − 7, 今天)` 里**每一天**的未结算日账本（spec R2 §4）。
   *
   * 这是日结卡片能出现的**前提**：没有它，`pendingDays` 永远扫不到任何东西 ——
   * 计费只发生在象限页完成事件的那一刻，而「当天没打开应用」根本不会产生日账本。
   * R2-D 起不再看「有没有计划」：没有安排计划的天同样要问。
   * 未启用时是空操作；`ensureLedgerDays` 无变化时原对象返回，据此短路掉无谓的落盘。
   *
   * 必须在 `abandonExpiredLedgerDays` 与 `rolloverMoneyWeek` **之前**调用：物化出来的未结算日会让
   * 含它的那一周被推迟结算（见 `ensureWeekRollover`），而不是先被冻结成一个 0。
   */
  materializeLedgerDays: () => {
    const data = get().data
    if (data.money?.enabled !== true) return
    const money = ensureLedgerDays(data.money, dateKey(new Date()))
    if (money === data.money) return
    const next = { ...data, money }
    saveSoon(next)
    set({ data: next })
  },

  /**
   * 把掉出 7 天窗口、却仍未结算的日账本按满额扣款并冻结（spec R2 §4「逾期即放弃」）。
   *
   * 必须在 `materializeLedgerDays` **之后**、`rolloverMoneyWeek` **之前**调用：
   * 放弃会把一天从「未结算」翻成「已结算」，而一周只有在它的日账本全部已结算、且没有
   * `nightPending` 时才结算 —— 顺序反了，被放弃的那一周就到不了可结算状态。
   * 未启用时是空操作；`abandonExpiredDays` 无逾期记录时原对象返回，据此短路掉无谓的落盘。
   */
  abandonExpiredLedgerDays: () => {
    const data = get().data
    if (data.money?.enabled !== true) return
    const money = abandonExpiredDays(data.money, dateKey(new Date()))
    if (money === data.money) return
    const next = { ...data, money }
    saveSoon(next)
    set({ data: next })
  },

  /**
   * 补齐跨周结算（spec 7.5）。未启用时是空操作。
   *
   * `ensureWeekRollover` 在没有待补的周时**原对象返回**，据此短路：
   * 既省掉一次无意义的落盘，也避免每次冷启动都白写一遍同步元信息。
   */
  rolloverMoneyWeek: () => {
    const data = get().data
    if (data.money?.enabled !== true) return
    const money = ensureWeekRollover(data.money, dateKey(new Date()))
    if (money === data.money) return
    const next = { ...data, money }
    saveSoon(next)
    set({ data: next })
  },

  /**
   * 把一天的结算写进账本（日结面板的「结算这一天」）。
   *
   * `entries` 是这一天的**完整**条目集（面板把计划内 + 计划外一起交上来），
   * 由 `settleDay` 从原始字段重新推导 `spentTC` / `overdraft` / `deltaLT`。
   * `answers` 是**日级**的三问答案（两条纯消费 + 昨夜刷手机），它们不属于任何单条条目，
   * 必须随这次结算一起透传 —— 漏传就会被 `settleDay` 的缺省值静默抹成 0 / false。
   * 写入的 `money` 是**四个字段齐全**的新对象（`...money` 只换 `days`）——
   * 半截 `money` 会被网页端校验器判非法，进而静默清空用户的全部数据。
   *
   * 已结算的日子**直接拒绝**（与 `addUnplannedEntry` 同一道闸）：已冻结的快照只能由
   * `confirmNight` 那一处改动。少了这道闸，「只有深夜补记能改快照」就只剩调用方自觉，
   * 任何一次误调用都会把某天的快照整体覆盖掉。
   *
   * **无计划之日若会被结算成 0 花费，本动作直接拒绝**：那里的便宜路是主动申报休息日，
   * 不是免费（判据见实现处与 `isFreeUnplannedSettlement` 的注释）。
   *
   * 结算完再补一次周结算，这是推迟机制**闭环**的一半：`ensureWeekRollover` 只有在
   * 「这一周的日账本全部已结算、且没有任何 `nightPending`」时才结算该周。因此
   * - 「先结算了旧日账本、此前无周可补」时，这一天才让某个已结束的周第一次变得可结算；
   * - 「上周还挂着 `nightPending`」时，这一天的日结会在面板里先把那些未收尾的深夜
   *   （可能是多个，见 `openNightsBefore`）逐条问过（见 `confirmNight`），把标记清掉，
   *   这里的重跑随即把上周补结算掉。
   * `ensureWeekRollover` 幂等，后续每次调用都原对象返回，所以只触发一次。
   */
  commitDaySettlement: (date, entries, answers) => {
    const data = get().data
    const money = data.money
    if (money?.enabled !== true) return
    const existing = money.days.find((d) => d.date === date)
    if (existing?.settledAt != null) return
    const linkedIds = new Set(data.weekEvents.filter((event) => event.commitmentId).map((event) => event.id))
    const charges = (existing?.entries ?? []).filter((entry) => entry.commitmentId)
    const settlementEntries = [
      ...entries.filter((entry) => !entry.commitmentId && (!entry.sourceId || !linkedIds.has(entry.sourceId))),
      ...charges
    ]
    /*
     * 关掉「无计划之日以 0 花费结算」这条免费路（spec R2 §4.3 / §9.2）。
     *
     * 病根：面板的提交按钮在「记了计划外事项」时就会出现，而计划外事项的时长可以被改成 0
     * （输入框允许 0），于是 spentTC 归零、绕开休息日的 64。把守卫放在**这里**而不是只放在
     * 面板，是因为面板是 UI、可以被任何新的调用点绕过；本动作是所有正向结算的唯一闸门。
     * 判定逻辑住在纯函数里（`isFreeUnplannedSettlement`），面板与本动作读的是同一条规则。
     */
    if (isFreeUnplannedSettlement(settlementEntries, money.config) && !selectCommitmentsForSettlement(data, date).length) return
    const settled = settleDay({
      date,
      entries: settlementEntries,
      previousOverdraft: carriedOverdraft(money, date),
      // 前一日「昨夜 24:00 后有没有刷手机」的答案，由账本现查（没有前一日即 false ⇒ 不扣）。
      previousLatePhone: previousLatePhone(money.days, date),
      // 本日三问的答案：两条纯消费只扣娱币；刷手机记在本日、由次日结算读取后扣款。
      videoMin: answers.videoMin,
      gameMin: answers.gameMin,
      latePhone: answers.latePhone,
      settledAt: new Date().toISOString(),
      config: money.config
    })
    const next = { ...data, money: { ...money, days: upsertLedgerDay(money.days, settled) } }
    saveSoon(next)
    set({ data: next })
    get().rolloverMoneyWeek()
  },

  /**
   * 把一天申报为**休息日**并当场结算（spec R2 §4.3 的分支 A / §9.2）。
   *
   * 休息日是「没有安排计划的那一天」两条路里的那条便宜的：固定扣 `restDayCost(config)`
   * （默认 `round(80 × 0.8) = 64`）、娱币不动、条目恒为空。它与 `commitDaySettlement` 走
   * **同一个** `settleDay`，只是多传一个 `isRestDay: true` —— 没有旁路、没有第二套快照逻辑。
   *
   * 与 `commitDaySettlement` 同一道闸：已结算的日子直接拒绝（快照只许 `confirmNight` 改）。
   * 结算完同样补一次周结算：休息日的 `nightPending` 为 false，所以这一天不会成为
   * `ensureWeekRollover` 的阻塞项，被它挡住的周会在这里立刻补上。
   *
   * `answers` 里**只有 `latePhone` 有意义**：`settleDay` 的休息日分支会把 `videoMin` /
   * `gameMin` 归 0（休息日 = 这天不安排、也没做事），但**照记** `latePhone` ——
   * 那一问问的是**昨晚**，与今天休不休息无关；不透传就会让「刷完手机第二天申报休息」
   * 成为一条逃逸通道（settleDay 的休息日分支注释与用例都钉死了这条契约）。
   */
  markRestDay: (date, answers) => {
    const data = get().data
    const money = data.money
    if (money?.enabled !== true) return
    if (money.days.find((d) => d.date === date)?.settledAt != null) return
    const settled = settleDay({
      date,
      entries: [],
      isRestDay: true,
      previousOverdraft: carriedOverdraft(money, date),
      // 休息日**不免除**昨夜的连带扣款（spec R2 §6 / ruling 1）：同样查前一日答案。
      previousLatePhone: previousLatePhone(money.days, date),
      // 本日的「昨晚有没有刷手机」答案照记：它扣的是次日，与今天休不休息无关。
      latePhone: answers.latePhone,
      settledAt: new Date().toISOString(),
      config: money.config
    })
    const next = { ...data, money: { ...money, days: upsertLedgerDay(money.days, settled) } }
    saveSoon(next)
    set({ data: next })
    get().rolloverMoneyWeek()
  },

  /**
   * 追加一条计划外条目到 `date` 的账本（日结面板「有没有计划外的事」）。
   *
   * 面板每录一条就落一次盘，而不是攒到结算时一起写 —— 计划外事项是账本里最有价值的
   * 信息（spec 5），不该因为中途关掉面板就丢。当天已有**已结算**快照时直接拒绝：
   * 已冻结的一天只能由 `confirmNight` 那一处改动，别的入口不许碰。
   */
  addUnplannedEntry: (date, entry) => {
    const data = get().data
    const money = data.money
    if (money?.enabled !== true) return
    const existing = money.days.find((d) => d.date === date)
    if (existing?.settledAt != null) return
    const day: LedgerDay = existing
      ? { ...existing, entries: [...existing.entries, entry] }
      : {
          date,
          settledAt: null,
          entries: [entry],
          videoMin: 0,
          gameMin: 0,
          // 未结算的记录还没有那一问的答案：它要等这一天的日结才问（spec R2 §6）。
          latePhone: false,
          dayLimit: 0,
          spentTC: 0,
          overdraft: 0,
          deltaLT: 0,
          nightPending: true,
          // 未结算的记录不可能是休息日：休息日一经申报即结算（见 markRestDay）。
          isRestDay: false
        }
    const next = { ...data, money: { ...money, days: upsertLedgerDay(money.days, day) } }
    saveSoon(next)
    set({ data: next })
  },

  /**
   * 象限事件「标记完成」（spec 7.4 + 完成即离场）。
   *
   * 象限卡片是空间上的事项、没有开始时刻也没有完成状态，所以「完成」在数据层**不体现为
   * 给 `QuadrantEvent` 加字段**，而是两件事一起做：
   *
   * 1. **记账**（可选，`answer.billable`）：账本里多一条 `kind: 'planned'` 的条目，
   *    构造交给纯函数 `quadrantEntryOf`。两道闸挡住不该写的情况 ——
   *    当天已结算 → 不记账（已冻结的一天只能由 `confirmNight` 改动，与
   *    `addUnplannedEntry` 同一条规则）；当天已为同一事件记过账 → 不重复记账
   *    （`QuadrantEvent` 刻意没有「已计费」标记，判据只能是账本里的 `sourceId`，
   *    少了这道闸同一张卡片一天内能被重复「完成」并重复扣钱）。
   * 2. **删除这张卡片**并解除它与周计划事件的镜像链接 —— 无条件的，与答案无关。
   *
   * `nowMin` 与 `date` 都由气泡传入而非这里现取时钟：`nowMin` 是「完成时刻」的唯一证据
   * （spec 6.3），气泡里的实时预览用的是同一个值 —— 两者同源才能保证「气泡显示的数」
   * 等于「账本记下的数」；而 `date` 是气泡判定 `alreadyBilled` 时用的那一天，只有把它
   * 一并交进来，两道闸与气泡才跑在**同一个日期**上（见接口处的跨零点说明）。
   *
   * 不调用 `rolloverMoneyWeek`：这笔条目落在**今天**（未结算），日结与周滚动都在更晚的时点
   * 发生；与 `addUnplannedEntry` 一致。
   */
  completeQuadrantEvent: (event, answer, nowMin, date) => {
    const { data, recoveryMode } = get()
    if (recoveryMode) return false
    const commitment = findOpenCommitmentForCard(data.commitments ?? [], event.id)
    if (commitment) {
      return get().completeCommitment(
        commitment.id, date, 'quadrant', answer.billable ? { actualMin: answer.actualMin, nowMin } : undefined
      )
    }
    if (data.money?.enabled !== true) return false
    if (!data.events.some((item) => item.id === event.id) &&
        data.commitments?.some((item) => item.quadrantEventId === event.id && item.completion)) return false
    const events = eventRules.deleteEventFromList(data.events, event.id)
    const weekEvents = weekRules.unlinkQuadrantEvent(data.weekEvents, event.id)
    let next: AppData = { ...data, events, eventGroups: pruneEmptyEventGroups(events, data.eventGroups), weekEvents }
    if (answer.billable) next = withQuadrantBilling(next, event, date, { actualMin: answer.actualMin, nowMin })
    saveSoon(next)
    set({ data: next })
    return true
  },

  /**
   * 深夜补记（spec 7.3）——**全代码库唯一允许修改已结算快照的地方**。
   *
   * 时序决定了它必须存在：日结在 23:20 触发，而深夜窗口 23:30 才开启，于是第 `i` 天
   * 结算时根本看不到当晚 23:30 之后的做事；只能由第 `i+1` 天的日结回头补记。
   *
   * 这里**不是给数字打补丁**：把补记条目并进原来的条目集，再整日重跑 `settleDay`
   * 重新推导 `spentTC` / `overdraft` / `deltaLT` —— 否则快照会出现
   * 「汇总与条目互相对不上」的隐性错误，并顺着 `overdraft` 传导到周结算。
   * `settledAt` 沿用旧值：补记不改变「这一天是什么时候结算的」。
   * 无论答「是」还是「否」，都把 `nightPending` 置 false —— 这一问已经问过了。
   *
   * **补记不与实时计费重复收费**：只补当天**尚未计入**的深夜分钟（详见 `buildNightEntry`
   * 的不变量）。答「是」而补记窗口已被当天的实时条目覆盖时，这里不追加条目、整天快照不变，
   * 但仍清 `nightPending`；把「没产生新账」误当成「没问过」会让周滚动被永久推迟。
   *
   * `previousDate` **不要求是日历上的昨天**：面板会挑出「正在结算的那一天之前、**所有**
   * 还挂着 `nightPending` 的已结算日」逐个来问（见 `SettlePanel` 与 `openNightsBefore`）。
   * 一次结算可能距上次开机好几天，且窗口左界那天（今天 − 7）的前一天落在窗口之外、可能没有记录；
   * 若死等「昨天」，更早那个未收尾的深夜就永远没人问、那一周也就永远结算不了。也正因为要问「所有」，
   * 这个 action 一次只清一天 —— 面板逐条调用它，谁也不会被落下。
   *
   * 面板的「那天我什么都没做」也会对**当天自己**调用它并传 `worked: false`：一天既然
   * 什么都没做，当晚 23:30 之后自然也没有做事，顺手把这一天自己的深夜问记成「否」。
   */
  confirmNight: (previousDate, answer) => {
    const data = get().data
    const money = data.money
    if (money?.enabled !== true) return
    const day = money.days.find((d) => d.date === previousDate)
    if (!day || day.settledAt === null) return
    /*
     * 补记条目只补当天**尚未计入**的深夜分钟（见 `buildNightEntry` 的不变量）：
     * 实时计费已经按深夜倍率收过的那一段，不能在这里再收一遍。`buildNightEntry` 在
     * 整个窗口都被覆盖时返回 `null`，此时不追加任何条目 —— 但下面照样把 `nightPending`
     * 置 false：这一问已经问过了，不能因为「答案没产生新账」就把它留着把周滚动堵死。
     */
    const nightEntry =
      answer.worked && answer.endMin !== undefined
        ? buildNightEntry(answer.endMin, billedNightMin(day), money.config)
        : null
    const entries = nightEntry ? [...day.entries, nightEntry] : day.entries
    const recomputed = settleDay({
      date: previousDate,
      entries,
      // 两条娱币纯消费是**日级**输入，重算整天时必须原样带过去：
      // 漏传就等于把「那天刷视频 / 打游戏」的扣款从 deltaLT 里静默抹掉。
      // `?? 0` 兜底：网页端校验器只校验、不修复，本字段加入之前的老记录载入后
      // 在运行时可能仍是 `undefined`（类型上的非可选并不保证运行时如此）。
      videoMin: day.videoMin ?? 0,
      gameMin: day.gameMin ?? 0,
      // 休息日的申报状态同样是**日级**输入：它是「无计划日」分支的产物，条目为空，
      // 重算时若不透传，休息日会被当成一条 0 花费的普通日 —— 64 币被静默抹掉。
      // （休息日的 nightPending 已是 false，正常情况下 confirmNight 根本选不中它；
      //  这里透传是**第二道防线**：任何路径整日重跑都还原成休息日，而不是退化成 0。）
      isRestDay: day.isRestDay === true,
      // 深夜刷手机的答案同样是**日级**输入，而且跨着两天，重跑时最容易丢：
      // - `latePhone: day.latePhone` 是**本日（previousDate）自己**的答案，它决定 `次日` 的扣款。
      //   不透传就会把它静默重置成 false，于是次日那笔连带扣款**永久丢失**；
      // - `previousLatePhone` 是**前一日**的答案，它决定 `本日` 的扣款。不透传就会把本日快照里
      //   那笔扣款**静默抹掉**（与「休息日申报」同一类漏传事故）。
      // 侧写：`day.latePhone === true` 把老记录的缺席也收敛成 false。
      latePhone: day.latePhone === true,
      previousLatePhone: previousLatePhone(money.days, previousDate),
      previousOverdraft: carriedOverdraft(money, previousDate),
      settledAt: day.settledAt,
      config: money.config
    })
    const patched: LedgerDay = { ...recomputed, nightPending: false }
    const next = { ...data, money: { ...money, days: upsertLedgerDay(money.days, patched) } }
    saveSoon(next)
    set({ data: next })
    // 清掉 `nightPending` 后补一次周结算，这是推迟机制**闭环**的另一半：某个被推迟的周
    // （周日深夜待补记未清）正是在这里变得可结算。少了这一行，被推迟的周只能等下次开机才补上。
    get().rolloverMoneyWeek()
  },

  saveNow: () => snapshotSync.flush()
}))
