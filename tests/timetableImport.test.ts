import { describe, expect, it } from 'vitest'
import {
  cleanTimetableTitle,
  detectTimetableBlocks,
  findTimetableTitleBounds,
  parseTimetableTeachingWeek
} from '../src/renderer/src/lib/timetableImport'

type CoursePlacement = [day: number, firstPeriod: number, lastPeriod: number]

function timetablePixels(
  courses: CoursePlacement[],
  {
    shownDays = 7, shownPeriods = 11, shiftedDays = false, shiftedPeriods = false,
    narrowPeriodLabels = false, tintedSeparators = false, morningHeight = 40
  } = {}
) {
  const cell = 40
  const top = 176
  const firstPeriodTop = top + morningHeight
  const width = Math.floor((shownDays + 1) * cell)
  const height = firstPeriodTop + Math.floor(shownPeriods * cell) + Number(Number.isInteger(shownPeriods))
  const data = new Uint8ClampedArray(width * height * 4).fill(255)

  function paint(x: number, y: number, w: number, h: number, color: [number, number, number]) {
    for (let row = y; row < Math.min(y + h, height); row++) {
      for (let col = x; col < Math.min(x + w, width); col++) {
        data.set(color, (row * width + col) * 4)
      }
    }
  }

  const gray = [236, 236, 236] as const
  const ink: [number, number, number] = [68, 68, 68]
  paint(0, 1, width, 70, [0, 115, 187])
  for (let x = cell; x < width; x += cell) paint(x, top, 1, height - top, [...gray])
  paint(0, top, width, 1, [...gray])
  for (let y = firstPeriodTop; y < height; y += cell) paint(0, y, width, 1, [...gray])
  paint(cell + 11, top - 31, 7, 9, ink)
  paint(cell + 21, top - 27, 9, 1, ink)
  if (shiftedDays) paint(cell + 21, top - 23, 9, 1, ink)
  if (morningHeight === cell) paint(10, top + 20, 18, 8, ink)
  if (shiftedPeriods) paint(18, top + 10, 4, 6, ink)
  for (let y = firstPeriodTop; y < height; y += cell) {
    paint(18, y + 10, narrowPeriodLabels ? 1 : 4, 7, ink)
    paint(9, y + 24, 21, 6, ink)
  }

  const blue: [number, number, number] = [99, 181, 255]
  const white: [number, number, number] = [249, 249, 249]
  for (const [day, first, last] of courses) {
    const x = day * cell
    const y = firstPeriodTop + (first - 1) * cell
    const blockHeight = (last - first + 1) * cell
    paint(x + 1, y + 1, cell - 1, blockHeight - 1, blue)
    if (tintedSeparators) paint(x + 1, y, cell - 1, 1, [223, 240, 255])
    if (blockHeight >= 80) {
      paint(x + 8, y + 13, 24, 8, white)
      paint(x + 12, y + 26, 16, 8, white)
      paint(x + 8, y + 47, 23, 7, white)
      paint(x + 6, y + 60, 27, 7, white)
    } else {
      paint(x + 8, y + 13, 24, 8, white)
    }
  }

  return { data, width, height }
}

describe('timetable screenshot', () => {
  it('finds the seven reference blocks, separating adjacent courses of the same color', () => {
    const expected: CoursePlacement[] = [
      [1, 1, 2], [1, 3, 4], [2, 7, 8], [3, 5, 6], [4, 1, 2], [5, 3, 4], [5, 5, 6]
    ]
    const pixels = timetablePixels(expected, { shownDays: 6.5, shownPeriods: 10.9 })
    const result = detectTimetableBlocks(pixels)
    expect(result?.partial).toBe(true)
    expect(result?.blocks.map(({ weekday, firstPeriod, lastPeriod }) => [
      weekday, firstPeriod, lastPeriod
    ])).toEqual(expected)
  })

  it('finds single periods and multi-period courses in a complete week', () => {
    const expected: CoursePlacement[] = [[2, 4, 6], [7, 11, 11]]
    const result = detectTimetableBlocks(timetablePixels(expected))
    expect(result?.partial).toBe(false)
    expect(result?.blocks.map(({ weekday, firstPeriod, lastPeriod }) => [
      weekday, firstPeriod, lastPeriod
    ])).toEqual(expected)
  })

  it('anchors the 08:00 line immediately under a collapsed morning row', () => {
    const pixels = timetablePixels([[1, 1, 1], [3, 9, 11]], { morningHeight: 10 })
    const result = detectTimetableBlocks(pixels)
    expect(result?.blocks).toMatchObject([
      { weekday: 1, firstPeriod: 1, lastPeriod: 1, top: 186 },
      { weekday: 3, firstPeriod: 9, lastPeriod: 11, bottom: 626 }
    ])
    expect(result?.partial).toBe(false)
  })

  it('anchors the grid when the period numbers have narrow strokes', () => {
    const result = detectTimetableBlocks(timetablePixels([[1, 1, 2]], { narrowPeriodLabels: true }))
    expect(result?.blocks).toMatchObject([{ weekday: 1, firstPeriod: 1, lastPeriod: 2 }])
  })

  it('separates touching blue cards when compression tints the border blue', () => {
    const result = detectTimetableBlocks(timetablePixels([[1, 1, 2], [1, 3, 4]], { tintedSeparators: true }))
    expect(result?.blocks).toMatchObject([
      { weekday: 1, firstPeriod: 1, lastPeriod: 2 },
      { weekday: 1, firstPeriod: 3, lastPeriod: 4 }
    ])
  })

  it('omits blocks cropped at the right and bottom of the screenshot', () => {
    const pixels = timetablePixels([[2, 3, 4], [3, 9, 12], [7, 1, 2]], {
      shownDays: 6.5,
      shownPeriods: 10.9
    })
    const result = detectTimetableBlocks(pixels)
    expect(result?.partial).toBe(true)
    expect(result?.blocks.map(({ weekday, firstPeriod, lastPeriod }) => [
      weekday, firstPeriod, lastPeriod
    ])).toEqual([[2, 3, 4]])
  })

  it('rejects an unrelated image and horizontally or vertically scrolled grids', () => {
    expect(detectTimetableBlocks({ data: new Uint8ClampedArray(320 * 650 * 4).fill(255), width: 320, height: 650 })).toBeNull()
    expect(detectTimetableBlocks(timetablePixels([[1, 1, 2]], { shiftedDays: true }))).toBeNull()
    expect(detectTimetableBlocks(timetablePixels([[1, 1, 2]], { shiftedPeriods: true }))).toBeNull()
  })

  it('crops out the physically separated location lines before OCR', () => {
    const pixels = timetablePixels([[1, 1, 2]])
    const block = detectTimetableBlocks(pixels)?.blocks[0]
    expect(block).toBeDefined()
    const title = findTimetableTitleBounds(pixels, block!)
    expect(title).not.toBeNull()
    expect(title!.top).toBeLessThan(216 + 13)
    expect(title!.bottom).toBeGreaterThan(216 + 34)
    expect(title!.bottom).toBeLessThan(216 + 47)
  })
})

describe('timetable teaching week', () => {
  it.each([
    ['第7周⌄\n2026-2027 第1学期', 7],
    ['第 １３ 周', 13],
    ['第60周', 60],
    ['第0周', undefined],
    ['第61周', undefined],
    ['2026–2027 第1学期\n周一 10/12', undefined],
    ['第7周\n第8周', undefined]
  ])('recognizes the week in %j as %j', (text, week) => {
    expect(parseTimetableTeachingWeek(text)).toBe(week)
  })
})

describe('timetable title', () => {
  it.each([
    ['电 工 技\n术 C\n@综合\n教学1…', '电工技术C'],
    ['大学物\n理 A 2\n＠综合教学2楼', '大学物理A2'],
    ['有机化\n学C1 任课教师：刘老师', '有机化学C1'],
    ['体育—\n专项 1\n地点: 体育馆', '体育—专项1'],
    ['Data Science\nLab\nTeacher: Jane', 'Data Science Lab'],
    ['我的课表\n周一\n08:00\n电工技术C\n第1-16周', '电工技术C'],
    ['1\n08:00\n＠综合\n教室：B101', '']
  ])('cleans %j to %j', (text, title) => {
    expect(cleanTimetableTitle(text)).toBe(title)
  })
})
