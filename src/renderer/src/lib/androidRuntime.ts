import { Capacitor, registerPlugin } from '@capacitor/core'

const TABLET_SMALLEST_WIDTH_DP = 600

const AndroidDevice = registerPlugin<{
  getSmallestWidth(): Promise<{ smallestWidthDp: number }>
}>('QuadrantDevice')

export function isAndroidRuntime(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
}

export async function isAndroidTablet(fallbackWidthDp: number): Promise<boolean> {
  if (!isAndroidRuntime()) return false
  try {
    const { smallestWidthDp } = await AndroidDevice.getSmallestWidth()
    if (Number.isFinite(smallestWidthDp) && smallestWidthDp > 0) {
      return smallestWidthDp >= TABLET_SMALLEST_WIDTH_DP
    }
  } catch {
    // The display size still lets the renderer start if the plugin is unavailable.
  }
  return fallbackWidthDp >= TABLET_SMALLEST_WIDTH_DP
}
