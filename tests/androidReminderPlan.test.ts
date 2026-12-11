import { describe, expect, it } from 'vitest'
import type { Commitment } from '../src/shared/commitments'
import { DEFAULT_MONEY_CONFIG } from '../src/shared/money'
import type { Timetable } from '../src/shared/timetable'
import type { MoneyState, WeekEvent } from '../src/shared/types'
import { obsoleteAndroidReminderIds, planAndroidCourseReminders, planAndroidReminders, reconcileAndroidReminders } from '../src/renderer/src/lib/androidReminderPlan'

const timetable: Timetable = {
  activeTermId: 'term',
  terms: [{ id: 'term', name: '秋季学期', firstMonday: '2026-11-30', weekCount: 5, timeZone: 'Asia/Shanghai', periods: [] }],
  courses: [{
    id: 'physics', termId: 'term', title: '物理实验', weekday: 1, weeks: [1, 2, 3, 4, 5],
    color: '#8AB4F8', location: '实验楼', remark: '', timing: { kind: 'clock', startMin: 540, endMin: 600 }
  }],
  overrides: [{ kind: 'cancel', courseId: 'physics', originalDate: '2026-11-30' }]
}

describe('Android course reminder plan', () => {
  it('uses the term time zone, honors cancellations, and schedules only the next 14 days', () => {
    const desired = planAndroidCourseReminders(timetable, 'account', new Date('2026-11-29T23:00:00Z'))

    expect(desired).toEqual([expect.objectContaining({
      ownerId: 'account', occurrenceId: 'physics:2026-12-07', date: '2026-12-07', at: '2026-12-07T00:50:00.000Z',
      title: '物理实验', body: '09:00 · 实验楼'
    })])
  })

  it('treats an occurrence moved to a new day as the same reminder and ignores elapsed reminders', () => {
    const moved: Timetable = {
      ...timetable,
      overrides: [
        ...timetable.overrides,
        { kind: 'move', courseId: 'physics', originalDate: '2026-12-07', date: '2026-12-08', startMin: 660, endMin: 720, location: '教学楼' }
      ]
    }
    const reminder = planAndroidCourseReminders(moved, 'account', new Date('2026-12-08T02:00:00Z'))[0]
    expect(reminder).toMatchObject({ occurrenceId: 'physics:2026-12-07', date: '2026-12-08', at: '2026-12-08T02:50:00.000Z', body: '11:00 · 教学楼' })
    expect(planAndroidCourseReminders(moved, 'account', new Date(reminder.at))).not.toContainEqual(reminder)
  })

  it('schedules a course across a campus time-zone daylight saving change', () => {
    const winter: Timetable = {
      ...timetable,
      overrides: [],
      terms: [{ ...timetable.terms[0], firstMonday: '2026-10-26', timeZone: 'America/New_York' }],
      courses: [{ ...timetable.courses[0], weeks: [1, 2] }]
    }

    expect(planAndroidCourseReminders(winter, 'account', new Date('2026-10-26T00:00:00Z')).map((item) => item.at))
      .toEqual(['2026-10-26T12:50:00.000Z', '2026-11-02T13:50:00.000Z'])
  })

  it('keeps unchanged native reminders, preserves IDs for edits, and cancels departed accounts', () => {
    const desired = planAndroidCourseReminders(timetable, 'account', new Date('2026-11-29T23:00:00Z'))
    const first = reconcileAndroidReminders(desired, [])
    const original = first.schedule[0]
    const unrelated = { id: original.id, extra: { source: 'other' } }
    const distinct = reconcileAndroidReminders(desired, [unrelated]).schedule[0]
    expect(distinct.id).not.toBe(unrelated.id)
    expect(reconcileAndroidReminders(desired, [distinct, unrelated])).toEqual({ cancel: [], schedule: [] })

    const changed = [{ ...desired[0], body: '09:00 · 新教室' }]
    const updated = reconcileAndroidReminders(changed, [distinct, unrelated])
    expect(updated.cancel).toEqual([{ id: distinct.id }])
    expect(updated.schedule).toEqual([expect.objectContaining({ id: distinct.id, body: changed[0].body, isExactNotification: false })])
    expect(reconcileAndroidReminders([], [distinct, unrelated])).toEqual({ cancel: [{ id: distinct.id }], schedule: [] })
  })

  it('keeps current-owner and unrelated delivered notices and clears planner notices after sign-out', () => {
    const first = planAndroidCourseReminders(timetable, 'previous', new Date('2026-11-29T23:00:00Z'))
    const second = planAndroidCourseReminders(timetable, 'current', new Date('2026-11-29T23:00:00Z'))
    const [previous, current] = reconcileAndroidReminders([...first, ...second], []).schedule
    const stored = [previous, current, { id: 4, extra: { source: 'other' } }]
    expect(obsoleteAndroidReminderIds(stored, 'current')).toEqual([previous.id])
    expect(obsoleteAndroidReminderIds(stored)).toEqual([previous.id, current.id])
  })
})

describe('Android planner reminders', () => {
  const weekEvent: WeekEvent = {
    id: 'work', title: '看书', date: '2026-12-02', startMin: 660, endMin: 720, color: '#8AB4F8',
    quadrant: 2, remark: '', showInQuadrant: false, createdAt: '2026-11-30T00:00:00.000Z'
  }
  const commitment: Commitment = {
    id: 'day', quadrantEventId: 'work', title: '看书', quadrant: 2, scope: 'day',
    startDate: '2026-12-02', endDate: '2026-12-02', timeZone: 'Asia/Shanghai', createdAt: weekEvent.createdAt
  }
  const now = new Date('2026-12-02T02:00:00Z')

  it('schedules upcoming events and groups unfinished day and week deadlines separately', () => {
    const week: Commitment = { ...commitment, id: 'week', scope: 'week', startDate: '2026-11-30', endDate: '2026-12-06' }
    const done: Commitment = { ...commitment, id: 'done', completion: { actualDate: '2026-12-02', recordedAt: '2026-12-02T01:00:00.000Z', source: 'schedule' } }
    const result = planAndroidReminders({
      weekEvents: [weekEvent, { ...weekEvent, id: 'dismissed', commitmentId: 'done' }],
      commitments: [commitment, { ...commitment, id: 'second' }, week, done]
    }, 'account', now, 'Asia/Shanghai')

    expect(result).toEqual([
      expect.objectContaining({ kind: 'schedule', occurrenceId: 'work', at: '2026-12-02T02:50:00.000Z' }),
      expect.objectContaining({ kind: 'commitment-day', at: '2026-12-02T12:00:00.000Z', body: '还有 2 项未完成' }),
      expect.objectContaining({ kind: 'commitment-week', at: '2026-12-06T10:00:00.000Z', body: '还有 1 项未完成' })
    ])
  })

  it('schedules the next due daily settlement only while the ledger is enabled', () => {
    const money: MoneyState = { enabled: true, enabledAt: '2026-12-02', config: DEFAULT_MONEY_CONFIG, days: [], weeks: [] }
    expect(planAndroidReminders({ weekEvents: [], money }, 'account', now, 'Asia/Shanghai')).toEqual([
      expect.objectContaining({ kind: 'settlement', at: '2026-12-03T12:30:00.000Z', body: '还有 1 天待结算' })
    ])
    expect(planAndroidReminders({ weekEvents: [], money: { ...money, enabled: false } }, 'account', now, 'Asia/Shanghai')).toEqual([])
  })
})
