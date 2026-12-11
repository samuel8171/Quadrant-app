import { describe, expect, it, vi } from 'vitest'
import { isAndroidRuntime, isAndroidTablet } from '../src/renderer/src/lib/androidRuntime'
import { getPlatformApi, isDesktopRuntime } from '../src/renderer/src/lib/platformApi'

const native = vi.hoisted(() => ({
  isNativePlatform: vi.fn(),
  getPlatform: vi.fn(),
  getSmallestWidth: vi.fn()
}))

vi.mock('@capacitor/core', () => ({
  Capacitor: native,
  registerPlugin: () => ({ getSmallestWidth: native.getSmallestWidth })
}))

describe('Android renderer selection', () => {
  it('leaves ordinary browsers on their existing visual path', async () => {
    native.isNativePlatform.mockReturnValue(false)
    native.getPlatform.mockReturnValue('web')
    native.getSmallestWidth.mockClear()

    expect(isAndroidRuntime()).toBe(false)
    expect(await isAndroidTablet(900)).toBe(false)
    expect(native.getSmallestWidth).not.toHaveBeenCalled()
  })

  it('uses the Android device width even in a narrow tablet window or a wide phone window', async () => {
    native.isNativePlatform.mockReturnValue(true)
    native.getPlatform.mockReturnValue('android')
    native.getSmallestWidth.mockResolvedValueOnce({ smallestWidthDp: 600 })
    native.getSmallestWidth.mockResolvedValueOnce({ smallestWidthDp: 599 })

    expect(isAndroidRuntime()).toBe(true)
    expect(await isAndroidTablet(440)).toBe(true)
    expect(await isAndroidTablet(900)).toBe(false)
  })

  it('uses the shorter display dimension if the native bridge is unavailable', async () => {
    native.isNativePlatform.mockReturnValue(true)
    native.getPlatform.mockReturnValue('android')
    native.getSmallestWidth.mockRejectedValue(new Error('bridge unavailable'))

    expect(await isAndroidTablet(393)).toBe(false)
    expect(await isAndroidTablet(800)).toBe(true)
  })

  it('keeps the web snapshot and automatic sync path when Android uses the desktop appearance', async () => {
    native.isNativePlatform.mockReturnValue(true)
    native.getPlatform.mockReturnValue('android')
    native.getSmallestWidth.mockResolvedValue({ smallestWidthDp: 800 })
    vi.stubGlobal('window', { Capacitor: native, localStorage: { getItem: () => null, setItem: () => {} } })
    try {
      expect(await isAndroidTablet(800)).toBe(true)
      expect(isDesktopRuntime()).toBe(false)
      expect(getPlatformApi().commitWebSnapshot).toBeTypeOf('function')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
