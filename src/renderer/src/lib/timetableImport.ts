type Pixels = Pick<ImageData, 'data' | 'height' | 'width'>

interface Rectangle {
  left: number
  top: number
  right: number
  bottom: number
}

export interface TimetableCourse {
  weekday: number
  firstPeriod: number
  lastPeriod: number
  title: string
}

type CoursePlacement = Omit<TimetableCourse, 'title'>
type TimetableBlock = Rectangle & CoursePlacement

interface TimetableRecognition {
  courses: TimetableCourse[]
  partial: boolean
  teachingWeek?: number
}

interface TimetableGrid {
  left: number
  top: number
  headingBottom: number
  columnWidth: number
  rowHeight: number
  days: number
  periods: number
  partial: boolean
}

interface Band {
  start: number
  end: number
}

type ColorTest = (red: number, green: number, blue: number) => boolean

const DAYS_PER_WEEK = 7
const MAX_IMAGE_EDGE = 3600
const isGridLine: ColorTest = (r, g, b) => r >= 224 && r <= 249 && Math.max(r, g, b) - Math.min(r, g, b) <= 11
const isHeaderBlue: ColorTest = (r, g, b) => r <= 36 && g >= 80 && g <= 146 && b >= 155 && b - g >= 42
const isCourseBlue: ColorTest = (r, g, b) => r >= 48 && r <= 170 && g >= 125 && g <= 219 && b >= 208 && g - r >= 30 && b - g >= 20
const isDarkInk: ColorTest = (r, g, b) => Math.min(r, g, b) <= 165
const isDarkNeutralInk: ColorTest = (r, g, b) => Math.max(r, g, b) <= 165
const isLightInk: ColorTest = (r, g, b) => Math.min(r, g, b) >= 175 && Math.max(r, g, b) - Math.min(r, g, b) <= 72
const isSeparator: ColorTest = (r, g, b) => Math.min(r, g, b) >= 214 && Math.max(r, g, b) - Math.min(r, g, b) <= 55

function horizontalShare(pixels: Pixels, y: number, left: number, right: number, test: ColorTest, step = 1): number {
  const data = pixels.data
  let count = 0
  for (let x = left; x < right; x += step) {
    const i = (y * pixels.width + x) * 4
    if (test(data[i], data[i + 1], data[i + 2])) count++
  }
  return count / Math.ceil((right - left) / step)
}

function bandsBetween(start: number, end: number, matches: (line: number) => boolean, gap = 0): Band[] {
  const bands: Band[] = []
  for (let line = start; line < end; line++) {
    if (!matches(line)) continue
    const previous = bands.at(-1)
    if (previous && line - previous.end <= gap) previous.end = line + 1
    else bands.push({ start: line, end: line + 1 })
  }
  return bands
}

function findColumns(pixels: Pixels): { left: number; width: number; days: number } | null {
  const { data, width, height } = pixels
  const top = Math.floor(height * 0.34)
  const lines = bandsBetween(0, width, x => {
    let count = 0
    for (let y = top; y < height; y += 3) {
      const i = (y * width + x) * 4
      if (isGridLine(data[i], data[i + 1], data[i + 2])) count++
    }
    return count / Math.ceil((height - top) / 3) >= 0.48
  }).map(({ start, end }) => (start + end - 1) / 2)

  if (lines.length < 4 || lines.length > DAYS_PER_WEEK + 1) return null
  const left = lines[0]
  const columnWidth = (lines[lines.length - 1] - left) / (lines.length - 1)
  const tolerance = Math.max(2, columnWidth * 0.07)
  if (columnWidth < 24 || Math.abs(left - columnWidth) > tolerance) return null
  if (lines.some((line, i) => Math.abs(line - (left + i * columnWidth)) > tolerance)) return null
  const days = Math.min(DAYS_PER_WEEK, Math.floor((width - left + 1) / columnWidth))
  return { left, width: columnWidth, days }
}

function periodLabelBands(pixels: Pixels, width: number, top: number, height: number): Band[] {
  const left = Math.floor(width * 0.12)
  const right = Math.ceil(width * 0.88)
  return bandsBetween(
    Math.ceil(top + height * 0.1),
    Math.min(pixels.height, Math.floor(top + height * 0.88)),
    y => horizontalShare(pixels, y, left, right, isDarkInk) >= 0.018,
    Math.floor(height * 0.025)
  ).filter(band => band.end - band.start >= height * 0.063)
}

function hasPeriodLabel(pixels: Pixels, width: number, top: number, height: number): boolean {
  const [number, time, ...rest] = periodLabelBands(pixels, width, top, height)
  return Boolean(number && time && rest.length === 0 &&
    number.start >= top + height * 0.15 && number.end <= top + height * 0.5 &&
    time.start >= top + height * 0.5 && time.end <= top + height * 0.86)
}

function hasWeekdayHeading(pixels: Pixels, left: number, columnWidth: number, headingBottom: number): boolean {
  // The second glyph in 周一 is a single short horizontal band.
  const dayName = bandsBetween(
    Math.max(0, Math.floor(headingBottom - columnWidth * 0.92)),
    Math.floor(headingBottom - columnWidth * 0.44),
    y => horizontalShare(pixels, y, Math.round(left + columnWidth * 0.52), Math.round(left + columnWidth * 0.82), isDarkInk) >= 0.3
  )
  if (dayName.length !== 1 || dayName[0].end - dayName[0].start > columnWidth * 0.085) return false

  const stride = Math.max(1, Math.floor(columnWidth * 0.12))
  for (let y = stride; y < headingBottom - columnWidth; y += stride) {
    if (horizontalShare(pixels, y, 0, pixels.width, isHeaderBlue, 3) >= 0.72 &&
      horizontalShare(pixels, y + stride, 0, pixels.width, isHeaderBlue, 3) >= 0.72) return true
  }
  return false
}

function hasMorningStrip(pixels: Pixels, left: number, headingBottom: number, firstPeriodTop: number, pitch: number): boolean {
  const height = firstPeriodTop - headingBottom
  // The template may collapse the morning strip to a short, empty spacer.
  if (height <= pitch * 0.55) return true
  const [morning, ...otherLabels] = periodLabelBands(pixels, left, headingBottom, height)
  return Boolean(morning && !otherLabels.length &&
    morning.start >= headingBottom + height * 0.33 && morning.end <= headingBottom + height * 0.76)
}

function findGrid(pixels: Pixels): TimetableGrid | null {
  const columns = findColumns(pixels)
  if (!columns) return null

  const rules = bandsBetween(0, pixels.height, y => horizontalShare(pixels, y, 0, pixels.width, isGridLine, 3) >= 0.5)
    .map(({ start, end }) => (start + end - 1) / 2)
  const tolerance = Math.max(2, columns.width * 0.12)
  for (const headingBottom of rules) {
    if (!hasWeekdayHeading(pixels, columns.left, columns.width, headingBottom)) continue
    const top = rules.find(line => line > headingBottom &&
      line - headingBottom <= columns.width + tolerance &&
      hasMorningStrip(pixels, columns.left, headingBottom, line, columns.width) &&
      hasPeriodLabel(pixels, columns.left, line, columns.width))
    if (top === undefined) continue
    const lastRule = rules.filter(line => {
      const rows = Math.round((line - top) / columns.width)
      return rows >= 3 && Math.abs(line - top - rows * columns.width) <= tolerance
    }).at(-1)
    if (lastRule === undefined) continue
    const rowHeight = (lastRule - top) / Math.round((lastRule - top) / columns.width)

    let periods = 0
    while (top + (periods + 1) * rowHeight <= pixels.height + 1 &&
      hasPeriodLabel(pixels, columns.left, top + periods * rowHeight, rowHeight)) periods++
    if (periods < 3) continue

    const rowsLeft = pixels.height - (top + periods * rowHeight)
    return {
      left: columns.left,
      top,
      headingBottom,
      columnWidth: columns.width,
      rowHeight,
      days: columns.days,
      periods,
      partial: columns.days < DAYS_PER_WEEK || (rowsLeft > 1 && rowsLeft < rowHeight) ||
        hasPeriodLabel(pixels, columns.left, top + periods * rowHeight, rowHeight)
    }
  }
  return null
}

/** Finds complete course cards on the light-blue “我的课表” template. */
export function detectTimetableBlocks(pixels: Pixels): { blocks: TimetableBlock[]; partial: boolean } | null {
  const grid = findGrid(pixels)
  return grid ? findCourseBlocks(pixels, grid) : null
}

function findCourseBlocks(pixels: Pixels, grid: TimetableGrid): { blocks: TimetableBlock[]; partial: boolean } {
  const blocks: TimetableBlock[] = []
  let partial = grid.partial
  const rowY = (period: number) => Math.round(grid.top + (period - 1) * grid.rowHeight)
  const ruleRadius = Math.max(1, Math.round(grid.rowHeight * 0.04))

  for (let day = 1; day <= grid.days; day++) {
    const left = Math.round(grid.left + (day - 1) * grid.columnWidth)
    const right = Math.min(pixels.width, Math.round(grid.left + day * grid.columnWidth))
    const margin = Math.round(grid.columnWidth * 0.12)
    const share = (y: number, test: ColorTest) => horizontalShare(pixels, y, left + margin, right - margin, test, 2)
    const hasRuleAt = (boundary: number) => {
      const top = Math.max(0, boundary - ruleRadius)
      const end = Math.min(pixels.height, boundary + ruleRadius + 1)
      for (let y = top; y < end; y++) {
        if (share(y, isSeparator) >= 0.92) return true
      }
      return false
    }

    let first = 0
    for (let period = 1; period <= grid.periods; period++) {
      // Average across the cell so white lettering cannot hide its blue background.
      let blueShare = 0
      let rows = 0
      for (let y = rowY(period) + ruleRadius; y < rowY(period + 1) - ruleRadius; y += 2) {
        blueShare += share(y, isCourseBlue)
        rows++
      }
      const filled = blueShare / rows >= 0.5
      if (!filled) {
        if (first) partial = true
        first = 0
        continue
      }
      if (first === 0) first = period
      const bottom = rowY(period + 1)
      if (!hasRuleAt(bottom)) continue

      const top = rowY(first)
      if (hasRuleAt(top)) {
        blocks.push({ weekday: day, firstPeriod: first, lastPeriod: period, left, top, right, bottom })
      } else {
        partial = true
      }
      first = 0
    }
    if (first) partial = true
  }
  return { blocks, partial }
}

/** School years and dates in the heading must not be imported as a teaching week. */
export function parseTimetableTeachingWeek(text: string): number | undefined {
  const matches = [...text.normalize('NFKC').matchAll(/第[\t ]*([0-9]{1,2})[\t ]*周/gu)]
  const weeks = new Set(matches.map(match => Number(match[1])))
  const [week] = weeks
  return weeks.size === 1 && week >= 1 && week <= 60 ? week : undefined
}

function findTeachingWeekBounds(pixels: Pixels, grid: TimetableGrid): Rectangle | null {
  // The teaching week is the first line of the centered selector above the weekdays.
  const { columnWidth, headingBottom } = grid
  const left = Math.floor(grid.left + columnWidth * 0.92)
  const right = Math.min(pixels.width, Math.ceil(grid.left + columnWidth * 2.18))
  const lines = bandsBetween(
    Math.max(0, Math.floor(headingBottom - columnWidth * 2.25)),
    Math.floor(headingBottom - columnWidth * 1.25),
    y => horizontalShare(pixels, y, left, right, isDarkNeutralInk) >= 0.035,
    Math.floor(columnWidth * 0.035)
  )
  const firstLine = lines.find(band => band.end - band.start >= columnWidth * 0.12)
  if (!firstLine) return null
  const margin = Math.max(2, Math.round(columnWidth * 0.035))
  return { left, right, top: Math.max(0, firstLine.start - margin), bottom: firstLine.end + margin }
}

/** The template inserts a larger vertical gap between the title and location. */
export function findTimetableTitleBounds(pixels: Pixels, block: Rectangle): Rectangle | null {
  const width = block.right - block.left
  const margin = Math.max(2, Math.round(width * 0.055))
  const left = block.left + margin
  const right = block.right - margin
  const bands = bandsBetween(
    block.top + margin,
    Math.min(pixels.height, block.bottom - margin),
    y => horizontalShare(pixels, y, left, right, isLightInk) >= 0.025,
    Math.floor(width * 0.035)
  ).filter(band => band.end - band.start >= width * 0.068)
  if (!bands.length) return null

  const separation = bands.findIndex((band, i) => i > 0 && band.start - bands[i - 1].end >= width * 0.21)
  const last = bands[separation < 0 ? bands.length - 1 : separation - 1]
  // The first and last rows of a glyph can fall below the ink threshold.
  const glyphMargin = Math.max(1, Math.round(width * 0.025))
  return {
    left,
    top: Math.max(block.top + margin, bands[0].start - glyphMargin),
    right,
    bottom: Math.min(pixels.height, block.bottom - margin, last.end + glyphMargin)
  }
}

const METADATA = /[@＠]|(?:任课教师|授课教师|上课地点|教师|老师|地点|教室|周次|节次|时间|teacher|location|room)\s*[:：]/iu
const HEADING = /^(?:(?:我的)?课[程]?表|早晨|[上下]一周|(?:星期|周)[一二三四五六日天])(?:\s+\d{1,2}[/-]\d{1,2})?$/u
const TIME_OR_WEEK = /^(?:\d{1,2}[:：]\d{2}(?:\s*[-–—~至]\s*\d{1,2}[:：]\d{2})?|\d{1,2}[/-]\d{1,2}|第\s*\d+(?:\s*[-–—~至]\s*\d+)?\s*[周节]|\d{4}\s*[-–—]\s*\d{4}\s*(?:第\d学期)?)$/u

export function cleanTimetableTitle(text: string): string {
  const title: string[] = []
  for (const rawLine of text.split(/\r?\n/u)) {
    const line = rawLine.trim().replace(/[\t\u00a0 ]+/gu, ' ')
    if (!line) continue
    if (HEADING.test(line) || TIME_OR_WEEK.test(line)) {
      if (title.length) break
      continue
    }

    const metadata = line.search(METADATA)
    const value = (metadata < 0 ? line : line.slice(0, metadata)).trim()
    if (value && (title.length > 0 || /\p{L}/u.test(value))) title.push(value)
    if (metadata >= 0) break
  }

  return title.join(' ')
    .replace(/\s*(\p{Script=Han})\s*/gu, '$1')
    .replace(/\b([A-Z])\s+(\d+)\b/gu, '$1$2')
}

async function readScreenshot(file: File): Promise<ImageData> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('当前环境无法读取截图')
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return context.getImageData(0, 0, canvas.width, canvas.height)
  } catch {
    throw new Error('无法读取这张截图，请选择清晰的课表图片')
  } finally {
    URL.revokeObjectURL(url)
  }
}

function makeOcrImage(pixels: Pixels, bounds: Rectangle, lightText: boolean): HTMLCanvasElement {
  const width = bounds.right - bounds.left
  const height = bounds.bottom - bounds.top
  const padding = Math.max(8, Math.round(width * 0.08))
  const canvas = document.createElement('canvas')
  canvas.width = width + padding * 2
  canvas.height = height + padding * 2
  const context = canvas.getContext('2d')!
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  const crop = context.createImageData(width, height)

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = ((bounds.top + y) * pixels.width + bounds.left + x) * 4
      const j = (y * width + x) * 4
      const lightness = Math.min(pixels.data[i], pixels.data[i + 1], pixels.data[i + 2])
      const ink = lightText ? (lightness - 129) * 2.7 : (220 - lightness) * 1.6
      const value = 255 - Math.max(0, Math.min(255, ink))
      crop.data[j] = crop.data[j + 1] = crop.data[j + 2] = value
      crop.data[j + 3] = 255
    }
  }
  context.putImageData(crop, padding, padding)
  return canvas
}

export async function recognizeTimetableImage(
  file: File,
  onProgress?: (fraction: number) => void
): Promise<TimetableRecognition> {
  onProgress?.(0)
  const pixels = await readScreenshot(file)
  const grid = findGrid(pixels)
  if (!grid) throw new Error('没有找到支持的课表版式，请保留截图顶部和左侧节次')
  const result = findCourseBlocks(pixels, grid)
  const weekBounds = findTeachingWeekBounds(pixels, grid)
  const jobs = result.blocks.length + Number(Boolean(weekBounds))
  if (jobs === 0) {
    onProgress?.(1)
    return { courses: [], partial: result.partial }
  }

  const { createTimetableOcr } = await import('./timetableOcr')
  onProgress?.(0.1)
  let finished = 0
  const reportRecognition = (progress: number) => onProgress?.(0.35 + 0.65 * (finished + progress) / jobs)
  const worker = await createTimetableOcr(
    progress => onProgress?.(0.1 + 0.25 * progress),
    reportRecognition
  )
  const courses: TimetableCourse[] = []
  let teachingWeek: number | undefined
  try {
    if (weekBounds) {
      const heading = await worker.recognize(makeOcrImage(pixels, weekBounds, false), 'line')
      teachingWeek = parseTimetableTeachingWeek(heading)
      finished++
      reportRecognition(0)
    }
    for (const block of result.blocks) {
      const bounds = findTimetableTitleBounds(pixels, block)
      const title = bounds ? cleanTimetableTitle(await worker.recognize(makeOcrImage(pixels, bounds, true))) : ''
      if (title) {
        const { weekday, firstPeriod, lastPeriod } = block
        courses.push({ weekday, firstPeriod, lastPeriod, title })
      }
      finished++
      reportRecognition(0)
    }
    return {
      courses,
      partial: result.partial || courses.length < result.blocks.length || courses.some(({ title }) => /(?:\.{3}|…)/u.test(title)),
      teachingWeek
    }
  } finally {
    await worker.terminate()
  }
}
