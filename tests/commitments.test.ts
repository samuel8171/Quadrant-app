import { describe, expect, it } from 'vitest'
import {
  cancelCommitment,
  commitmentDateMatches,
  commitmentGraceEndDate,
  commitmentToday,
  createCommitment,
  getCommitmentStatus,
  previewCommitmentPenalty,
  recordCommitmentCompletion,
  rescheduleCommitment,
  validCommitments
} from '../src/shared/commitments'
import type { Commitment, CommitmentCompletion, CreateCommitmentInput } from '../src/shared/commitments'

const input: CreateCommitmentInput = {
  id: 'commitment-1',
  quadrantEventId: 'card-1',
  title: '写物理实验报告',
  quadrant: 2,
  scope: 'week',
  date: '2026-12-02',
  timeZone: 'Asia/Shanghai',
  durationMin: 60,
  createdAt: '2026-12-02T04:00:00.000Z'
}

const commitment: Commitment = {
  id: 'commitment-1',
  quadrantEventId: 'card-1',
  title: '写物理实验报告',
  quadrant: 2,
  scope: 'week',
  startDate: '2026-11-30',
  endDate: '2026-12-06',
  timeZone: 'Asia/Shanghai',
  durationMin: 60,
  createdAt: '2026-12-02T04:00:00.000Z'
}

const onTimeEvidence: CommitmentCompletion = {
  actualDate: '2026-12-06',
  recordedAt: '2026-12-08T04:00:00.000Z',
  source: 'settlement'
}

describe('commitment range and availability', () => {
  it('binds a week from Monday through Sunday even when its Monday has passed', () => {
    expect(createCommitment([], { ...input, date: '2026-11-30' })).toEqual(commitment)
    expect(commitmentDateMatches(commitment, '2026-11-30')).toBe(true)
    expect(commitmentDateMatches(commitment, '2026-12-06')).toBe(true)
    expect(commitmentDateMatches(commitment, '2026-11-29')).toBe(false)
    expect(commitmentDateMatches(commitment, '2026-12-07')).toBe(false)
  })

  it('permits browsing a future bound day and recognizes an existing schedule', () => {
    const future = createCommitment([], { ...input, scope: 'day', date: '2026-12-10' })!
    expect(future).toMatchObject({ startDate: '2026-12-10', endDate: '2026-12-10' })
    expect(getCommitmentStatus(future, '2026-12-02')).toBe('pending')
    expect(getCommitmentStatus(future, '2026-12-02', true)).toBe('scheduled')
    expect(commitmentDateMatches(future, '2026-12-09')).toBe(false)
  })

  it('excludes expired ranges even if the user views their old scheduled dates', () => {
    expect(getCommitmentStatus(commitment, '2026-12-06', true)).toBe('scheduled')
    expect(getCommitmentStatus(commitment, '2026-12-07', true)).toBe('grace')
    expect(getCommitmentStatus(commitment, '2026-12-13')).toBe('grace')
    expect(getCommitmentStatus(commitment, '2026-12-14', true)).toBe('expired')
  })

  it.each([
    { scope: 'day' as const, date: '2026-12-01' },
    { scope: 'week' as const, date: '2026-11-29' },
    { date: '2026-12-2' },
    { date: '2027-02-29' },
    { timeZone: 'Mars/Olympus_Mons' },
    { durationMin: 0 }
  ])('rejects invalid creation fields %o', (invalid) => {
    expect(createCommitment([], { ...input, ...invalid })).toBeNull()
  })

  it('does not create a second binding for the same card during grace', () => {
    const next = { ...input, id: 'commitment-2', date: '2026-12-20' }
    expect(createCommitment([commitment], { ...next, createdAt: '2026-12-13T15:59:59.999Z' })).toBeNull()
    expect(createCommitment([commitment], { ...next, createdAt: '2026-12-13T16:00:00.000Z' })).toMatchObject({
      id: 'commitment-2',
      quadrantEventId: 'card-1'
    })
  })

  it('prevents reusing a binding ID after closure', () => {
    const canceled = { ...commitment, canceledAt: '2026-12-03T04:00:00.000Z' }
    const next = { ...input, createdAt: '2026-12-04T04:00:00.000Z' }
    expect(createCommitment([canceled], next)).toBeNull()
    expect(createCommitment([canceled], { ...next, id: 'commitment-2' })).toMatchObject({ id: 'commitment-2' })
  })
})

describe('commitment completion and cancellation', () => {
  it('records the actual day and original recording time once, across entry points', () => {
    const completed = recordCommitmentCompletion(commitment, onTimeEvidence)!
    expect(completed.completion).toEqual(onTimeEvidence)
    expect(getCommitmentStatus(completed, '2026-12-16', true)).toBe('completed')
    expect(recordCommitmentCompletion(completed, { ...onTimeEvidence, source: 'schedule' })).toBeNull()
    expect(cancelCommitment(completed, '2026-12-06T04:00:00.000Z')).toBeNull()
  })

  it.each([
    { actualDate: '2026-12-00' },
    { actualDate: '2026-12-7' },
    { actualDate: '2026-11-29' },
    { actualDate: '2026-12-07' },
    { actualDate: '2026-12-06', recordedAt: '2026-12-05T04:00:00.000Z' },
    { actualDate: '2026-12-02', recordedAt: '2026-12-02T01:00:00.000Z' },
    { recordedAt: '2026-12-08' }
  ])('rejects invalid completion evidence %o', (invalid) => {
    expect(recordCommitmentCompletion(commitment, { ...onTimeEvidence, ...invalid })).toBeNull()
  })

  it('uses local midnight in the saved zone at the end of the seven grace days', () => {
    const lastMoment = '2026-12-13T15:59:59.999Z'
    const nextMoment = '2026-12-13T16:00:00.000Z'
    expect(commitmentToday(new Date(lastMoment), 'Asia/Shanghai')).toBe('2026-12-13')
    expect(commitmentToday(new Date(nextMoment), 'Asia/Shanghai')).toBe('2026-12-14')

    const onTime = recordCommitmentCompletion(commitment, { ...onTimeEvidence, recordedAt: lastMoment })!
    const late = recordCommitmentCompletion(commitment, { ...onTimeEvidence, recordedAt: nextMoment })!
    expect(getCommitmentStatus(onTime, '2026-12-14')).toBe('completed')
    expect(getCommitmentStatus(late, '2026-12-14')).toBe('late-completed')
  })

  it('crosses daylight saving time using calendar days', () => {
    const weekend = createCommitment([], {
      ...input,
      scope: 'day',
      date: '2026-03-07',
      timeZone: 'America/New_York',
      createdAt: '2026-03-06T16:00:00.000Z'
    })!
    expect(commitmentGraceEndDate(weekend)).toBe('2026-03-14')
    const completed = recordCommitmentCompletion(weekend, {
      actualDate: '2026-03-07',
      recordedAt: '2026-03-15T03:59:59.999Z',
      source: 'commitments'
    })!
    expect(getCommitmentStatus(completed, '2026-03-15')).toBe('completed')
  })

  it('keeps on-time cancellation in history and stops changes after the deadline', () => {
    const canceled = cancelCommitment(commitment, '2026-12-06T15:59:59.999Z')!
    expect(canceled.canceledAt).toBe('2026-12-06T15:59:59.999Z')
    expect(getCommitmentStatus(canceled, '2026-12-14', true)).toBe('canceled')
    expect(recordCommitmentCompletion(canceled, onTimeEvidence)).toBeNull()
    expect(cancelCommitment(commitment, '2026-12-06T16:00:00.000Z')).toBeNull()
  })

  it('moves an open range without changing the binding ID and rejects edits during grace', () => {
    const patch = { scope: 'day' as const, date: '2026-12-08', recordedAt: '2026-12-06T12:00:00.000Z' }
    const next = rescheduleCommitment(commitment, patch)!
    expect(next).toMatchObject({
      id: 'commitment-1', quadrantEventId: 'card-1', startDate: '2026-12-08', endDate: '2026-12-08'
    })
    expect(next.durationMin).toBeUndefined()
    expect(rescheduleCommitment(commitment, { ...patch, recordedAt: '2026-12-06T16:00:00.000Z' })).toBeNull()
    expect(rescheduleCommitment(commitment, { ...patch, date: '2026-12-05' })).toBeNull()
  })
})

describe('commitment penalty preview', () => {
  it('previews one identified adjustment on the reconciliation date after grace', () => {
    expect(previewCommitmentPenalty(commitment, '2026-12-13')).toBeNull()
    expect(previewCommitmentPenalty(commitment, '2026-12-15')).toEqual({
      id: 'commitment-miss:commitment-1',
      commitmentId: 'commitment-1',
      date: '2026-12-15',
      deltaLT: -1
    })
    expect(previewCommitmentPenalty(commitment, '2026-12-16', new Set(['commitment-miss:commitment-1']))).toBeNull()
  })

  it('preserves the missed deadline after late work and waives on-time evidence or cancellation', () => {
    const late = recordCommitmentCompletion(commitment, {
      actualDate: '2026-12-14', recordedAt: '2026-12-16T04:00:00.000Z', source: 'commitments'
    })!
    expect(getCommitmentStatus(late, '2026-12-16')).toBe('late-completed')
    expect(previewCommitmentPenalty(late, '2026-12-16')?.deltaLT).toBe(-1)
    expect(previewCommitmentPenalty({ ...commitment, completion: onTimeEvidence }, '2026-12-16')).toBeNull()
    expect(previewCommitmentPenalty({ ...commitment, canceledAt: '2026-12-06T04:00:00.000Z' }, '2026-12-16')).toBeNull()
  })
})

describe('commitment snapshot validation', () => {
  it('preserves closed history along with the next binding for the same card', () => {
    const canceled = { ...commitment, canceledAt: '2026-12-03T04:00:00.000Z' }
    const next = { ...commitment, id: 'commitment-2', createdAt: '2026-12-04T04:00:00.000Z' }
    expect(validCommitments([next, canceled])).toBe(true)
    expect(validCommitments([{ ...commitment, completion: onTimeEvidence }])).toBe(true)
  })

  it.each([
    { endDate: '2026-12-05' },
    { startDate: '2026-11-29', endDate: '2026-12-05' },
    { startDate: '2027-02-29' },
    { durationMin: 30.5 },
    { completion: { ...onTimeEvidence, source: 'missing' } },
    { completion: { ...onTimeEvidence, actualDate: '2026-12-07' } },
    { completion: onTimeEvidence, canceledAt: '2026-12-03T04:00:00.000Z' },
    { canceledAt: '2026-12-06T16:00:00.000Z' }
  ])('rejects malformed persisted fields %o', (invalid) => {
    expect(validCommitments([{ ...commitment, ...invalid }])).toBe(false)
  })

  it('rejects repeated IDs and simultaneous open bindings for a card', () => {
    expect(validCommitments([commitment, { ...commitment, quadrantEventId: 'card-2' }])).toBe(false)
    expect(validCommitments([commitment, { ...commitment, id: 'commitment-2' }])).toBe(false)
    expect(validCommitments([commitment, { ...commitment, id: 'commitment-2', quadrantEventId: 'card-2' }])).toBe(true)
  })
})
