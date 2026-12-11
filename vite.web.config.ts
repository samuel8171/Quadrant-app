import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolveCloudEnvironment } from './src/shared/cloudEnvironment'

export default defineConfig(({ mode }) => ({
  root: 'src/renderer',
  base: './',
  plugins: [
    react(),
    {
      name: 'android-native-viewport-insets',
      transformIndexHtml(html) {
        // The Android shell sizes its WebView inside the system bars.
        return mode === 'android' ? html.replace(', viewport-fit=cover"', '"') : html
      }
    },
    {
      name: 'validate-supabase-environment',
      configResolved({ env }) {
        resolveCloudEnvironment(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY)
      }
    }
  ],
  build: {
    outDir: '../../dist-web',
    emptyOutDir: true,
    rollupOptions: mode === 'android' ? {
      output: {
        // Android asset packaging expands and renames .gz files.
        // The OCR worker needs the original compressed bytes at the bundled URL.
        assetFileNames: (asset) => (asset.names ?? [asset.name]).some((name) => name?.endsWith('.traineddata.gz'))
          ? 'assets/[name]-[hash][extname].bin'
          : 'assets/[name]-[hash][extname]'
      }
    } : undefined
  }
}))
