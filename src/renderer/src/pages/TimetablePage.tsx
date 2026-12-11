import { useState, type CSSProperties, type FormEvent } from 'react'
import { AnimatePresence } from 'motion/react'
import { addDays, dateKey, mondayOf, parseDateKey } from '../../../shared/dateKey'
import { courseMinutes, courseOccurrences, courseWeeks, teachingWeekAt, type CourseOccurrence, type CourseOverride, type CourseRepeat, type Timetable, type TimetableCourse, type TimetableTerm } from '../../../shared/timetable'
import { WEEK_COLORS } from '../../../shared/types'
import GlassModal from '../components/glass/GlassModal'
import { minutesToLabel } from '../lib/weekRules'
import { useAppStore } from '../state/appStore'

const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
const defaultPeriodTimes = `08:00–08:45
08:50–09:35
10:05–10:50
10:55–11:40
13:30–14:15
14:20–15:05
15:35–16:20
16:25–17:10
18:00–18:45
18:55–19:40
19:50–20:35`
type ImportRow = { weekday: number; firstPeriod: number; lastPeriod: number; title: string }
type Editor = { kind: 'term'; term?: TimetableTerm } | { kind: 'course'; course?: TimetableCourse } |
  { kind: 'occurrence'; occurrence: CourseOccurrence } | { kind: 'import'; rows: ImportRow[]; partial: boolean; termId: string; detectedWeek?: number; week: number | null }

function clockMinutes(value: string): number {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(value.trim())
  return match ? Number(match[1]) * 60 + Number(match[2]) : NaN
}

function periodRows(raw: string): TimetableTerm['periods'] {
  return raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line, index) => {
    const [start = '', end = '', ...extra] = line.split(/[-–—~～]/)
    return { number: index + 1, startMin: clockMinutes(start), endMin: extra.length ? NaN : clockMinutes(end) }
  })
}

export default function TimetablePage({ selectedDate, onOpenWeek }: {
  selectedDate: string; onOpenWeek: (date: string) => void
}): JSX.Element {
  const timetable = useAppStore((s) => s.data.timetable)
  const saveTimetable = useAppStore((s) => s.setTimetable)
  const [date, setDate] = useState(selectedDate)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<number | null>(null)
  const [importedIds, setImportedIds] = useState<string[]>([])
  const [importNotice, setImportNotice] = useState('')
  const term = timetable?.terms.find((item) => item.id === timetable.activeTermId)
  const importPeriods = term?.periods.length ? term.periods : periodRows(defaultPeriodTimes)
  const monday = mondayOf(parseDateKey(date))
  const days = weekdays.map((weekday, index) => ({ weekday, date: dateKey(addDays(monday, index)) }))
  const week = term ? teachingWeekAt(term, date) : null
  const occurrences = courseOccurrences(timetable, days[0].date, days[6].date)
  const canceled = timetable?.overrides.flatMap((override) => {
    if (override.kind !== 'cancel' || override.originalDate < days[0].date || override.originalDate > days[6].date) return []
    const course = timetable.courses.find((item) => item.id === override.courseId && item.termId === term?.id)
    return course ? [{ course, override }] : []
  }) ?? []

  const open = (next: Editor): void => { setError(''); setEditor(next) }
  const close = (): void => { setError(''); setEditor(null) }
  const commit = (next: Timetable): boolean => {
    if (!saveTimetable(next)) {
      setError('请检查第一教学周是否从周一开始、节次起止及重复周次。已有课程使用的节次需保留。')
      return false
    }
    close()
    return true
  }

  const save = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (!editor) return
    const fields = new FormData(event.currentTarget)
    const field = (name: string): string => String(fields.get(name) ?? '').trim()
    if (editor.kind === 'term') {
      const settings: TimetableTerm = {
        id: editor.term?.id ?? crypto.randomUUID(), name: field('name'),
        firstMonday: field('firstMonday'), weekCount: Number(field('weekCount')),
        timeZone: field('timeZone'), periods: periodRows(field('periods') || defaultPeriodTimes)
      }
      const terms = (timetable?.terms ?? []).filter((item) => item.id !== settings.id)
      if (commit({ activeTermId: settings.id, terms: [...terms, settings], courses: timetable?.courses ?? [], overrides: timetable?.overrides ?? [] }) &&
          teachingWeekAt(settings, date) === null) setDate(settings.firstMonday)
      return
    }
    if (!timetable || !term) return
    if (editor.kind === 'course') {
      const weekText = field('weeks')
      const weeks = courseWeeks(term.weekCount, field('repeat') as CourseRepeat, weekText.split(/[,，\s]+/).map(Number))
      if (!weeks.length || (field('repeat') === 'custom' && weekText.split(/[,，\s]+/).some((item) =>
        !/^\d+$/.test(item) || Number(item) < 1 || Number(item) > term.weekCount))) {
        setError('请选择学期范围内的教学周，多个周次用逗号分隔。')
        return
      }
      const timing = field('timing') === 'periods'
        ? { kind: 'periods' as const, firstPeriod: Number(field('firstPeriod')), lastPeriod: Number(field('lastPeriod')) }
        : { kind: 'clock' as const, startMin: clockMinutes(field('start')), endMin: clockMinutes(field('end')) }
      const course: TimetableCourse = {
        id: editor.course?.id ?? crypto.randomUUID(), termId: term.id, title: field('title'), location: field('location'),
        remark: field('remark'), color: field('color'), weekday: Number(field('weekday')), weeks, timing
      }
      commit({ ...timetable, courses: [...timetable.courses.filter((item) => item.id !== course.id), course] })
      return
    }
    if (editor.kind === 'occurrence') {
      const { courseId, originalDate } = editor.occurrence
      const override: CourseOverride = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'cancel'
        ? { courseId, originalDate, kind: 'cancel' }
        : { courseId, originalDate, kind: 'move', date: field('date'), startMin: clockMinutes(field('start')), endMin: clockMinutes(field('end')), location: field('location') }
      const overrides = timetable.overrides.filter((item) => item.courseId !== courseId || item.originalDate !== originalDate)
      if (commit({ ...timetable, overrides: [...overrides, override] }) && override.kind === 'move') setDate(override.date)
      return
    }
    if (term.id !== editor.termId) {
      setError('学期设置已变化，请重新选择截图。')
      return
    }
    const importWeek = Number(field('importWeek'))
    if (!Number.isInteger(importWeek) || importWeek < 1 || importWeek > term.weekCount) {
      setError('请确认导入的教学周在当前学期范围内。')
      return
    }
    const importTerm = term.periods.length ? term : { ...term, periods: importPeriods }
    const courses = [...timetable.courses]
    const added: string[] = []
    for (const index of editor.rows.keys()) {
      const title = field(`title-${index}`)
      if (!title) continue
      const weekday = Number(field(`weekday-${index}`))
      const timing = { kind: 'periods' as const, firstPeriod: Number(field(`first-${index}`)), lastPeriod: Number(field(`last-${index}`)) }
      const minutes = courseMinutes(importTerm, timing)
      if (!minutes) { setError('请先在学期设置补齐截图对应的节次。'); return }
      const duplicate = courses.some((item) => {
        if (item.termId !== term.id || item.weekday !== weekday || !item.weeks.includes(importWeek) ||
            item.title.normalize('NFKC').replace(/\s/g, '').toLowerCase() !== title.normalize('NFKC').replace(/\s/g, '').toLowerCase()) return false
        const existing = courseMinutes(importTerm, item.timing)
        return existing && existing.startMin === minutes.startMin && existing.endMin === minutes.endMin
      })
      if (!duplicate) {
        const id = crypto.randomUUID()
        added.push(id)
        courses.push({ id, termId: term.id, title, weekday, timing, weeks: [importWeek],
          color: WEEK_COLORS[(timing.firstPeriod - 1) % WEEK_COLORS.length], location: '', remark: '' })
      }
    }
    const terms = added.length && importTerm !== term
      ? timetable.terms.map((item) => item.id === term.id ? importTerm : item) : timetable.terms
    if (commit({ ...timetable, terms, courses })) {
      setImportedIds(added)
      setImportNotice(added.length ? `已导入 ${added.length} 条课程规则。` : '本次没有新增课程。')
      if (importWeek !== week) setDate(dateKey(addDays(parseDateKey(term.firstMonday), (importWeek - 1) * 7)))
    }
  }

  const undoImport = (): void => {
    if (!timetable) return
    const ids = new Set(importedIds)
    if (commit({ ...timetable, courses: timetable.courses.filter((course) => !ids.has(course.id)),
      overrides: timetable.overrides.filter((override) => !ids.has(override.courseId)) })) {
      setImportedIds([])
      setImportNotice('已撤销本次导入。')
    }
  }

  const importImage = async (file: File): Promise<void> => {
    if (!term) return
    setProgress(0)
    setError('')
    try {
      const { recognizeTimetableImage } = await import('../lib/timetableImport')
      const result = await recognizeTimetableImage(file, setProgress)
      if (!result.courses.length) { setError('没有读到课程名。请确认截图清晰，或手动添加。'); return }
      const detectedWeek = result.teachingWeek
      open({ kind: 'import', rows: result.courses, partial: result.partial, termId: term.id, detectedWeek,
        week: detectedWeek === undefined ? week : detectedWeek <= term.weekCount ? detectedWeek : null })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '课表图片识别失败')
    } finally { setProgress(null) }
  }

  const occurrenceButton = (course: CourseOccurrence): JSX.Element => (
    <button className="planner-course" key={course.id} type="button" style={{ '--planner-item-color': course.color } as CSSProperties}
      onClick={() => open({ kind: 'occurrence', occurrence: course })}>
      <strong>{course.title}</strong>
      <span>{minutesToLabel(course.startMin)}–{minutesToLabel(course.endMin)}{course.location ? ` · ${course.location}` : ''}</span>
    </button>
  )

  return (
    <section className="planner-page weekly-page" aria-label="课表">
      <header className="planner-heading planner-card">{term && <div className="planner-term-info">
        <strong>{term.name}</strong><p>{week ? `第 ${week} 教学周` : '学期范围外'} · {term.timeZone}</p>
      </div>}
        <div className="planner-actions">
          <button className="modal-btn" type="button" onClick={() => open({ kind: 'term' })}>新建学期</button>
          {term && <><button className="modal-btn" type="button" onClick={() => open({ kind: 'term', term })}>学期设置</button>
            <button className="modal-btn primary" type="button" onClick={() => open({ kind: 'course' })}>添加课程</button></>}
        </div>
      </header>
      {term && <div className="planner-controls planner-card">
        {timetable && timetable.terms.length > 1 && <label>学期 <select aria-label="查看学期" value={term.id} onChange={(event) => {
          const selected = timetable.terms.find((item) => item.id === event.target.value)
          if (selected && commit({ ...timetable, activeTermId: selected.id })) setDate(selected.firstMonday)
        }}>{timetable.terms.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
        <button className="modal-btn" type="button" onClick={() => setDate(dateKey(addDays(parseDateKey(date), -7)))}>上一周</button>
        <input aria-label="课表日期" type="date" value={date} onChange={(event) => event.target.value && setDate(event.target.value)} />
        <button className="modal-btn" type="button" onClick={() => setDate(dateKey(addDays(parseDateKey(date), 7)))}>下一周</button>
        <button className="modal-btn" type="button" onClick={() => onOpenWeek(date)}>查看周计划</button>
        <label className={`modal-btn planner-file${progress !== null ? ' disabled' : ''}`}>
          {progress === null ? '导入课表图片' : `识别中 ${Math.round(progress * 100)}%`}
          <input type="file" accept="image/png,image/jpeg,image/webp" disabled={progress !== null} onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void importImage(file)
          }} />
        </label>
      </div>}
      {!term && <p className="planner-muted planner-card">新建学期后即可添加课程或导入课表截图。</p>}
      {error && !editor && <p role="alert" className="planner-error">{error}</p>}
      {importNotice && <div className="planner-actions"><p role="status" className="planner-muted">{importNotice}</p>
        {importedIds.length > 0 && <button className="modal-btn" type="button" onClick={undoImport}>撤销本次导入</button>}</div>}
      {term && <div className="planner-course-grid planner-card">
        {days.map((day) => <section className={`planner-course-day${day.date === date ? ' selected' : ''}`} key={day.date}>
          <button className="planner-day-heading" type="button" onClick={() => setDate(day.date)} aria-pressed={day.date === date}>{day.weekday}<span>{day.date.slice(5)}</span></button>
          <div className="planner-course-list">{occurrences.filter((course) => course.date === day.date).map(occurrenceButton)}</div>
        </section>)}
        <div className="planner-mobile-courses">{occurrences.some((course) => course.date === date)
          ? occurrences.filter((course) => course.date === date).map(occurrenceButton) : <p className="planner-muted">当天无课程</p>}</div>
      </div>}
      {timetable && canceled.length > 0 && <section className="planner-commitment-list planner-card" aria-label="本周停课">
        <h2>本周停课</h2>
        {canceled.map(({ course, override }) => <div className="planner-actions" key={`${course.id}:${override.originalDate}`}>
          <span>{override.originalDate} · {course.title}</span>
          <button className="modal-btn" type="button" onClick={() => {
            commit({ ...timetable, overrides: timetable.overrides.filter((item) => item !== override) })
          }}>恢复上课</button>
        </div>)}
      </section>}
      <AnimatePresence>
        {editor && <GlassModal key="timetable-editor" className="planner-modal" contentWidth="min(620px, calc(100vw - 72px))" onMaskClick={close}>
          <form className="planner-form" key={editor.kind} onSubmit={save}>
            {editor.kind === 'term' && <>
              <h3>{editor.term ? '学期设置' : '新建学期'}</h3>
              <label>学期名称<input name="name" required maxLength={80} defaultValue={editor.term?.name} placeholder="2026–2027 学年第 1 学期" /></label>
              <div className="planner-fields"><label>第一教学周周一<input name="firstMonday" type="date" required defaultValue={editor.term?.firstMonday ?? dateKey(monday)} /></label>
                <label>总周数<input name="weekCount" type="number" min="1" max="60" required defaultValue={editor.term?.weekCount ?? 20} /></label></div>
              <label>校园时区<input name="timeZone" required defaultValue={editor.term?.timeZone ?? 'Asia/Shanghai'} /></label>
              <label>节次（每行一节，起止时间）<textarea name="periods" rows={4} defaultValue={editor.term?.periods.length
                ? editor.term.periods.map(({ startMin, endMin }) => `${minutesToLabel(startMin).padStart(5, '0')}–${minutesToLabel(endMin).padStart(5, '0')}`).join('\n')
                : defaultPeriodTimes} /></label>
            </>}
            {editor.kind === 'course' && <CourseFields course={editor.course} term={term!} selectedDate={date} />}
            {editor.kind === 'occurrence' && <>
              <h3>{editor.occurrence.title}</h3>
              <p>{editor.occurrence.remark}</p>
              <label>本次上课日期<input name="date" type="date" required defaultValue={editor.occurrence.date} /></label>
              <TimeFields start={editor.occurrence.startMin} end={editor.occurrence.endMin} />
              <label>地点<input name="location" defaultValue={editor.occurrence.location} /></label>
              <div className="planner-actions"><button className="modal-btn" type="button" onClick={() => {
                const course = timetable?.courses.find((item) => item.id === editor.occurrence.courseId)
                if (course) open({ kind: 'course', course })
              }}>编辑重复规则</button><button type="submit" value="cancel" className="modal-btn danger" formNoValidate>本次停课</button></div>
            </>}
            {editor.kind === 'import' && <>
              <h3>校对课表</h3>
              <label>导入教学周<input type="number" name="importWeek" required min="1" max={term?.weekCount} defaultValue={editor.week ?? ''} /></label>
              <p className="planner-muted">{editor.detectedWeek !== undefined ? `截图识别为第 ${editor.detectedWeek} 周。` : '未从截图读到教学周。'}请核对周次和课程，清空课程名可跳过该条。{editor.partial ? '截图有裁切或部分文字未识别。' : ''}</p>
              {editor.rows.map((row, index) => <fieldset className="planner-fields" key={index}>
                <legend>课程 {index + 1}</legend>
                <label>课程名<input name={`title-${index}`} defaultValue={row.title} /></label>
                <label>星期<select name={`weekday-${index}`} defaultValue={row.weekday}>{weekdays.map((day, i) => <option key={day} value={i + 1}>{day}</option>)}</select></label>
                <label>开始节次<input name={`first-${index}`} type="number" min="1" max={importPeriods.length} defaultValue={row.firstPeriod} required /></label>
                <label>结束节次<input name={`last-${index}`} type="number" min="1" max={importPeriods.length} defaultValue={row.lastPeriod} required /></label>
              </fieldset>)}
            </>}
            {error && <p className="planner-error" role="alert">{error}</p>}
            <div className="modal-actions"><button className="modal-btn" type="button" onClick={close}>取消</button>
              <button className="modal-btn primary" type="submit">{editor.kind === 'import' ? '确认导入' : editor.kind === 'occurrence' ? '保存本次调整' : '保存'}</button></div>
          </form>
        </GlassModal>}
      </AnimatePresence>
    </section>
  )
}

function TimeFields({ start, end }: { start: number; end: number }): JSX.Element {
  return <div className="planner-fields"><label>开始时间<input name="start" required defaultValue={minutesToLabel(start)} placeholder="08:00" /></label>
    <label>结束时间<input name="end" required defaultValue={minutesToLabel(end)} placeholder="09:35" /></label></div>
}

function CourseFields({ course, term, selectedDate }: { course?: TimetableCourse; term: TimetableTerm; selectedDate: string }): JSX.Element {
  const [repeat, setRepeat] = useState<CourseRepeat>(course ? 'custom' : 'every')
  const [timing, setTiming] = useState(course?.timing.kind ?? (term.periods.length ? 'periods' : 'clock'))
  const minutes = course ? courseMinutes(term, course.timing) : null
  return <>
    <h3>{course ? '编辑课程规则' : '添加课程'}</h3>
    <div className="planner-fields"><label>课程名<input name="title" required defaultValue={course?.title} /></label>
      <label>地点<input name="location" defaultValue={course?.location} /></label></div>
    <div className="planner-fields"><label>星期<select name="weekday" defaultValue={course?.weekday ?? (parseDateKey(selectedDate).getDay() || 7)}>{weekdays.map((day, i) => <option key={day} value={i + 1}>{day}</option>)}</select></label>
      <label>重复<select name="repeat" value={repeat} onChange={(event) => setRepeat(event.target.value as CourseRepeat)}><option value="every">每周</option><option value="odd">单周</option><option value="even">双周</option><option value="custom">单次或自选周次</option></select></label>
      <label>颜色<input name="color" type="color" defaultValue={course?.color ?? WEEK_COLORS[0]} /></label></div>
    {repeat === 'custom' && <label>教学周次（逗号分隔）<input name="weeks" required defaultValue={course?.weeks.join(', ') ?? String(teachingWeekAt(term, selectedDate) ?? 1)} /></label>}
    <label>上课时间<select name="timing" value={timing} onChange={(event) => setTiming(event.target.value as 'clock' | 'periods')}><option value="clock">自定义起止时间</option><option value="periods" disabled={!term.periods.length}>按节次</option></select></label>
    {timing === 'clock' ? <TimeFields start={minutes?.startMin ?? 480} end={minutes?.endMin ?? 575} /> : <div className="planner-fields">
      <label>开始节次<input name="firstPeriod" type="number" min="1" max={term.periods.length} required defaultValue={course?.timing.kind === 'periods' ? course.timing.firstPeriod : 1} /></label>
      <label>结束节次<input name="lastPeriod" type="number" min="1" max={term.periods.length} required defaultValue={course?.timing.kind === 'periods' ? course.timing.lastPeriod : Math.min(2, term.periods.length)} /></label></div>}
    <label>备注<textarea name="remark" rows={2} defaultValue={course?.remark} /></label>
  </>
}
