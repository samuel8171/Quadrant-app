import { describe, expect, it } from 'vitest'
import { courseOccurrences, courseWeeks, overlappingCourses, validTimetable, type Timetable } from '../src/shared/timetable'

const timetable: Timetable = {
  activeTermId: 'fall',
  terms: [{
    id: 'fall', name: '秋季', firstMonday: '2026-11-23', weekCount: 4, timeZone: 'Asia/Shanghai',
    periods: [{ number: 1, startMin: 480, endMin: 525 }, { number: 2, startMin: 530, endMin: 575 }]
  }],
  courses: [{
    id: 'c1', termId: 'fall', title: '电工技术 C', color: '#8AB4F8', location: 'A203', remark: '',
    weekday: 1, weeks: [1, 3], timing: { kind: 'periods', firstPeriod: 1, lastPeriod: 2 }
  }],
  overrides: []
}

describe('academic timetable', () => {
  it('projects odd teaching weeks with start and end from the bell schedule', () => {
    expect(courseWeeks(4, 'odd')).toEqual([1, 3])
    expect(courseWeeks(4, 'even')).toEqual([2, 4])
    expect(courseWeeks(4, 'custom', [4, 4, 3, 0, 5])).toEqual([3, 4])
    expect(courseOccurrences(timetable, '2026-11-23', '2026-12-14').map((item) =>
      [item.date, item.startMin, item.endMin])).toEqual([
      ['2026-11-23', 480, 575], ['2026-12-07', 480, 575]
    ])
  })

  it('keeps the occurrence ID on a make-up date and skips a canceled occurrence', () => {
    const adjusted: Timetable = { ...timetable, overrides: [
      { courseId: 'c1', originalDate: '2026-11-23', kind: 'move', date: '2026-11-24', startMin: 600, endMin: 660, location: 'B304' },
      { courseId: 'c1', originalDate: '2026-12-07', kind: 'cancel' }
    ] }
    expect(courseOccurrences(adjusted, '2026-11-24', '2026-12-07')).toMatchObject([
      { id: 'c1:2026-11-23', date: '2026-11-24', startMin: 600, endMin: 660, location: 'B304' }
    ])
  })

  it('finds actual overlaps and allows the exact end boundary', () => {
    expect(overlappingCourses(timetable, '2026-11-23', 560, 590)).toHaveLength(1)
    expect(overlappingCourses(timetable, '2026-11-23', 575, 590)).toHaveLength(0)
    expect(overlappingCourses(timetable, '2026-11-30', 560, 590)).toHaveLength(0)
  })

  it('rejects dangling references, inconsistent periods and impossible calendar keys', () => {
    expect(validTimetable(timetable)).toBe(true)
    expect(validTimetable({ ...timetable, activeTermId: 'missing' })).toBe(false)
    expect(validTimetable({ ...timetable, courses: [{ ...timetable.courses[0], weeks: [5] }] })).toBe(false)
    expect(validTimetable({ ...timetable, terms: [{ ...timetable.terms[0], firstMonday: '2026-02-30' }] })).toBe(false)
    expect(validTimetable({ ...timetable, terms: [{ ...timetable.terms[0], periods: [] }] })).toBe(false)
  })
})
