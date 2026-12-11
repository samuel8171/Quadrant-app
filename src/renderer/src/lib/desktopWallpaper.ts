import { isDesktopRuntime } from './platformApi'

const STORAGE_KEY = 'quadrant-experimental-wallpaper-v1'
const JPEG_PREFIX = 'data:image/jpeg;base64,'
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_FILE_BYTES = 20 * 1024 * 1024
const MAX_IMAGE_EDGE = 2048
const FROSTED_IMAGE_EDGE = 320

interface Wallpaper {
  image: string
  frosted?: string
}

export function hasDesktopWallpaper(): boolean {
  return document.documentElement.hasAttribute('data-desktop-wallpaper')
}

export function supportsDesktopWallpaper(): boolean {
  return isDesktopRuntime() || document.documentElement.hasAttribute('data-android-tablet')
}

function applyWallpaper(wallpaper: Wallpaper): void {
  const root = document.documentElement
  const enabled = wallpaper.image.startsWith(JPEG_PREFIX)
  root.toggleAttribute('data-page-glass', enabled)
  if (enabled) {
    root.style.setProperty('--desktop-wallpaper', `url(${JSON.stringify(wallpaper.image)})`)
    root.setAttribute('data-desktop-wallpaper', '')
  } else {
    root.style.removeProperty('--desktop-wallpaper')
    root.removeAttribute('data-desktop-wallpaper')
  }
  if (enabled && wallpaper.frosted?.startsWith(JPEG_PREFIX)) {
    root.style.setProperty('--desktop-wallpaper-frosted', `url(${JSON.stringify(wallpaper.frosted)})`)
    root.setAttribute('data-desktop-wallpaper-frosted', '')
  } else {
    root.style.removeProperty('--desktop-wallpaper-frosted')
    root.removeAttribute('data-desktop-wallpaper-frosted')
  }
}

export function restoreDesktopWallpaper(): void {
  if (!supportsDesktopWallpaper()) return
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (!saved) return
    if (saved.startsWith(JPEG_PREFIX)) {
      applyWallpaper({ image: saved })
      return
    }
    const parsed: Partial<Wallpaper> | null = JSON.parse(saved)
    if (typeof parsed?.image === 'string') {
      applyWallpaper({
        image: parsed.image,
        frosted: typeof parsed.frosted === 'string' ? parsed.frosted : undefined
      })
    }
  } catch {
    // An unavailable settings store should still allow the application to start.
  }
}

export function clearDesktopWallpaper(): void {
  localStorage.removeItem(STORAGE_KEY)
  applyWallpaper({ image: '' })
}

function wallpaperTexture(bitmap: ImageBitmap, maxEdge: number, blur: number): string {
  const ratio = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * ratio))
  canvas.height = Math.max(1, Math.round(bitmap.height * ratio))
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) throw new Error('图片无法处理，请重试。')

  context.fillStyle = '#0f1115'
  context.fillRect(0, 0, canvas.width, canvas.height)
  if (blur) context.filter = `blur(${blur}px)`
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.85)
}

export async function setDesktopWallpaper(file: File): Promise<void> {
  if (!IMAGE_TYPES.includes(file.type)) throw new Error('请选择 JPG、PNG 或 WebP 图片。')
  if (file.size > MAX_FILE_BYTES) throw new Error('请选择 20 MB 以内的图片。')

  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('图片无法读取，请换一张。')
  })
  try {
    const wallpaper = {
      image: wallpaperTexture(bitmap, MAX_IMAGE_EDGE, 0),
      frosted: wallpaperTexture(bitmap, FROSTED_IMAGE_EDGE, 2)
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(wallpaper))
    } catch {
      throw new Error('背景保存失败，请试用尺寸较小的图片。')
    }
    applyWallpaper(wallpaper)
  } finally {
    bitmap.close()
  }
}
