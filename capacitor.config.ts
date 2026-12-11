import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'app.quadrant.android',
  appName: '象限',
  webDir: 'dist-android-web',
  android: {
    backgroundColor: '#0f1115'
  },
  plugins: {
    SystemBars: { insetsHandling: 'native', style: 'DARK' },
    LocalNotifications: { smallIcon: 'ic_stat_quadrant', iconColor: '#4da3ff' }
  }
}

export default config
