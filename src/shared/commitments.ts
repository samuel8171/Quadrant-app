import type { AppData, Quadrant, WeekEvent } from './types'

export type CommitmentScope = 'day' | 'week'
export type CommitmentSource = 'quadrant' | 'schedule' | 'settlement' | 'commitments'
export type CommitmentStatus = 'pending' | 'scheduled' | 'grace' | 'completed' | 'expired' |
  'late-completed' | 'canceled'

export interface CommitmentCompletion {
  actualDate: string
  recordedAt: string
  source: CommitmentSource
}

export interface Commitment {
  id: string
  quadrantEventId: string
  title: string
  quadrant: Quadrant
  scope: CommitmentScope
  startDate: string
  endDate: string
  timeZone: string
  durationMin?: number
  createdAt: string
  completion?: CommitmentCompletion
  canceledAt?: string
}

export type CreateCommitmentInput = Pick<Commitment,
  'id' | 'quadrantEventId' | 'title' | 'quadrant' | 'scope' | 'timeZone' | 'durationMin' | 'createdAt'> & {
  date: string
}

export interface RescheduleCommitmentInput {
  scope: CommitmentScope
  date: string
  durationMin?: number
  recordedAt: string
}

export interface CommitmentPenaltyCandidate {
  id: string
  commitmentId: string
  date: string
  deltaLT: -1
}

type CommitmentRange = Pick<Commitment, 'startDate' | 'endDate'>
type CommitmentWindow = CommitmentRange & Pick<Commitment, 'createdAt' | 'timeZone'>

const GRACE_DAYS = 7
const zoneFormatters = new Map<string, Intl.DateTimeFormat>()

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function nonemptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function validDuration(value: unknown): boolean {
  return value === undefined || (typeof value === 'number' && Number.isSafeInteger(value) && value > 0)
}

function isIsoInstant(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== 24) return false
  const instant = new Date(value)
  return Number.isFinite(instant.getTime()) && instant.toISOString() === value
}

// Calendar keys carry a date without a time. UTC keeps arithmetic independent
// of the host clock and its daylight saving transitions.
function calendarDate(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`)
}

function calendarKey(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function isDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false
  const parsed = calendarDate(value)
  return Number.isFinite(parsed.getTime()) && calendarKey(parsed) === value
}

function addCalendarDays(date: string, days: number): string {
  const next = calendarDate(date)
  next.setUTCDate(next.getUTCDate() + days)
  return calendarKey(next)
}

function dateFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = zoneFormatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      calendar: 'gregory',
      numberingSystem: 'latn',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    })
    zoneFormatters.set(timeZone, formatter)
  }
  return formatter
}

function validTimeZone(value: unknown): value is string {
  if (!nonemptyString(value) || /^[+-]/.test(value)) return false
  try {
    dateFormatter(value)
    return true
  } catch {
    return false
  }
}

/** Use the binding's time zone to turn an instant into a local date key. */
export function commitmentToday(now: Date, timeZone: string): string {
  const parts = Object.fromEntries(dateFormatter(timeZone).formatToParts(now).map(({ type, value }) => [type, value]))
  return `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}`
}

export function commitmentRange(scope: unknown, date: unknown): CommitmentRange | null {
  if (!isDateKey(date)) return null
  if (scope === 'day') return { startDate: date, endDate: date }
  if (scope !== 'week') return null
  const weekday = calendarDate(date).getUTCDay()
  const startDate = addCalendarDays(date, -((weekday + 6) % 7))
  const endDate = addCalendarDays(date, (7 - weekday) % 7)
  return isDateKey(startDate) && isDateKey(endDate) ? { startDate, endDate } : null
}

export function commitmentDateMatches(commitment: CommitmentRange, date: string): boolean {
  return isDateKey(date) && date >= commitment.startDate && date <= commitment.endDate
}

export function isFutureCommitmentSlot(timeZone: string, slot: Pick<WeekEvent, 'date' | 'startMin'>, now: Date): boolean {
  const today = commitmentToday(now, timeZone)
  if (slot.date !== today) return slot.date > today
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  })
  const parts = formatter.formatToParts(now)
  const hour = Number(parts.find((part) => part.type === 'hour')?.value)
  const minute = Number(parts.find((part) => part.type === 'minute')?.value)
  return slot.startMin > hour * 60 + minute
}

export function selectAvailableCommitments(
  data: Pick<AppData, 'commitments' | 'weekEvents'>,
  date: string,
  now = new Date()
): Commitment[] {
  const scheduledIds = new Set(data.weekEvents.map((event) => event.commitmentId))
  return (data.commitments ?? []).filter((item) => {
    if (scheduledIds.has(item.id) || !commitmentDateMatches(item, date)) return false
    const today = commitmentToday(now, item.timeZone)
    return date >= today && getCommitmentStatus(item, today) === 'pending'
  })
}

export function findOpenCommitmentForCard(commitments: readonly Commitment[], cardId: string): Commitment | undefined {
  let latest: Commitment | undefined
  for (const item of commitments) {
    if (item.quadrantEventId === cardId && (!latest || item.createdAt >= latest.createdAt)) latest = item
  }
  return latest && !latest.canceledAt && !latest.completion ? latest : undefined
}

export function selectCommitmentsForSettlement(
  data: Pick<AppData, 'commitments' | 'weekEvents'>,
  date: string
): Commitment[] {
  const scheduled = new Set(data.weekEvents.filter((event) => event.date === date).map((event) => event.commitmentId))
  return (data.commitments ?? []).filter((item) => !item.canceledAt &&
    (item.endDate === date || scheduled.has(item.id) || item.completion?.actualDate === date))
}

/** The last date on which an on-time completion can be recorded. */
export function commitmentGraceEndDate(commitment: Pick<Commitment, 'endDate'>): string {
  return addCalendarDays(commitment.endDate, GRACE_DAYS)
}

function recordedDay(commitment: CommitmentWindow, recordedAt: unknown): string | null {
  if (!isIsoInstant(recordedAt) || recordedAt < commitment.createdAt) return null
  return commitmentToday(new Date(recordedAt), commitment.timeZone)
}

function validCompletion(commitment: CommitmentWindow, completion: unknown): completion is CommitmentCompletion {
  if (!isRecord(completion)) return false
  const { actualDate, recordedAt, source } = completion
  if (source !== 'quadrant' && source !== 'schedule' && source !== 'settlement' && source !== 'commitments') return false
  if (!isDateKey(actualDate) || actualDate < commitment.startDate) return false
  const submitted = recordedDay(commitment, recordedAt)
  return submitted !== null && actualDate <= submitted &&
    (actualDate <= commitment.endDate || submitted > commitmentGraceEndDate(commitment))
}

function canCancelAt(commitment: CommitmentWindow, canceledAt: unknown): boolean {
  const today = recordedDay(commitment, canceledAt)
  return today !== null && today <= commitment.endDate
}

export function getCommitmentStatus(commitment: Commitment, today: string, hasSchedule = false): CommitmentStatus {
  if (commitment.canceledAt) return 'canceled'
  if (commitment.completion) {
    const { actualDate, recordedAt } = commitment.completion
    const submitted = commitmentToday(new Date(recordedAt), commitment.timeZone)
    return commitmentDateMatches(commitment, actualDate) && submitted <= commitmentGraceEndDate(commitment)
      ? 'completed'
      : 'late-completed'
  }
  if (today <= commitment.endDate) return hasSchedule ? 'scheduled' : 'pending'
  return today <= commitmentGraceEndDate(commitment) ? 'grace' : 'expired'
}

function isOpenAt(commitment: Commitment, timestamp: string): boolean {
  const closedAt = commitment.canceledAt ?? commitment.completion?.recordedAt
  if (closedAt !== undefined && closedAt <= timestamp) return false
  return commitmentToday(new Date(timestamp), commitment.timeZone) <= commitmentGraceEndDate(commitment)
}

export function createCommitment(existing: readonly Commitment[], input: CreateCommitmentInput): Commitment | null {
  const { id, quadrantEventId, title, quadrant, scope, date, timeZone, durationMin, createdAt } = input
  const range = commitmentRange(scope, date)
  if (!range) return null

  const commitment = {
    id, quadrantEventId, title, quadrant, scope, ...range, timeZone, createdAt,
    ...(durationMin === undefined ? {} : { durationMin })
  }
  if (!validCommitment(commitment)) return null
  const duplicate = existing.some((other) => other.id === id ||
    (other.quadrantEventId === quadrantEventId && isOpenAt(other, createdAt)))
  return duplicate ? null : commitment
}

export function recordCommitmentCompletion(commitment: Commitment, completion: CommitmentCompletion): Commitment | null {
  if (commitment.completion || commitment.canceledAt || !validCompletion(commitment, completion)) return null
  return { ...commitment, completion: { ...completion } }
}

export function cancelCommitment(commitment: Commitment, canceledAt: string): Commitment | null {
  if (commitment.completion || commitment.canceledAt || !canCancelAt(commitment, canceledAt)) return null
  return { ...commitment, canceledAt }
}

export function rescheduleCommitment(commitment: Commitment, input: RescheduleCommitmentInput): Commitment | null {
  if (commitment.completion || commitment.canceledAt || !validDuration(input.durationMin)) return null
  const today = recordedDay(commitment, input.recordedAt)
  if (today === null || today > commitment.endDate) return null
  const range = commitmentRange(input.scope, input.date)
  if (!range || range.endDate < today || !isDateKey(commitmentGraceEndDate(range))) return null

  const { durationMin: _previousDuration, ...rest } = commitment
  return {
    ...rest, scope: input.scope, ...range,
    ...(input.durationMin === undefined ? {} : { durationMin: input.durationMin })
  }
}

/** Produce an identified adjustment preview for the reconciliation day. */
export function previewCommitmentPenalty(
  commitment: Commitment,
  today: string,
  postedAdjustmentIds?: ReadonlySet<string>
): CommitmentPenaltyCandidate | null {
  if (!isDateKey(today) || today <= commitmentGraceEndDate(commitment)) return null
  const status = getCommitmentStatus(commitment, today)
  if (status !== 'expired' && status !== 'late-completed') return null
  const id = `commitment-miss:${commitment.id}`
  return postedAdjustmentIds?.has(id) ? null : { id, commitmentId: commitment.id, date: today, deltaLT: -1 }
}

function validCommitment(value: unknown): value is Commitment {
  if (!isRecord(value)) return false
  const { id, quadrantEventId, title, quadrant, scope, startDate, endDate, timeZone, createdAt } = value
  if (!nonemptyString(id) || !nonemptyString(quadrantEventId) || !nonemptyString(title)) return false
  if (quadrant !== 1 && quadrant !== 2 && quadrant !== 3 && quadrant !== 4) return false
  const range = commitmentRange(scope, startDate)
  if (!range || range.startDate !== startDate || range.endDate !== endDate) return false
  if (!validTimeZone(timeZone) || !isIsoInstant(createdAt) || !validDuration(value.durationMin)) return false
  if (!isDateKey(commitmentGraceEndDate(range)) || commitmentToday(new Date(createdAt), timeZone) > endDate) return false

  const window = { ...range, timeZone, createdAt }
  if (value.completion !== undefined) {
    return value.canceledAt === undefined && validCompletion(window, value.completion)
  }
  return value.canceledAt === undefined || canCancelAt(window, value.canceledAt)
}

export function validCommitments(value: unknown): value is Commitment[] {
  if (!Array.isArray(value)) return false
  const commitments = [...value]
  if (!commitments.every(validCommitment)) return false

  const ids = new Set<string>()
  const lastByCard = new Map<string, Commitment>()
  commitments.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  for (const commitment of commitments) {
    if (ids.has(commitment.id)) return false
    ids.add(commitment.id)

    // A finished or expired binding may coexist with a later binding for the same card.
    if (!isOpenAt(commitment, commitment.createdAt)) continue
    const previous = lastByCard.get(commitment.quadrantEventId)
    if (previous && isOpenAt(previous, commitment.createdAt)) return false
    lastByCard.set(commitment.quadrantEventId, commitment)
  }
  return true
}
