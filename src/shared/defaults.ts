import type { AppData, SyncMeta } from './types'

export function defaultData(): AppData {
  return {
    version: 2,
    goals: [],
    events: [],
    eventGroups: [],
    weekPresets: [],
    weekEvents: [],
    weekCounterOffset: 0
  }
}

export function defaultSyncMeta(deviceId: string): SyncMeta {
  return {
    deviceId,
    lastPulledAt: null,
    lastPushedAt: null,
    cloudRevision: null,
    dirty: false
  }
}

/**
 * 是否为「空数据」（四类实体与金钱账本全空）。
 *
 * 用途是同步层的**空数据写入保护**：新设备、清过浏览器缓存的设备读不到本地
 * 数据时会退化为空数据，此时若照常自动上传，就会把云端的真实数据整份覆盖。
 *
 * 只数实体与金钱账本。`weekCounterOffset` 和 `canvasBounds` 只记录布局；
 * 卡组的实际内容由 `events` 计入。
 * **金钱账本也算用户数据**：一个只用了金钱系统、没建过目标与事件的用户，
 * 其账本不该被判「空数据」，否则云端数据既不会被上传、也可能被覆盖保护误判。
 */
export function isEmptyData(data: AppData): boolean {
  return (
    data.goals.length === 0 &&
    data.events.length === 0 &&
    data.weekPresets.length === 0 &&
    data.weekEvents.length === 0 &&
    data.timetable === undefined &&
    (data.commitments?.length ?? 0) === 0 &&
    (data.money === undefined || (data.money.days.length === 0 && data.money.weeks.length === 0))
  )
}
