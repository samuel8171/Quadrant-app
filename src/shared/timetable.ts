export interface TimetablePeriod {
  number: number
  startMin: number
  endMin: number
}

export interface TimetableTerm {
  id: string
  name: string
  firstMonday: string
  weekCount: number
  timeZone: string
  periods: TimetablePeriod[]
}

export type CourseTiming =
  | { kind: 'periods'; firstPeriod: number; lastPeriod: number }
  | { kind: 'clock'; startMin: number; endMin: number }

export interface TimetableCourse {
  id: string
  termId: string
  title: string
  color: string
  location: string
  remark: string
  weekday: number
  weeks: number[]
  timing: CourseTiming
}

export type CourseOverride = { courseId: string; originalDate: string } & (
  | { kind: 'cancel' }
  | { kind: 'move'; date: string; startMin: number; endMin: number; location: string }
)

export interface Timetable {
  activeTermId: string
  terms: TimetableTerm[]
  courses: TimetableCourse[]
  overrides: CourseOverride[]
}

export interface CourseOccurrence {
  id: string
  courseId: string
  originalDate: string
  date: string
  title: string
  color: string
  location: string
  remark: string
  startMin: number
  endMin: number
}

export type CourseRepeat = 'every' | 'odd' | 'even' | 'custom'

const DAY_MS = 86_400_000

function dateTimestamp(date: string): number {
  return Date.parse(`${date}T00:00:00Z`)
}

function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const timestamp = dateTimestamp(value)
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value
}

function isIntegerIn(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

function isTimeRange(start: unknown, end: unknown): boolean {
  return isIntegerIn(start, 0, 1439) && isIntegerIn(end, start + 1, 1440)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function nonBlank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function validTimeZone(value: unknown): boolean {
  if (!nonBlank(value)) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: value })
    return true
  } catch {
    return false
  }
}

export function courseWeeks(weekCount: number, repeat: CourseRepeat, selection: readonly number[] = []): number[] {
  if (!isIntegerIn(weekCount, 1, 60)) return []
  if (repeat === 'custom') {
    return [...new Set(selection.filter((week) => isIntegerIn(week, 1, weekCount)))].sort((a, b) => a - b)
  }
  const weeks = Array.from({ length: weekCount }, (_, i) => i + 1)
  return repeat === 'every' ? weeks : weeks.filter((week) => week % 2 === (repeat === 'odd' ? 1 : 0))
}

export function teachingWeekAt(term: TimetableTerm, date: string): number | null {
  if (!isCalendarDate(date)) return null
  const week = Math.floor((dateTimestamp(date) - dateTimestamp(term.firstMonday)) / (7 * DAY_MS)) + 1
  return isIntegerIn(week, 1, term.weekCount) ? week : null
}

export function courseMinutes(term: TimetableTerm, timing: CourseTiming): { startMin: number; endMin: number } | null {
  if (timing.kind === 'clock') {
    return isTimeRange(timing.startMin, timing.endMin)
      ? { startMin: timing.startMin, endMin: timing.endMin }
      : null
  }
  const first = term.periods.find((period) => period.number === timing.firstPeriod)
  const last = term.periods.find((period) => period.number === timing.lastPeriod)
  return first && last && first.number <= last.number
    ? { startMin: first.startMin, endMin: last.endMin }
    : null
}

function validTerm(value: unknown): value is TimetableTerm {
  if (!isRecord(value) || !nonBlank(value.id) || !nonBlank(value.name) || !isCalendarDate(value.firstMonday) ||
      new Date(dateTimestamp(value.firstMonday)).getUTCDay() !== 1 || !isIntegerIn(value.weekCount, 1, 60) ||
      !validTimeZone(value.timeZone) || !Array.isArray(value.periods) || value.periods.length > 40) return false

  let previousEnd = 0
  return value.periods.every((period: unknown, index) => {
    if (!isRecord(period) || period.number !== index + 1 || !isTimeRange(period.startMin, period.endMin) ||
        (period.startMin as number) < previousEnd) return false
    previousEnd = period.endMin as number
    return true
  })
}

function validCourse(value: unknown, terms: Map<string, TimetableTerm>): value is TimetableCourse {
  if (!isRecord(value) || !nonBlank(value.id) || !nonBlank(value.title) || !nonBlank(value.termId) ||
      typeof value.color !== 'string' || !/^#[\da-f]{6}$/i.test(value.color) || typeof value.location !== 'string' ||
      typeof value.remark !== 'string' || !isIntegerIn(value.weekday, 1, 7) || !Array.isArray(value.weeks) ||
      !value.weeks.length || !isRecord(value.timing)) return false
  const term = terms.get(value.termId)
  if (!term || !value.weeks.every((week, index, weeks) =>
    isIntegerIn(week, 1, term.weekCount) && (index === 0 || week > weeks[index - 1]))) return false

  const timing = value.timing
  if (timing.kind === 'clock') return isTimeRange(timing.startMin, timing.endMin)
  return timing.kind === 'periods' && isIntegerIn(timing.firstPeriod, 1, term.periods.length) &&
    isIntegerIn(timing.lastPeriod, timing.firstPeriod, term.periods.length)
}

function validOverride(value: unknown, courseIds: Set<string>): value is CourseOverride {
  if (!isRecord(value) || typeof value.courseId !== 'string' || !courseIds.has(value.courseId) ||
      !isCalendarDate(value.originalDate)) return false
  return value.kind === 'cancel' || (value.kind === 'move' && isCalendarDate(value.date) &&
    isTimeRange(value.startMin, value.endMin) && typeof value.location === 'string')
}

export function validTimetable(value: unknown): value is Timetable {
  if (!isRecord(value) || !nonBlank(value.activeTermId) || !Array.isArray(value.terms) ||
      !Array.isArray(value.courses) || !Array.isArray(value.overrides) || !value.terms.every(validTerm)) return false
  const terms = new Map(value.terms.map((term) => [term.id, term]))
  if (terms.size !== value.terms.length || !terms.has(value.activeTermId) ||
      !value.courses.every((course) => validCourse(course, terms))) return false
  const courseIds = new Set<string>(value.courses.map((course) => course.id))
  if (courseIds.size !== value.courses.length || !value.overrides.every((item) => validOverride(item, courseIds))) return false
  return new Set(value.overrides.map((item) => `${item.courseId}:${item.originalDate}`)).size === value.overrides.length
}

export function courseOccurrences(timetable: Timetable | undefined, from: string, to: string): CourseOccurrence[] {
  const term = timetable?.terms.find((item) => item.id === timetable.activeTermId)
  if (!timetable || !term || !isCalendarDate(from) || !isCalendarDate(to) || from > to) return []

  const anchor = dateTimestamp(term.firstMonday)
  const overrides = new Map(timetable.overrides.map((item) => [`${item.courseId}:${item.originalDate}`, item]))
  const result: CourseOccurrence[] = []
  for (const course of timetable.courses) {
    if (course.termId !== term.id) continue
    const timing = courseMinutes(term, course.timing)
    if (!timing) continue

    for (const week of course.weeks) {
      const originalDate = new Date(anchor + ((week - 1) * 7 + course.weekday - 1) * DAY_MS).toISOString().slice(0, 10)
      const id = `${course.id}:${originalDate}`
      const override = overrides.get(id)
      if (override?.kind === 'cancel') continue
      const date = override?.date ?? originalDate
      if (date < from || date > to) continue
      result.push({
        id, courseId: course.id, originalDate, date, title: course.title, color: course.color, remark: course.remark,
        startMin: override?.startMin ?? timing.startMin, endMin: override?.endMin ?? timing.endMin,
        location: override?.location ?? course.location
      })
    }
  }
  return result.sort((a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin || a.id.localeCompare(b.id))
}

export function overlappingCourses(timetable: Timetable | undefined, date: string, startMin: number, endMin: number): CourseOccurrence[] {
  return courseOccurrences(timetable, date, date).filter((course) => startMin < course.endMin && course.startMin < endMin)
}
