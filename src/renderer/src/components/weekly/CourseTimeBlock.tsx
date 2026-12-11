import type { CourseOccurrence } from '../../../../shared/timetable'
import { withAlpha } from '../../lib/color'
import { eventHeightPx, eventTopPx, minutesToLabel } from '../../lib/weekRules'

export default function CourseTimeBlock({ course, hourPx, padding = 0, onOpen }: {
  course: CourseOccurrence; hourPx: number; padding?: number; onOpen: () => void
}): JSX.Element | null {
  const start = Math.max(420, course.startMin)
  if (start >= course.endMin) return null
  const fullTitle = `${course.title} · ${minutesToLabel(course.startMin)}–${minutesToLabel(course.endMin)}${course.location ? ` · ${course.location}` : ''}`
  return <button type="button" className={`day-event read-only planner-time-block${padding ? '' : ' overview'}`}
    aria-label={fullTitle} title={fullTitle} data-course-id={course.id} onClick={onOpen}
    style={{ top: eventTopPx(start, hourPx) + padding, height: eventHeightPx(start, course.endMin, hourPx),
      backgroundColor: withAlpha(course.color, 0.27), borderColor: withAlpha(course.color, 0.55), boxShadow: `inset 3px 0 0 ${course.color}` }}>
    <span className="day-event-title">{course.title}</span>
    {padding > 0 && <span className="day-event-time">{minutesToLabel(course.startMin)}–{minutesToLabel(course.endMin)}</span>}
  </button>
}
