import { App as NativeApp } from '@capacitor/app'
import type { PluginListenerHandle } from '@capacitor/core'
import { LocalNotifications } from '@capacitor/local-notifications'
import { useEffect, useRef, useState } from 'react'
import { useAppStore } from '../state/appStore'
import { ANDROID_REMINDERS_CHANGED, refreshAndroidReminders } from './androidNotifications'
import { readAndroidReminderTarget } from './androidReminderPlan'
import { isAndroidRuntime } from './androidRuntime'
import { supabase } from './cloudSync2'
import { readSyncMeta } from './syncMeta'

interface AndroidShellOptions {
  authenticated: boolean
  loaded: boolean
  syncOnResume(): Promise<void>
  saveNow(): Promise<void>
}

function reportNativeError(error: unknown): void {
  console.warn('Android 应用操作失败', error)
}

export function useAndroidShell(options: AndroidShellOptions): void {
  const { authenticated, loaded } = options
  const timetable = useAppStore((state) => state.data.timetable)
  const weekEvents = useAppStore((state) => state.data.weekEvents)
  const commitments = useAppStore((state) => state.data.commitments)
  const money = useAppStore((state) => state.data.money)
  const recoveryMode = useAppStore((state) => state.recoveryMode)
  const [ownerId, setOwnerId] = useState<string | null | undefined>()
  const [reminder, setReminder] = useState<ReturnType<typeof readAndroidReminderTarget>>(null)
  const [refresh, setRefresh] = useState(0)
  const lifecycle = useRef(options)
  lifecycle.current = options

  useEffect(() => {
    if (!isAndroidRuntime()) return
    let disposed = false
    const handles: PluginListenerHandle[] = []
    const listen = (listener: Promise<PluginListenerHandle>): void => {
      void listener.then((handle) => {
        if (disposed) return handle.remove()
        handles.push(handle)
      }).catch(reportNativeError)
    }
    const reconcile = (): void => {
      if (!disposed) setRefresh((value) => value + 1)
    }
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!disposed) setOwnerId(session?.user.id ?? null)
    })

    listen(NativeApp.addListener('resume', () => {
      if (disposed) return
      const active = lifecycle.current
      if (active.authenticated) void active.syncOnResume().catch(reportNativeError).finally(reconcile)
      else reconcile()
    }))
    listen(NativeApp.addListener('pause', () => {
      if (!disposed && lifecycle.current.loaded) void lifecycle.current.saveNow().catch(reportNativeError)
    }))
    listen(NativeApp.addListener('backButton', ({ canGoBack }) => {
      if (disposed) return
      const mask = Array.from(document.querySelectorAll<HTMLElement>('.modal-mask:not(.closing)')).at(-1)
      if (mask) mask.click()
      else if (canGoBack) window.history.back()
      else void NativeApp.minimizeApp().catch(reportNativeError)
    }))
    listen(LocalNotifications.addListener('localNotificationActionPerformed', ({ notification }) => {
      if (!disposed) setReminder(readAndroidReminderTarget(notification.extra))
    }))
    window.addEventListener(ANDROID_REMINDERS_CHANGED, reconcile)
    return () => {
      disposed = true
      subscription.unsubscribe()
      window.removeEventListener(ANDROID_REMINDERS_CHANGED, reconcile)
      for (const handle of handles) void handle.remove().catch(reportNativeError)
    }
  }, [])

  useEffect(() => {
    if (!isAndroidRuntime() || ownerId === undefined) return
    if (ownerId && authenticated && !loaded) return
    let disposed = false
    void (async () => {
      const localOwner = ownerId && !recoveryMode ? (await readSyncMeta()).ownerId : undefined
      if (disposed) return
      const eligible = ownerId && authenticated && !recoveryMode && (!localOwner || ownerId === localOwner)
      await refreshAndroidReminders(eligible ? { ownerId, data: { timetable, weekEvents, commitments, money } } : undefined)
    })().catch(reportNativeError)
    return () => { disposed = true }
  }, [authenticated, loaded, ownerId, recoveryMode, refresh, timetable, weekEvents, commitments, money])

  useEffect(() => {
    if (!reminder || !authenticated || !loaded || !ownerId) return
    if (ownerId === reminder.ownerId && !recoveryMode) {
      const kind = reminder.kind === 'course' ? 'courses' : reminder.kind === 'schedule' ? 'day' :
        reminder.kind === 'settlement' ? 'settlement' : 'commitments'
      const scope = reminder.kind === 'commitment-week' ? 'week' : 'day'
      useAppStore.getState().openPlannerTarget({ kind, date: reminder.date, scope })
    }
    setReminder(null)
  }, [authenticated, loaded, ownerId, recoveryMode, reminder])
}
