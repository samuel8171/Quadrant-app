import { useEffect, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import Sidebar from './components/Sidebar'
import DockGlass from './components/glass/DockGlass'
import ConfirmDialog from './components/ConfirmDialog'
import LeaveConfirmDialog from './components/LeaveConfirmDialog'
import GoalsPage from './pages/GoalsPage'
import QuadrantPage from './pages/QuadrantPage'
import WeeklyPage from './pages/WeeklyPage'
import ReviewPage from './pages/ReviewPage'
import MinePage from './pages/MinePage'
import { installInertialScroll } from './lib/inertialScroll'
import { useAppStore, type CloudConfirmation, type Page } from './state/appStore'
import LoginPage from './pages/LoginPage'
import { subscribeSyncNotices, supabase } from './lib/cloudSync2'
import { OLDER_CLOUD_SNAPSHOT_NOTICE, readConflictCopies } from './lib/snapshotSync'
import { readSyncMeta } from './lib/syncMeta'
import { useAndroidShell } from './lib/useAndroidShell'
import { isAndroidRuntime } from './lib/androidRuntime'
import { isDesktopRuntime } from './lib/platformApi'

const PAGE_ORDER: Page[] = ['goals', 'quadrant', 'weekly', 'review', 'mine']

function downloadConflictCopies(): void {
  const copies = readConflictCopies()
  if (!copies) return
  const url = URL.createObjectURL(new Blob([copies], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = '象限-同步冲突副本.json'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function App(): JSX.Element {
  const isDesktop = isDesktopRuntime()
  const android = isAndroidRuntime()
  const [authenticated, setAuthenticated] = useState(isDesktop)
  const [accountError, setAccountError] = useState('')
  const [checkingAccount, setCheckingAccount] = useState(android)
  const [syncConfirmation, setSyncConfirmation] = useState<{ detail: string; target: CloudConfirmation } | null>(null)
  const [syncMessage, setSyncMessage] = useState('')
  useEffect(() => {
    if (isDesktop) return
    let live = true
    let epoch = 0
    let acceptedOwner: string | undefined
    const ownerKey = 'quadrant-android-snapshot-owner'
    const update = (session: Session | null): void => {
      const token = ++epoch
      const owner = session?.user.id
      setAccountError('')
      if (!android || !owner || owner === acceptedOwner) {
        setAuthenticated(Boolean(owner))
        setCheckingAccount(false)
        return
      }
      setAuthenticated(false)
      setCheckingAccount(true)
      void readSyncMeta().then((meta) => {
        if (!live || token !== epoch) return
        const savedOwner = window.localStorage.getItem(ownerKey)
        if ((savedOwner && savedOwner !== owner) || (meta.ownerId && meta.ownerId !== owner)) {
          setAccountError('本机存档属于另一账号。请返回并登录原账号。')
          return
        }
        window.localStorage.setItem(ownerKey, owner)
        acceptedOwner = owner
        setAuthenticated(true)
      }).catch(() => {
        if (live && token === epoch) setAccountError('无法校验本机存档归属。请重新登录。')
      }).finally(() => { if (live && token === epoch) setCheckingAccount(false) })
    }
    void supabase.auth.getSession().then(({ data }) => { if (live && epoch === 0) update(data.session) })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => { if (live) update(session) })
    return () => { live = false; subscription.unsubscribe() }
  }, [android, isDesktop])
  const page = useAppStore((s) => s.page)
  const storageNotice = useAppStore((s) => s.storageNotice)
  const recoveryData = useAppStore((s) => s.recoveryMode ? s.data : null)
  const hasConflictCopies = useAppStore((s) => s.hasConflictCopies)
  const loaded = useAppStore((s) => s.loaded)
  const saveNow = useAppStore((s) => s.saveNow)
  const init = useAppStore((s) => s.init)
  const applyEscalations = useAppStore((s) => s.applyEscalations)
  const syncOnResume = useAppStore((s) => s.syncOnResume)
  const pendingPage = useAppStore((s) => s.pendingPage)
  const resolveLeave = useAppStore((s) => s.resolveLeave)
  useAndroidShell({ authenticated, loaded, syncOnResume, saveNow })

  const prevIndexRef = useRef(0)
  const firstRef = useRef(true)
  const index = PAGE_ORDER.indexOf(page)
  const dir = index >= prevIndexRef.current ? 'up' : 'down'

  useEffect(() => {
    prevIndexRef.current = index
    firstRef.current = false
  }, [index])

  useEffect(() => {
    if (!authenticated) return
    void init()
    const timer = window.setInterval(() => { if (!useAppStore.getState().recoveryMode) applyEscalations() }, 60_000)
    const dispose = installInertialScroll()
    return () => {
      window.clearInterval(timer)
      dispose()
    }
  }, [authenticated, init, applyEscalations])

  useEffect(() => {
    if (!authenticated || isDesktop) return
    // 变更通知只当"该去对账了"的信号：拉不拉由 syncOnResume 里的修订号比对决定，
    // 所以重复通知、乱序通知都不会造成多余写入。deviceId 抑制自己的回环。
    return subscribeSyncNotices((notice) => {
      void (async () => {
        const meta = await readSyncMeta()
        if (notice.deviceId === meta.deviceId) return
        await syncOnResume()
      })()
    })
  }, [authenticated, isDesktop, syncOnResume])

  useEffect(() => {
    if (!authenticated || isDesktop) return
    // 移动端最关键的一条：Safari 冻结后台页面会断开 WebSocket，期间的云端变更
    // 一条都收不到，回到前台必须主动补拉一次。
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') void syncOnResume()
    }
    const onOnline = (): void => void syncOnResume()
    if (!android) document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)
    return () => {
      if (!android) document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
    }
  }, [authenticated, android, isDesktop, syncOnResume])

  useEffect(() => {
    // 保存防抖是 500ms，而浏览器/Electron 关闭页面时不会等定时器。
    const onHide = (): void => { void saveNow().catch(() => undefined) }
    window.addEventListener('pagehide', onHide)
    window.addEventListener('beforeunload', onHide)
    return () => {
      window.removeEventListener('pagehide', onHide)
      window.removeEventListener('beforeunload', onHide)
    }
  }, [saveNow])

  if (checkingAccount) return <main role="status">正在校验本机存档…</main>
  if (accountError) return <main className="storage-notice">
    <p role="alert">{accountError}</p>
    <button type="button" onClick={() => void supabase.auth.signOut({ scope: 'local' })}>返回登录</button>
  </main>
  if (!authenticated) return <LoginPage onLoggedIn={() => { if (!android) setAuthenticated(true) }} />

  if (!loaded) return <main role="status">{storageNotice || '正在读取存档…'}</main>

  return (
    <div className="app">
      {/*
       * 手机底栏 dock 的玻璃层 —— **必须挂在 `.app` 上，不能挂进 `<Sidebar>`**，
       * 且**排在 `<Sidebar>` 之前**（两者都是 z:auto 的已定位兄弟，同层按树序绘制，
       * 材质才会落到底下）。为什么不放进 Sidebar：手机档 `.sidebar` 是
       * `fixed + z-index: 100`，那是一张合成面，会把材质板的背景采样截断在它内部
       * ⇒ chromium 档只剩染色。完整推导与实测数字见 `components/glass/DockGlass.tsx`。
       *
       * 桌面端由 CSS 隐藏（`.gs-layer--dock { display: none }`）。
       */}
      <DockGlass />
      <Sidebar />
      <main className="content">
        {(storageNotice || hasConflictCopies || syncMessage) && (
          <div className="storage-notice">
            {storageNotice && <span role="status">{storageNotice}</span>}
            {storageNotice === OLDER_CLOUD_SNAPSHOT_NOTICE && <button type="button" onClick={() => {
              void useAppStore.getState().inspectCloud('push').then((info) => {
                if (info.confirmation) setSyncConfirmation({ detail: info.detail, target: info.confirmation })
                else setSyncMessage(info.detail)
              })
            }}>查看同步选项</button>}
            {syncMessage && <span role="status">{syncMessage}</span>}
            {hasConflictCopies && (
              <button type="button" onClick={downloadConflictCopies}>下载本地冲突副本</button>
            )}
          </div>
        )}
        {recoveryData ? (
          <details className="storage-notice" open>
            <summary>可读存档内容</summary>
            <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              {JSON.stringify(recoveryData, null, 2)}
            </pre>
          </details>
        ) : (
          <div
            className={`page-switch${page === 'mine' ? ' page-switch--mine' : ''}${firstRef.current ? '' : ` page-switch-${dir}`}`}
            key={page}
          >
            {page === 'goals' && <GoalsPage />}
            {page === 'quadrant' && <QuadrantPage />}
            {page === 'weekly' && <WeeklyPage />}
            {page === 'review' && <ReviewPage />}
            {page === 'mine' && <MinePage />}
          </div>
        )}
      </main>
      {syncConfirmation && <ConfirmDialog message="上传本机计划表和数据？" detail={`${syncConfirmation.detail}\n旧云端快照将作为本地冲突副本保留。`}
        warning onCancel={() => setSyncConfirmation(null)} onConfirm={() => {
          void useAppStore.getState().pushToCloud(syncConfirmation.target).then((result) => setSyncMessage(result.message))
        }} />}
      {pendingPage && (
        <LeaveConfirmDialog
          onResolve={(action) => resolveLeave(action)}
          onCancel={() => resolveLeave('cancel')}
        />
      )}
    </div>
  )
}
