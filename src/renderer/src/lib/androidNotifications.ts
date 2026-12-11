import type { PermissionState } from '@capacitor/core'
import { LocalNotifications } from '@capacitor/local-notifications'
import { isAndroidRuntime } from './androidRuntime'
import { ANDROID_REMINDER_CHANNELS, obsoleteAndroidReminderIds, planAndroidReminders, reconcileAndroidReminders, type AndroidReminderData } from './androidReminderPlan'

const REMINDERS_KEY = 'quadrant-android-reminders-v1'
export const ANDROID_REMINDERS_CHANGED = 'quadrant:android-reminders-changed'

export interface AndroidReminderState {
  enabled: boolean
  permission: PermissionState
}

let pendingChange = Promise.resolve()
let latestChange = 0

export async function getAndroidReminderState(): Promise<AndroidReminderState> {
  if (!isAndroidRuntime()) return { enabled: false, permission: 'denied' }
  const { display } = await LocalNotifications.checkPermissions()
  return { enabled: localStorage.getItem(REMINDERS_KEY) === 'enabled', permission: display }
}

export async function enableAndroidReminders(): Promise<AndroidReminderState> {
  if (!isAndroidRuntime()) return { enabled: false, permission: 'denied' }
  const current = await getAndroidReminderState()
  const permission = current.permission === 'granted'
    ? current.permission
    : (await LocalNotifications.requestPermissions()).display
  if (permission === 'granted') {
    localStorage.setItem(REMINDERS_KEY, 'enabled')
    window.dispatchEvent(new Event(ANDROID_REMINDERS_CHANGED))
  }
  return { enabled: permission === 'granted' || current.enabled, permission }
}

export async function disableAndroidReminders(): Promise<void> {
  if (!isAndroidRuntime()) return
  localStorage.removeItem(REMINDERS_KEY)
  await refreshAndroidReminders()
}

export function refreshAndroidReminders(input?: { data: AndroidReminderData; ownerId: string }): Promise<void> {
  if (!isAndroidRuntime()) return Promise.resolve()
  const request = ++latestChange
  const change = pendingChange.then(async () => {
    if (request !== latestChange) return
    const { enabled, permission } = await getAndroidReminderState()
    const active = enabled && permission === 'granted' ? input : undefined
    // In Capacitor's Android implementation, getPending also includes persisted
    // delivered notices. Use their ownership to clear both the alarm and tray.
    const { notifications: pending } = await LocalNotifications.getPending()
    if (request !== latestChange) return
    const desired = active ? planAndroidReminders(active.data, active.ownerId, new Date()) : []
    const { cancel, schedule } = reconcileAndroidReminders(desired, pending)
    const obsoleteIds = obsoleteAndroidReminderIds(pending, active?.ownerId)
    if (cancel.length) await LocalNotifications.cancel({ notifications: cancel })
    if (obsoleteIds.length) await LocalNotifications.removeDeliveredNotificationsById({ ids: obsoleteIds })
    if (request !== latestChange || !schedule.length) return
    await Promise.all(ANDROID_REMINDER_CHANNELS.map((channel) => LocalNotifications.createChannel(channel)))
    if (request !== latestChange) return
    const stillUpcoming = schedule.filter((item) => item.schedule?.at && item.schedule.at.getTime() > Date.now())
    if (stillUpcoming.length) await LocalNotifications.schedule({ notifications: stillUpcoming })
  })
  pendingChange = change.catch(() => undefined)
  return change
}
