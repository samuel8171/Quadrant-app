import { describe, expect, it } from 'vitest'
import { parseData, serializeData } from '../src/main/dataCodec'
import { defaultData, isEmptyData } from '../src/shared/defaults'
import { decodeAppData, validAppData } from '../src/shared/appDataCodec'
import { DEFAULT_MONEY_CONFIG } from '../src/shared/money'
import type { AppData } from '../src/shared/types'

const baseData: AppData = {
  version: 2,
  goals: [],
  events: [],
  weekPresets: [],
  weekEvents: [],
  weekCounterOffset: 0
}

describe('v3 planning snapshots', () => {
  const snapshot: AppData = {
    ...defaultData(), version: 3,
    timetable: {
      activeTermId: 'term', terms: [{
        id: 'term', name: '第一学期', firstMonday: '2026-11-23', weekCount: 16,
        timeZone: 'Asia/Shanghai', periods: []
      }], courses: [], overrides: []
    }
  }

  it('round-trips planning fields across the shared and desktop codecs', () => {
    expect(decodeAppData(snapshot)).toEqual({ kind: 'ready', data: snapshot })
    expect(parseData(serializeData(snapshot))).toEqual(snapshot)
    expect(isEmptyData(snapshot)).toBe(false)
  })

  it('rejects downgrade and retains readable planning data in recovery mode', () => {
    expect(validAppData({ ...snapshot, version: 2 })).toBe(false)
    expect(decodeAppData({ ...snapshot, goals: null })).toMatchObject({
      kind: 'recovery', data: { version: 3, timetable: snapshot.timetable }
    })
    expect(decodeAppData({ ...snapshot, timetable: { ...snapshot.timetable, activeTermId: 'missing' } }).kind).toBe('recovery')
  })
})

const sampleDataWithMoney: AppData = {
  ...baseData,
  money: {
    enabled: true,
    config: {
      weeklyTC: 560,
      dailyCapTC: 80,
      tcPerHour: 10,
      nightStartMin: 1410,
      nightEndMin: 360,
      nightMultiplier: 1.5,
      minCapRatio: 0.2,
      weeklyLT: 20,
      rewardLT: 0.5,
      penaltyLT: 0.5,
      missPenaltyLT: 1,
      videoLTPerHour: 1,
      gameLTPerHour: 1.5,
      restDayFactor: 0.8,
      abandonedDayTC: 80,
      latePhoneTC: 40,
      latePhoneLT: 2,
      quadrantMultiplier: { q1: 1.5, q2: 1, q3: 1.2, q4: 0.5 }
    },
    days: [
      {
        date: '2026-09-28',
        settledAt: '2026-09-28T23:20:00.000Z',
        entries: [
          {
            id: 'le-1',
            kind: 'planned',
            sourceId: 'we-1',
            title: '写周报',
            quadrant: 1,
            plannedMin: 120,
            actualMin: 120,
            done: true,
            nightMin: 0,
            costTC: 20,
            deltaLT: 0.5
          },
          {
            id: 'le-2',
            kind: 'unplanned',
            sourceId: null,
            title: '临时会议',
            quadrant: null,
            plannedMin: null,
            actualMin: 45,
            done: true,
            nightMin: 30,
            costTC: 12,
            deltaLT: 0
          }
        ],
        videoMin: 30,
        gameMin: 15,
        latePhone: false,
        dayLimit: 80,
        spentTC: 32,
        overdraft: 0,
        deltaLT: 0.5,
        nightPending: true,
        isRestDay: false
      }
    ],
    weeks: []
  }
}

describe('dataCodec', () => {
  it('round-trips default data', () => {
    const data = defaultData()
    expect(parseData(serializeData(data))).toEqual(data)
  })

  it('migrates version 1 payload to version 2 with empty week fields', () => {
    const v1 = JSON.stringify({ version: 1, goals: [], events: [] })
    expect(parseData(v1)).toEqual(defaultData())
  })

  it('normalizes weekly preset fields', () => {
    const data = defaultData()
    data.weekPresets = [
      {
        id: 'p1',
        title: '健身',
        color: '#123456',
        quadrant: 9 as never,
        durationMin: 88,
        remark: '',
        createdAt: 'x'
      }
    ]
    const parsed = parseData(serializeData(data))
    expect(parsed.weekPresets[0].color).toBe('#8AB4F8')
    expect(parsed.weekPresets[0].quadrant).toBe(1)
    expect(parsed.weekPresets[0].durationMin).toBe(90)
  })

  it('normalizes weekly event times', () => {
    const data = defaultData()
    data.weekEvents = [
      {
        id: 'e1',
        date: '2026-08-14',
        title: '考核',
        color: '#8CD9C1',
        quadrant: 2,
        startMin: 1500,
        endMin: 400,
        remark: '',
        showInQuadrant: true,
        quadrantEventId: 'qe-1',
        createdAt: 'x'
      }
    ]
    const parsed = parseData(serializeData(data))
    expect(parsed.weekEvents[0].startMin).toBe(420)
    expect(parsed.weekEvents[0].endMin).toBe(480)
    expect(parsed.weekEvents[0].showInQuadrant).toBe(true)
    expect(parsed.weekEvents[0].quadrantEventId).toBe('qe-1')
  })

  it('defaults weekly event quadrant sync fields when absent', () => {
    const data = defaultData()
    data.weekEvents = [
      {
        id: 'e1',
        date: '2026-08-14',
        title: '考核',
        color: '#8AB4F8',
        quadrant: 1,
        startMin: 480,
        endMin: 570,
        remark: '',
        createdAt: 'x'
      } as never
    ]
    const parsed = parseData(serializeData(data))
    expect(parsed.weekEvents[0].showInQuadrant).toBe(false)
    expect(parsed.weekEvents[0].quadrantEventId).toBeUndefined()
  })

  it('rejects invalid payload', () => {
    expect(() => parseData('{"version":3}')).toThrow()
    expect(() => parseData('not json')).toThrow()
    expect(parseData('{"version":2}')).toEqual(defaultData())
  })

  it('preserves event photo ids across a round trip', () => {
    // normalizeEvent 是逐字段重建的，漏掉 photos 就会静默擦掉照片——
    // 桌面端每次读写都走这条路径，所以这个回归必须有测试兜住。
    const data = defaultData()
    data.events = [
      {
        id: 'e1',
        text: '带照片的事件',
        remark: '',
        quadrant: 1,
        x: 0,
        y: 0,
        width: 6,
        createdAt: 'x',
        photos: ['ph-a', 'ph-b']
      }
    ]
    const parsed = parseData(serializeData(data))
    expect(parsed.events[0].photos).toEqual(['ph-a', 'ph-b'])
  })

  it('preserves group membership, canvas bounds, week links, and photo ids across desktop persistence', () => {
    const data = defaultData()
    data.eventGroups = [{ id: 'g1', name: '答辩准备', anchorQuadrant: 2, anchorX: 250, anchorY: 180 }]
    data.canvasBounds = { minX: -20, minY: -10, maxX: 260, maxY: 240 }
    data.events = [{ id: 'q1', text: '整理资料', remark: '备注', quadrant: 1,
      x: 4, y: 5, width: 6, createdAt: 'x', groupId: 'g1', photos: ['photo-1'] }]
    data.weekEvents = [{ id: 'w1', date: '2026-11-16', title: '整理资料', color: '#8AB4F8',
      quadrant: 1, startMin: 600, endMin: 660, remark: '', showInQuadrant: true,
      quadrantEventId: 'q1', createdAt: 'x' }]

    const parsed = parseData(serializeData(data))
    expect(parsed.eventGroups).toEqual(data.eventGroups)
    expect(parsed.canvasBounds).toEqual(data.canvasBounds)
    expect(parsed.events[0]).toMatchObject({ id: 'q1', quadrant: 1, groupId: 'g1', photos: ['photo-1'] })
    expect(parsed.weekEvents[0]).toMatchObject({ quadrantEventId: 'q1', showInQuadrant: true })
    expect(validAppData(parsed)).toBe(true)
    expect(decodeAppData(parsed)).toMatchObject({ kind: 'ready', data: parsed })
  })

  it('migrates old shared snapshots to ungrouped events without changing their IDs or photos', () => {
    const old = { ...defaultData(), eventGroups: undefined, events: [{ id: 'old-card', text: '旧卡', remark: '',
      quadrant: 1, x: 12, y: 7, width: 6, createdAt: 'x', photos: ['photo-old'] }] }
    expect(validAppData(old)).toBe(true)
    const decoded = decodeAppData(old)
    expect(decoded.kind).toBe('ready')
    if (decoded.kind === 'ready') {
      expect(decoded.data.events[0]).toMatchObject({ id: 'old-card', photos: ['photo-old'] })
      expect(decoded.data.events[0].groupId).toBeUndefined()
      expect(decoded.data.eventGroups).toBeUndefined()
    }
  })

  it('recovers duplicate and orphan group references without losing valid cards', () => {
    const damaged = { ...defaultData(),
      eventGroups: [
        { id: 'g1', name: '组一', anchorQuadrant: 1, anchorX: 0, anchorY: 0 },
        { id: 'g1', name: '重复组', anchorQuadrant: 2, anchorX: 1, anchorY: 1 }
      ],
      events: [
        { id: 'member', text: '成员卡', remark: '', quadrant: 1, x: 0, y: 0, width: 6, createdAt: 'x', groupId: 'g1' },
        { id: 'orphan', text: '孤儿卡', remark: '', quadrant: 2, x: 2, y: 2, width: 6, createdAt: 'x', groupId: 'missing' }
      ] }
    const decoded = decodeAppData(damaged)
    expect(decoded.kind).toBe('recovery')
    if (decoded.kind === 'recovery') {
      expect(decoded.data.events.map((event) => event.id)).toEqual(['member', 'orphan'])
      expect(decoded.data.events.find((event) => event.id === 'orphan')?.groupId).toBeUndefined()
      expect(decoded.data.eventGroups).toHaveLength(1)
    }
  })

  it('treats a malformed group collection as a recovery snapshot', () => {
    const snapshot = { ...defaultData(), eventGroups: { g1: { name: '答辩资料' } } }
    expect(decodeAppData(snapshot).kind).toBe('recovery')
  })

  it('drops non-string photo ids and enforces the cap', () => {
    const raw = JSON.stringify({
      version: 2,
      goals: [],
      events: [
        {
          id: 'e1',
          text: 't',
          remark: '',
          quadrant: 1,
          x: 0,
          y: 0,
          width: 6,
          createdAt: 'x',
          // 混入非法项 + 超过上限，两者都该被规整掉而不是让渲染层炸掉。
          photos: ['ok', 42, null, 'a', 'b', 'c', 'd']
        }
      ],
      weekPresets: [],
      weekEvents: [],
      weekCounterOffset: 0
    })
    const parsed = parseData(raw)
    expect(parsed.events[0].photos).toEqual(['ok', 'a', 'b'])
  })

  it('omits photos entirely when absent or empty', () => {
    const data = defaultData()
    data.events = [
      { id: 'e1', text: 't', remark: '', quadrant: 1, x: 0, y: 0, width: 6, createdAt: 'x', photos: [] }
    ]
    const parsed = parseData(serializeData(data))
    // 空数组统一收敛成 undefined，避免"有字段但无内容"的两种等价形态同时存在。
    expect(parsed.events[0].photos).toBeUndefined()
  })

  it('无 money 字段的 v2 数据往返并补出兼容的空卡组数组', () => {
    const raw = { version: 2, goals: [], events: [], weekPresets: [], weekEvents: [], weekCounterOffset: 0 }
    expect(parseData(JSON.stringify(raw))).toEqual({ ...raw, eventGroups: [] })
  })

  it('money 为非对象时被丢弃为 undefined，不影响其余字段', () => {
    const out = parseData(JSON.stringify({ ...baseData, money: 42 }))
    expect(out.money).toBeUndefined()
    expect(out.goals).toEqual(baseData.goals)
  })

  it('合法 money 往返保真（含一天已结算记录）', () => {
    const out = parseData(JSON.stringify(sampleDataWithMoney))
    expect(out.money).toEqual(sampleDataWithMoney.money)
  })

  it('config 的非默认取值原样保留（规整不是「一律返回默认」）', () => {
    const raw = {
      ...baseData,
      money: {
        enabled: true,
        config: { ...DEFAULT_MONEY_CONFIG, weeklyTC: 600, dailyCapTC: 90 },
        days: [],
        weeks: []
      }
    }
    const out = parseData(JSON.stringify(raw))
    expect(out.money?.config.weeklyTC).toBe(600)
    expect(out.money?.config.dailyCapTC).toBe(90)
  })

  it('config 缺新键时逐键回退到默认值', () => {
    // 老数据（R2 之前）只有旧键集：新键必须回退到 DEFAULT_MONEY_CONFIG，而不是 undefined/0
    const legacyConfig = {
      weeklyTC: 350,
      tcPerHour: 10,
      nightStartMin: 1410,
      nightEndMin: 360,
      nightMultiplier: 1.5,
      minCapRatio: 0.2,
      weeklyLT: 10,
      rewardLT: 0.5,
      penaltyLT: 0.5,
      missPenaltyLT: 1
    }
    const out = parseData(
      JSON.stringify({ ...baseData, money: { enabled: true, config: legacyConfig, days: [], weeks: [] } })
    )
    // 已有的旧键保留，缺的新键补默认
    expect(out.money?.config.weeklyTC).toBe(350)
    expect(out.money?.config.weeklyLT).toBe(10)
    expect(out.money?.config.dailyCapTC).toBe(DEFAULT_MONEY_CONFIG.dailyCapTC)
    expect(out.money?.config.abandonedDayTC).toBe(DEFAULT_MONEY_CONFIG.abandonedDayTC)
    expect(out.money?.config.quadrantMultiplier).toEqual(DEFAULT_MONEY_CONFIG.quadrantMultiplier)
  })

  it('quadrantMultiplier 局部对象被逐键修复，不整块丢弃', () => {
    const out = parseData(
      JSON.stringify({
        ...baseData,
        money: {
          enabled: true,
          config: { ...DEFAULT_MONEY_CONFIG, quadrantMultiplier: { q1: 9 } },
          days: [],
          weeks: []
        }
      })
    )
    // 桌面端口径：已有的键保留、缺的键各自回退 —— 与 web 端「缺一个键就整份拒收」相反
    expect(out.money?.config.quadrantMultiplier).toEqual({ q1: 9, q2: 1, q3: 1.2, q4: 0.5 })
  })

  it('quadrantMultiplier 修复用的对象不是 DEFAULT_MONEY_CONFIG 的嵌套引用', () => {
    const raw = JSON.stringify({
      ...baseData,
      money: {
        enabled: true,
        config: { ...DEFAULT_MONEY_CONFIG, quadrantMultiplier: { q1: 9, q2: 9, q3: 9, q4: 9 } },
        days: [],
        weeks: []
      }
    })
    const out = parseData(raw)
    expect(out.money?.config.quadrantMultiplier).not.toBe(DEFAULT_MONEY_CONFIG.quadrantMultiplier)
    // 关键：规整过程不得改动共享常量本身
    expect(DEFAULT_MONEY_CONFIG.quadrantMultiplier).toEqual({ q1: 1.5, q2: 1, q3: 1.2, q4: 0.5 })
  })

  it('老记录缺 videoMin / gameMin 时逐字段补 0，而不是把这一天的账本丢掉', () => {
    // 这两个字段是 R2-C 才加的：加字段之前的 plan.json 里没有它们。
    // 若照其他快照标量那样「非有限即 return null」，桌面端会静默丢掉整个旧日账本。
    const legacyDay = {
      date: '2026-09-28',
      settledAt: '2026-09-28T23:20:00.000Z',
      entries: [],
      dayLimit: 80,
      spentTC: 0,
      overdraft: 0,
      deltaLT: 0,
      nightPending: false
    }
    const out = parseData(
      JSON.stringify({
        ...baseData,
        money: { enabled: true, config: DEFAULT_MONEY_CONFIG, days: [legacyDay], weeks: [] }
      })
    )
    expect(out.money?.days).toHaveLength(1)
    expect(out.money?.days[0].videoMin).toBe(0)
    expect(out.money?.days[0].gameMin).toBe(0)
  })

  it('videoMin / gameMin 是非有限数时回退到 0（逐字段修复，不丢帧）', () => {
    const out = parseData(
      JSON.stringify({
        ...baseData,
        money: {
          enabled: true,
          config: DEFAULT_MONEY_CONFIG,
          days: [
            {
              date: '2026-09-28',
              settledAt: null,
              entries: [],
              videoMin: 'x',
              gameMin: Number.POSITIVE_INFINITY,
              dayLimit: 0,
              spentTC: 0,
              overdraft: 0,
              deltaLT: 0,
              nightPending: true
            }
          ],
          weeks: []
        }
      })
    )
    expect(out.money?.days).toHaveLength(1)
    expect(out.money?.days[0].videoMin).toBe(0)
    expect(out.money?.days[0].gameMin).toBe(0)
  })

  it('老记录缺 isRestDay 时补 false，而不是把这一天的账本丢掉', () => {
    // `isRestDay` 是 R2-E 才加的可选布尔：加字段之前的 plan.json 里没有它。
    // 缺席的唯一安全解释是 false（「那时还没有休息日这条路」），绝不能判空丢帧。
    const legacyDay = {
      date: '2026-09-28',
      settledAt: '2026-09-28T23:20:00.000Z',
      entries: [],
      videoMin: 0,
      gameMin: 0,
      dayLimit: 80,
      spentTC: 0,
      overdraft: 0,
      deltaLT: 0,
      nightPending: false
    }
    const out = parseData(
      JSON.stringify({
        ...baseData,
        money: { enabled: true, config: DEFAULT_MONEY_CONFIG, days: [legacyDay], weeks: [] }
      })
    )
    expect(out.money?.days).toHaveLength(1)
    expect(out.money?.days[0].isRestDay).toBe(false)
  })

  it('isRestDay 不是布尔时回退 false（逐字段修复，不丢帧）', () => {
    const out = parseData(
      JSON.stringify({
        ...baseData,
        money: {
          enabled: true,
          config: DEFAULT_MONEY_CONFIG,
          days: [
            {
              date: '2026-09-28',
              settledAt: null,
              entries: [],
              videoMin: 0,
              gameMin: 0,
              dayLimit: 0,
              spentTC: 0,
              overdraft: 0,
              deltaLT: 0,
              nightPending: true,
              isRestDay: 'yes'
            }
          ],
          weeks: []
        }
      })
    )
    expect(out.money?.days).toHaveLength(1)
    expect(out.money?.days[0].isRestDay).toBe(false)
  })

  it('isRestDay 为 true 的休息日往返保真', () => {
    const restDay = {
      date: '2026-09-28',
      settledAt: '2026-09-28T23:20:00.000Z',
      entries: [],
      videoMin: 0,
      gameMin: 0,
      latePhone: false,
      dayLimit: 80,
      spentTC: 64,
      overdraft: 0,
      deltaLT: 0,
      nightPending: false,
      isRestDay: true
    }
    const out = parseData(
      JSON.stringify({
        ...baseData,
        money: { enabled: true, config: DEFAULT_MONEY_CONFIG, days: [restDay], weeks: [] }
      })
    )
    expect(out.money?.days[0]).toEqual(restDay)
  })

  it('老记录缺 latePhone 时补 false，而不是把这一天的账本丢掉', () => {
    // `latePhone` 是 R2-F 才加的可选布尔：加字段之前的 plan.json 里没有它。
    // 缺席的唯一安全解释是 false（「那时还没有这一问」），绝不能判空丢帧。
    const legacyDay = {
      date: '2026-09-28',
      settledAt: '2026-09-28T23:20:00.000Z',
      entries: [],
      videoMin: 0,
      gameMin: 0,
      dayLimit: 80,
      spentTC: 0,
      overdraft: 0,
      deltaLT: 0,
      isRestDay: false,
      nightPending: false
    }
    const out = parseData(
      JSON.stringify({
        ...baseData,
        money: { enabled: true, config: DEFAULT_MONEY_CONFIG, days: [legacyDay], weeks: [] }
      })
    )
    expect(out.money?.days).toHaveLength(1)
    expect(out.money?.days[0].latePhone).toBe(false)
  })

  it('latePhone 不是布尔时回退 false（逐字段修复，不丢帧）', () => {
    const out = parseData(
      JSON.stringify({
        ...baseData,
        money: {
          enabled: true,
          config: DEFAULT_MONEY_CONFIG,
          days: [
            {
              date: '2026-09-28',
              settledAt: null,
              entries: [],
              videoMin: 0,
              gameMin: 0,
              latePhone: 'yes',
              dayLimit: 0,
              spentTC: 0,
              overdraft: 0,
              deltaLT: 0,
              nightPending: true
            }
          ],
          weeks: []
        }
      })
    )
    expect(out.money?.days).toHaveLength(1)
    expect(out.money?.days[0].latePhone).toBe(false)
  })

  it('latePhone 为 true 的往返保真', () => {
    const lateDay = {
      date: '2026-09-28',
      settledAt: '2026-09-28T23:20:00.000Z',
      entries: [],
      videoMin: 0,
      gameMin: 0,
      latePhone: true,
      dayLimit: 80,
      spentTC: 0,
      overdraft: 0,
      deltaLT: 0,
      nightPending: false,
      isRestDay: false
    }
    const out = parseData(
      JSON.stringify({
        ...baseData,
        money: { enabled: true, config: DEFAULT_MONEY_CONFIG, days: [lateDay], weeks: [] }
      })
    )
    expect(out.money?.days[0]).toEqual(lateDay)
  })

  it('enabledAt 为合法日期键时往返保真', () => {
    const out = parseData(
      JSON.stringify({
        ...baseData,
        money: {
          enabled: true,
          config: DEFAULT_MONEY_CONFIG,
          days: [],
          weeks: [],
          enabledAt: '2026-09-27'
        }
      })
    )
    expect(out.money?.enabledAt).toBe('2026-09-27')
  })

  it('enabledAt 缺席时保持缺席（不替旧数据凭空补一个生效日）', () => {
    // 缺席 = 本字段加入之前的旧数据 = 不夹取窗口下界。若这里补一个「今天」，
    // 旧账本里合法的待结算日会被窗口夹取直接抹掉。
    const out = parseData(serializeData(sampleDataWithMoney))
    expect(out.money).toBeDefined()
    expect(out.money).not.toHaveProperty('enabledAt')
  })

  it('enabledAt 非法（非日期键）时落成缺席，但账本整体保住', () => {
    const out = parseData(
      JSON.stringify({
        ...baseData,
        money: {
          enabled: true,
          config: DEFAULT_MONEY_CONFIG,
          days: [],
          weeks: [],
          enabledAt: '2026/09/27'
        }
      })
    )
    expect(out.money?.enabled).toBe(true)
    expect(out.money).not.toHaveProperty('enabledAt')
  })

  it('桌面端不会因 money 坏了而丢掉用户数据（与 web 端 loadData 的三档降级对照）', () => {
    // parseData 是「逐字段重建」：goal / event / preset / weekEvent 各自独立规整，
    // money 的规整结果只影响 money 自己（`...(money ? { money } : {})`），
    // 因此**任何** money 损毁都不会连带丢弃其余实体 —— 这也是桌面端不需要
    // platformApi.loadData 那套三档降级的原因。
    const goal = {
      id: 'g1',
      title: '目标',
      type: 'long' as const,
      done: false,
      remark: '',
      groupTitles: [''],
      subtasks: [],
      order: 0,
      createdAt: 'now'
    }
    const withBadMoney = JSON.stringify({
      ...baseData,
      goals: [goal],
      money: { enabled: true, config: { weeklyTC: 560 }, days: [], weeks: [] }
    })
    const repaired = parseData(withBadMoney)
    expect(repaired.goals).toHaveLength(1)
    expect(repaired.goals[0].id).toBe('g1')
    // 桌面端口径：money 被**修复**（缺键回退到默认）而不是像 web 端那样被丢掉
    expect(repaired.money?.config.dailyCapTC).toBe(DEFAULT_MONEY_CONFIG.dailyCapTC)
    expect(repaired.money?.config.quadrantMultiplier).toEqual(DEFAULT_MONEY_CONFIG.quadrantMultiplier)

    // money 连 enabled 都不是布尔（normalizeMoney 整块放弃）时，其余实体同样必须保住
    const withGarbageMoney = JSON.stringify({
      ...baseData,
      goals: [goal],
      money: { enabled: 'yes', config: {}, days: [], weeks: [] }
    })
    const dropped = parseData(withGarbageMoney)
    expect(dropped.money).toBeUndefined()
    expect(dropped.goals).toHaveLength(1)
    expect(dropped.goals[0].id).toBe('g1')
  })
})
