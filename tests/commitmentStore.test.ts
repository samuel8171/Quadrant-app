import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetSyncGate, useAppStore } from '../src/renderer/src/state/appStore'
import { decodeAppData } from '../src/shared/appDataCodec'
import { previewCommitmentPenalty, selectAvailableCommitments } from '../src/shared/commitments'
import { defaultData, isEmptyData } from '../src/shared/defaults'
import { DEFAULT_MONEY_CONFIG } from '../src/shared/money'
import type { QuadrantEvent, WeekEvent } from '../src/shared/types'

vi.mock('../src/renderer/src/lib/cloudSync2', () => ({
  pushCloudData: vi.fn(), fetchCloudData: vi.fn(), fetchCloudMeta: vi.fn(),
  hasCloudSession: vi.fn(() => false), announceSync: vi.fn()
}))

const card: QuadrantEvent = {
  id: 'card', text: '物理实验报告', quadrant: 2, x: -20, y: 40, width: 10, remark: '',
  createdAt: '2026-12-01T00:00:00.000Z'
}
const schedule: WeekEvent = {
  id: 'existing', title: card.text, quadrant: card.quadrant, date: '2026-12-04',
  startMin: 600, endMin: 660, color: '#abcdef', remark: '', createdAt: card.createdAt,
  showInQuadrant: true, quadrantEventId: card.id
}

function bind(scope: 'day' | 'week' = 'week', date = '2026-12-04'): string {
  const id = useAppStore.getState().bindCommitment(card.id, { scope, date, timeZone: 'Asia/Shanghai' })
  expect(id).toEqual(expect.any(String))
  return id!
}

describe('planner commitments in the app store', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-02T02:00:00.000Z') })
    resetSyncGate()
    useAppStore.setState({ data: { ...defaultData(), events: [card] }, loaded: true, recoveryMode: false })
  })

  afterEach(() => {
    resetSyncGate()
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('preserves the original card and offers a commitment only for matching planning dates', () => {
    const id = bind()
    expect(useAppStore.getState().bindCommitment(card.id, {
      scope: 'day', date: '2026-12-10', timeZone: 'Asia/Shanghai'
    })).toBeNull()
    const { data } = useAppStore.getState()
    expect(data.events).toEqual([card])
    expect(selectAvailableCommitments(data, '2026-12-06').map((item) => item.id)).toEqual([id])
    expect(selectAvailableCommitments(data, '2026-12-07')).toEqual([])
    expect(selectAvailableCommitments(data, '2026-12-06', new Date('2026-12-06T16:00:00.000Z'))).toEqual([])
    expect(decodeAppData(JSON.parse(JSON.stringify(data)))).toMatchObject({ kind: 'ready', data: { version: 3 } })
    expect(isEmptyData({ ...defaultData(), version: 3, commitments: data.commitments })).toBe(false)
  })

  it('adopts a compatible existing schedule and leaves the original card in place when unscheduled', () => {
    useAppStore.setState({ data: { ...defaultData(), events: [card], weekEvents: [schedule] } })
    const id = bind()
    const { data, deleteWeekEvent } = useAppStore.getState()
    expect(data.weekEvents).toEqual([{ ...schedule, quadrantEventId: undefined, showInQuadrant: false, commitmentId: id }])
    expect(selectAvailableCommitments(data, schedule.date)).toEqual([])
    deleteWeekEvent(schedule.id)
    const next = useAppStore.getState().data
    expect(next.events).toEqual([card])
    expect(selectAvailableCommitments(next, schedule.date).map((item) => item.id)).toEqual([id])
  })

  it('rejects an invalid time or date and updates one schedule when rescheduled', () => {
    const id = bind()
    const store = useAppStore.getState()
    expect(store.scheduleCommitment(id, { date: '2026-12-02', startMin: 550, endMin: 630 })).toBe(false)
    expect(store.scheduleCommitment(id, { date: '2026-12-07', startMin: 550, endMin: 630 })).toBe(false)
    expect(store.scheduleCommitment(id, { date: '2026-12-04', startMin: 600, endMin: 630 })).toBe(true)
    const event = useAppStore.getState().data.weekEvents[0]
    expect(store.scheduleCommitment(id, { date: '2026-12-05', startMin: 720, endMin: 750 })).toBe(true)
    expect(useAppStore.getState().data.weekEvents).toMatchObject([{
      id: event.id, commitmentId: id, date: '2026-12-05', startMin: 720, endMin: 750
    }])
    expect(store.updateWeekEvent(event.id, { date: '2026-12-07' }).ok).toBe(false)
    expect(store.changeCommitmentWindow(id, { scope: 'day', date: '2026-12-06' })).toBe(true)
    expect(useAppStore.getState().data.weekEvents).toEqual([])
  })

  it('records one settlement completion after the deadline and removes the original card', () => {
    const id = bind('day')
    const store = useAppStore.getState()
    expect(store.scheduleCommitment(id, { date: '2026-12-04', startMin: 600, endMin: 630 })).toBe(true)
    vi.setSystemTime(new Date('2026-12-08T02:00:00.000Z'))
    expect(store.completeCommitment(id, '2026-12-05', 'settlement')).toBe(false)
    expect(store.completeCommitment(id, '2026-12-04', 'settlement')).toBe(true)
    expect(store.completeCommitment(id, '2026-12-04', 'schedule')).toBe(false)
    const { data } = useAppStore.getState()
    expect(data.events).toEqual([])
    expect(data.weekEvents).toMatchObject([{ commitmentId: id }])
    expect(data.commitments).toMatchObject([{ id, completion: {
      actualDate: '2026-12-04', source: 'settlement', recordedAt: '2026-12-08T02:00:00.000Z'
    } }])
    expect(decodeAppData(data).kind).toBe('ready')
    expect(decodeAppData({ ...data, version: 2 }).kind).toBe('recovery')
    expect(decodeAppData({ ...data, commitments: [] }).kind).toBe('recovery')
  })

  it('uses the commitment ID for quadrant completion and charges an explicitly recorded duration once', () => {
    const id = bind()
    const store = useAppStore.getState()
    expect(store.scheduleCommitment(id, { date: '2026-12-04', startMin: 600, endMin: 630 })).toBe(true)
    useAppStore.setState({ data: {
      ...useAppStore.getState().data,
      money: { enabled: true, config: DEFAULT_MONEY_CONFIG, days: [], weeks: [] }
    } })
    store.completeQuadrantEvent(card, { billable: true, actualMin: 30 }, 600, '2026-12-02')
    store.completeQuadrantEvent(card, { billable: true, actualMin: 30 }, 600, '2026-12-02')
    const { data } = useAppStore.getState()
    expect(data.events).toEqual([])
    expect(data.weekEvents).toEqual([])
    expect(data.commitments).toMatchObject([{ id, completion: { actualDate: '2026-12-02', source: 'quadrant' } }])
    expect(data.money?.days[0].entries).toMatchObject([{ actualMin: 30, commitmentId: id, deltaLT: 0 }])
  })

  it('settles a skipped linked slot without posting the normal miss penalty', () => {
    const id = bind()
    const store = useAppStore.getState()
    expect(store.scheduleCommitment(id, { date: '2026-12-04', startMin: 600, endMin: 630 })).toBe(true)
    useAppStore.setState({ data: {
      ...useAppStore.getState().data,
      money: { enabled: true, config: DEFAULT_MONEY_CONFIG, days: [], weeks: [] }
    } })
    const [event] = useAppStore.getState().data.weekEvents
    vi.setSystemTime(new Date('2026-12-05T02:00:00.000Z'))
    store.commitDaySettlement(event.date, [{
      id: 'legacy-row', kind: 'planned', sourceId: event.id, title: event.title, quadrant: event.quadrant,
      plannedMin: 30, actualMin: 0, done: false, nightMin: 0, costTC: 0, deltaLT: -1
    }], { videoMin: 0, gameMin: 0, latePhone: false })
    const { data } = useAppStore.getState()
    expect(data.money?.days.find((day) => day.date === event.date)).toMatchObject({
      settledAt: '2026-12-05T02:00:00.000Z', entries: [], deltaLT: 0
    })
    expect(data.commitments?.[0].completion).toBeUndefined()
  })

  it('keeps one explicitly billed completion in the frozen settlement', () => {
    const id = bind('day')
    useAppStore.setState({ data: {
      ...useAppStore.getState().data,
      money: { enabled: true, config: DEFAULT_MONEY_CONFIG, days: [], weeks: [] }
    } })
    const store = useAppStore.getState()
    vi.setSystemTime(new Date('2026-12-05T02:00:00.000Z'))
    expect(store.completeCommitment(id, '2026-12-04', 'settlement', { actualMin: 30, nowMin: 630 })).toBe(true)
    store.commitDaySettlement('2026-12-04', [], { videoMin: 0, gameMin: 0, latePhone: false })
    const day = useAppStore.getState().data.money?.days.find((item) => item.date === '2026-12-04')
    expect(day).toMatchObject({
      settledAt: '2026-12-05T02:00:00.000Z', deltaLT: 0, entries: [{ commitmentId: id, actualMin: 30, done: true }]
    })
  })

  it('records a late completion with its preview without opening a historical ledger day for billing', () => {
    const id = bind('day')
    useAppStore.setState({ data: {
      ...useAppStore.getState().data,
      money: { enabled: true, config: DEFAULT_MONEY_CONFIG, days: [], weeks: [] }
    } })
    vi.setSystemTime(new Date('2026-12-12T02:00:00.000Z'))
    expect(useAppStore.getState().completeCommitment(id, '2026-12-04', 'commitments', { actualMin: 30, nowMin: 630 })).toBe(true)
    expect(useAppStore.getState().data.money?.days).toEqual([])
    const item = useAppStore.getState().data.commitments![0]
    expect(item.completion?.actualDate).toBe('2026-12-04')
    expect(previewCommitmentPenalty(item, '2026-12-12')).toMatchObject({ id: `commitment-miss:${id}`, deltaLT: -1 })
  })
})
