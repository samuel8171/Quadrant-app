import { app, BrowserWindow, ipcMain, Menu, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import path from 'node:path'
import type { AppData, ReviewExport, SyncMeta } from '../shared/types'
import { flushPendingWrites, loadData, loadSnapshot, saveData } from './dataStore'
import { loadSyncMeta, saveSyncMeta } from './syncStore'
import { listReviews, openReview, saveReview } from './review'
import { deletePhoto, loadPhoto, savePhoto } from './photoStore'

/** 退出前等待最后一批写入的上限；超过则直接退出，不能卡住用户关窗口。 */
const QUIT_FLUSH_TIMEOUT_MS = 3000
const customTitleBar = process.platform === 'win32'

function windowForControls(event: IpcMainEvent | IpcMainInvokeEvent): BrowserWindow | null {
  if (event.senderFrame?.parent !== null) return null
  return BrowserWindow.fromWebContents(event.sender)
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    title: '象限',
    frame: !customTitleBar,
    backgroundColor: '#0F1115',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  if (customTitleBar) {
    const reportWindowState = (): void => {
      win.webContents.send('window:maximized', win.isMaximized())
    }
    win.on('maximize', reportWindowState)
    win.on('unmaximize', reportWindowState)
    win.on('restore', reportWindowState)
  }

  if (process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  if (customTitleBar) {
    ipcMain.handle('window:is-maximized', (event) => windowForControls(event)?.isMaximized() ?? false)
    ipcMain.on('window:control', (event, control: unknown) => {
      const window = windowForControls(event)
      if (!window) return

      switch (control) {
        case 'minimize':
          window.minimize()
          break
        case 'toggle-maximize':
          if (window.isMaximized()) window.unmaximize()
          else window.maximize()
          break
        case 'close':
          window.close()
          break
      }
    })
  }
  ipcMain.handle('data:snapshot', () => loadSnapshot())
  ipcMain.handle('data:load', () => loadData())
  ipcMain.handle('data:save', (_event, data: AppData) => saveData(data))
  ipcMain.handle('sync:load', () => loadSyncMeta())
  ipcMain.handle('sync:save', (_event, meta: SyncMeta) => saveSyncMeta(meta))
  ipcMain.handle('review:save', (_event, payload: ReviewExport) => saveReview(payload))
  ipcMain.handle('review:list', () => listReviews())
  ipcMain.handle('review:open', (_event, filePath: string) => openReview(filePath))
  ipcMain.handle('photo:save', (_event, id: string, dataUrl: string) => savePhoto(id, dataUrl))
  ipcMain.handle('photo:load', (_event, id: string) => loadPhoto(id))
  ipcMain.handle('photo:delete', (_event, id: string) => deletePhoto(id))
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

let quitting = false
app.on('before-quit', (event) => {
  if (quitting) return
  // 窗口销毁时渲染进程可能刚发出最后一次 `data:save`，这里等它落盘再退。
  // 只拦一次，超时放行，避免写入异常时关不掉窗口。
  event.preventDefault()
  quitting = true
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, QUIT_FLUSH_TIMEOUT_MS))
  void Promise.race([flushPendingWrites(), timeout]).finally(() => app.quit())
})
