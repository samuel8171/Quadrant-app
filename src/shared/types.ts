import type { Timetable } from './timetable'
import type { Commitment } from './commitments'

export type Quadrant = 1 | 2 | 3 | 4

/** 持久化的跨象限卡组。成员仍是各自独立的 QuadrantEvent。 */
export interface EventGroup {
  id: string
  name: string
  anchorQuadrant: Quadrant
  anchorX: number
  anchorY: number
}

export interface CanvasBounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export type GoalType = 'long' | 'short'

/**
 * 单个事件的照片上限。
 *
 * 取 3 是**版式与存储的双重约束**：事件块本身只有 `EVENT_HEIGHT_UNITS`（1.6 单位）
 * 高，缩略图条再多就会把卡片撑到覆盖相邻事件；而按 pica 压完约 100 kB/张计，
 * 一个事件 3 张也只有 300 kB 量级，IndexedDB 完全没有压力。
 */
export const MAX_EVENT_PHOTOS = 3

export interface QuadrantEvent {
  id: string
  text: string
  remark: string
  quadrant: Quadrant
  x: number
  y: number
  width: number
  deadline?: string
  escalateAt?: string
  createdAt: string
  /**
   * 照片实体 id 列表（上限 3 张，见 `MAX_EVENT_PHOTOS`）。
   *
   * **这里只存 id，不存图片本身**：整份 `AppData` 会被 JSON 进 localStorage 且
   * 整行 upsert 到云端，内嵌 base64 必然撑爆两者。实体走 IndexedDB / 桌面端文件，
   * 读取见 `lib/photoStore.ts`。
   */
  photos?: string[]
  /** 可选稳定卡组引用；单卡移动象限时保留。 */
  groupId?: string
}

export interface Subtask {
  id: string
  title: string
  done: boolean
  group: number
  remark: string
  order: number
}

export interface Goal {
  id: string
  title: string
  type: GoalType
  done: boolean
  remark: string
  groupTitles: string[]
  subtasks: Subtask[]
  order: number
  createdAt: string
}

export const WEEK_COLORS = [
  '#8AB4F8',
  '#8CD9C1',
  '#F8B18C',
  '#B4A7E6',
  '#E8A0A0',
  '#DBC8A8',
  '#A9C49C',
  '#C2C8D0'
] as const

export interface WeekPreset {
  id: string
  title: string
  color: string
  quadrant: Quadrant
  durationMin: number
  remark: string
  createdAt: string
}

export interface WeekEvent {
  id: string
  date: string
  title: string
  color: string
  quadrant: Quadrant
  startMin: number
  endMin: number
  remark: string
  presetId?: string
  showInQuadrant: boolean
  quadrantEventId?: string
  commitmentId?: string
  createdAt: string
}

export interface AppData {
  version: 2 | 3
  goals: Goal[]
  events: QuadrantEvent[]
  /** 缺失时按旧版散卡数据读取。 */
  eventGroups?: EventGroup[]
  /** 扩展后的工作区边界；历史快照缺失时由视图使用默认边界。 */
  canvasBounds?: CanvasBounds
  weekPresets: WeekPreset[]
  weekEvents: WeekEvent[]
  weekCounterOffset: number
  timetable?: Timetable
  commitments?: Commitment[]
  /**
   * 金钱系统状态。**可选**：`undefined` = 该功能从未启用（等价于关闭）。
   *
   * 关闭时字段必须保留、不得清除（否则「关一下开关」= 账本全删，不可逆）。
   */
  money?: MoneyState
}

/**
 * 四象限权重：Q1 重要且紧急 / Q2 重要不紧急 / Q3 不重要但紧急 / Q4 都不。
 *
 * 用户的取向是**紧急 > 重要**（故 q3 = 1.2 高于 q2 = 1.0），两者皆有取最高、
 * 两者皆无取最低。定价见 spec R2 §3.1。
 */
export interface QuadrantMultiplier {
  q1: number
  q2: number
  q3: number
  q4: number
}

/** 计费与结算的全局参数。默认值见 `shared/money.ts` 的 `DEFAULT_MONEY_CONFIG`。 */
export interface MoneyConfig {
  /** W：每周发放的时币总额。 */
  weeklyTC: number
  /**
   * 日软上限（时币）。**独立字段，不由 `weeklyTC / 7` 派生** ——
   * 派生关系会让「调周总额」静默改掉「日上限」，而这两个数是分开想的
   * （先定的日上限 80、后改的周总额 560）。见 spec R2 §2。
   */
  dailyCapTC: number
  /** 币/小时。 */
  tcPerHour: number
  /** 深夜时段起点（分钟，自 0 点起算）；1410 = 23:30。 */
  nightStartMin: number
  /** 深夜时段终点；360 = 06:00。深夜区间左闭右开。 */
  nightEndMin: number
  /** 深夜倍率。 */
  nightMultiplier: number
  /** 额度保底比例：无论前一日透支多少，次日至少保留此比例的日额度。 */
  minCapRatio: number
  /** 娱币周定额。 */
  weeklyLT: number
  /** 高效完成的娱币奖励。 */
  rewardLT: number
  /** 低效完成的娱币惩罚。 */
  penaltyLT: number
  /** 有事情没做的娱币惩罚。 */
  missPenaltyLT: number
  /** 刷视频每小时扣的娱币（纯消费来源，不产生任何时币消耗）。 */
  videoLTPerHour: number
  /** 打游戏每小时扣的娱币（同上）。 */
  gameLTPerHour: number
  /** 休息日系数：休息日固定扣 `dailyCapTC × restDayFactor`。 */
  restDayFactor: number
  /** 逾期未结算一天按满额扣的时币（= `dailyCapTC` 全额）。 */
  abandonedDayTC: number
  /**
   * 深夜刷手机（24:00 之后）连带扣的**次日时币**。
   *
   * ⚠️ 用户只说了「大量」而**未给定数字**：当前值是占位值，**待用户定标**。
   * 任何依赖它的展示/结算都必须能承受这个值被改掉。
   */
  latePhoneTC: number
  /** 深夜刷手机连带扣的娱币。⚠️ 同上：占位值，**待用户定标**。 */
  latePhoneLT: number
  /** 四象限权重。**本配置第一个非标量字段**。 */
  quadrantMultiplier: QuadrantMultiplier
}

export type LedgerEntryKind = 'planned' | 'unplanned'

export interface LedgerEntry {
  id: string
  kind: LedgerEntryKind
  /** planned → weekEvent.id / quadrantEvent.id；unplanned 为 null。 */
  sourceId: string | null
  commitmentId?: string
  /** 标题快照，源事件被删除后账本仍可读。 */
  title: string
  quadrant: Quadrant | null
  /** 计划时长；计划外为 null。 */
  plannedMin: number | null
  actualMin: number
  done: boolean
  /** 落在深夜区间内的分钟数；0 表示无。 */
  nightMin: number
  costTC: number
  deltaLT: number
}

export interface LedgerDay {
  /** 'YYYY-MM-DD'，本地日期。 */
  date: string
  /** ISO 时刻；null = 未结算。 */
  settledAt: string | null
  entries: LedgerEntry[]
  /**
   * 当日「刷视频」分钟数——娱币的第一条**纯消费**来源。
   *
   * 在**结算时**当场问、**不预先计划**：它不进周计划，也**不产生任何时币消费**，
   * 更不进 `quality` 四分类（那四类谈的是「计划 vs 实际的工作」，与消费无关）。
   * **本字段加入之前**的旧记录没有它，一律按 `0`（「那天没刷」）处理。
   */
  videoMin: number
  /** 当日「打游戏」分钟数——第二条纯消费来源，语义同上。 */
  gameMin: number
  /**
   * 日结时对「昨天 24:00 后还有没有刷手机」的答案（spec R2 §6）。
   *
   * **记录日与扣款日不是同一天**：答案记在结算的那一刻（记在 `D` 上），**扣款却落在 `D + 1`**
   * ——「扣次日」是用户明确要求的。因此
   * - `D` 自己的 `spentTC` / `deltaLT` **不含**这笔扣款（与 `videoMin` / `gameMin` 不同，
   *   那两条是本日扣本日）；
   * - `D + 1` 结算时由 `settleDay` 的 `previousLatePhone` 读取本字段，加扣 `latePhoneTC`
   *   与 `latePhoneLT`（两者都读 `config`）。
   *
   * 与「昨夜 23:30 之后还在做事吗」是**两个不同的追问**：那一问按时长 × 深夜倍率算条目
   * 时币，本字段是定额扣次日。两者在同一次日结里并列问出，互不替代。
   *
   * **本字段加入之前**的旧记录没有它，一律按 `false`（「没刷」）处理 ——
   * 缺席只意味着「这条记录产生于本字段之前」，那时还没有这一问。
   */
  latePhone: boolean
  // —— 结算快照，settledAt 写入后不再变化 ——
  /** 当日实际可用额度。 */
  dayLimit: number
  spentTC: number
  /** 带入次日的透支额。 */
  overdraft: number
  /** 当日娱币净变化。 */
  deltaLT: number
  /** 深夜补记是否仍待确认。 */
  nightPending: boolean
  /**
   * 当日是否被**主动申报为休息日**（spec R2 §4.3 / §9.2）。
   *
   * 休息日是「没有安排计划的那一天」里的一条分支：固定扣 `dailyCapTC × restDayFactor`
   * （默认 64）、娱币不动、条目恒为空。它与「逾期未结算的放弃日」不同 —— 放弃日是**未申报**
   * 的满额全扣（80），休息日是**主动申报**的折扣（64），两者由 `spentTC` 的数值区分。
   *
   * **本字段加入之前**的旧记录没有它，一律按 `false`（「不是休息日」）处理：
   * 旧记录只可能来自正常结算路径，那些日子要么有计划、要么压根没被结算过。
   */
  isRestDay: boolean
}

export type PenaltyTier = 0 | 1 | 2 | 3

export interface WeekSettlement {
  /** 周一。 */
  weekStart: string
  /** 周日。 */
  weekEnd: string
  /** 本周发放额度（已含上周惩罚后的值）。 */
  weekTC: number
  spentTC: number
  /** 超支额；0 表示未超。 */
  weekOver: number
  plannedMin: number
  actualMin: number
  doneCount: number
  missCount: number
  unplannedCount: number
  unplannedMin: number
  /** 深夜做事总时长。 */
  nightMin: number
  /** 超日软上限的天数。 */
  overLimitDays: number
  /** 0 = 无惩罚。 */
  penaltyTier: PenaltyTier
  nextWeekTC: number
  nextWeekLT: number
  /** 自动生成的结论，逐条可解释。 */
  notes: string[]
}

/**
 * 金钱系统状态。
 *
 * **刻意不设 `balance` 字段**：当前周的额度与余额全部由 `weeks` 与 `days` 派生
 * （本周额度 = `weeks.at(-1)?.nextWeekTC ?? config.weeklyTC`）。冗余的 `balance`
 * 会成为唯一可能与账本不一致的状态，而数据量极小，派生成本可忽略。
 */
export interface MoneyState {
  enabled: boolean
  config: MoneyConfig
  /**
   * 本功能**最近一次「关 → 开」**的生效日，本地日期键 `YYYY-MM-DD`
   * （与 `LedgerDay.date` 同一套约定，**不是** ISO 时刻）。
   *
   * **可选**：缺席 = 本字段加入之前的旧数据，语义是「不夹取窗口下界」—— 即完全维持
   * 加本字段之前的行为。这是刻意的向后兼容：绝不能替旧数据凭空发明一个生效日，
   * 否则旧账本里合法的待结算日会被下一句「窗口下界」直接夹掉。
   *
   * 用途只有一个：把记账窗口的**下界**夹到 `max(今天 − LEDGER_WINDOW_DAYS, enabledAt)`。
   * 少了它，`setMoneyEnabled(true)` 写下的空账本会在下次开机时被
   * `ensureLedgerDays` 补满 `[今天 − 7, 今天 − 1]`，于是**刚开启功能的第一屏就是
   * 「有 7 天待结算」**；用户若不理它，`abandonExpiredDays` 还会按满额逐日扣款
   * —— 把「缺席」当成「看见了却不结」，而那正是本子系统自己声明要避免的。
   *
   * **每一次「关 → 开」都要刷新**，不只是首次：中途停用三天的用户在那三天同样
   * 「不在场」，重新开启后不能被追溯扣款。关闭（true → false）时**保留**旧值不清空。
   */
  enabledAt?: string
  /** 日账本，按 date 升序。 */
  days: LedgerDay[]
  /** 周结算记录，按 weekStart 升序。 */
  weeks: WeekSettlement[]
}

/**
 * 同步元信息。**刻意独立于 `AppData`**：它描述的是"本机视角的同步状态"，
 * 不属于用户数据。若塞进 `AppData`，它会被当作业务数据一起上传到云端，
 * 并且每次同步都会把一个无意义的字段差异写进云端载荷。
 */
export interface SyncMeta {
  /** 本机标识；用来判断一条云端变更是否由自己写入（回环抑制）。 */
  deviceId: string
  /** 最近一次从云端成功读取的时刻（ISO）。 */
  lastPulledAt: string | null
  /** 最近一次成功写入云端的时刻（ISO）。 */
  lastPushedAt: string | null
  /** 最近一次已知的云端修订号（当前实现取云端行的 `updated_at`）。 */
  cloudRevision: string | null
  /** 本地存在尚未成功上传的改动（离线编辑期间为 true）。 */
  dirty: boolean
  /** Browser-local identity of the snapshot this acknowledgement belongs to. */
  snapshotId?: string
  ownerId?: string
}

/** 云端快照的元信息（不含整份数据，用于廉价地比对"云端是否变了"）。 */
export interface CloudMeta {
  ownerId?: string
  exists: boolean
  revision: string | null
}

export interface ReviewDraft {
  completion: number
  quality: number
  stress: number
  text: string
}

export interface ReviewExport {
  completion: number
  quality: number
  stress: number
  text: string
}

export interface ReviewRecord {
  fileName: string
  filePath: string
  size: number
  modifiedAt: string
}

export interface LocalSnapshot {
  kind: 'ready' | 'missing' | 'recovery'
  data: AppData
  syncMeta?: Partial<SyncMeta> | null
}

export interface QuadrantApi {
  loadData(): Promise<AppData>
  loadSnapshot?(): Promise<LocalSnapshot>
  saveData(data: AppData): Promise<void>
  /** localStorage commits synchronously together with this snapshot's sync metadata. */
  commitWebSnapshot?(data: AppData, meta: SyncMeta, previousSnapshotId?: string): void
  saveReview(payload: ReviewExport): Promise<ReviewRecord>
  listReviews(): Promise<ReviewRecord[]>
  openReview(filePath: string): Promise<{ ok: boolean; error?: string }>
  /** 同步元信息独立存放：网页端 localStorage，桌面端 `sync.json`。 */
  loadSyncMeta(): Promise<Partial<SyncMeta> | null>
  saveSyncMeta(meta: SyncMeta): Promise<void>
}
