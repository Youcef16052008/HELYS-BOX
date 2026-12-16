import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: './',
  server: {
    host: '0.0.0.0',
    port: Number(process.env.PORT) || 3000,
    strictPort: true,
    allowedHosts: true,
    hmr: process.env.DISABLE_HMR === 'true' ? false : undefined,
    headers: {
      'Cache-Control': 'no-store',
    },
  },
  preview: {
    host: '0.0.0.0',
    port: Number(process.env.PORT) || 3000,
  },
  /* Chrome 108 = Electron 22 = Windows 7 SP1, 8, 8.1, 10, 11 */
  build: {
    target: 'chrome108',
    cssTarget: 'chrome108',
    outDir: 'dist',
    emptyOutDir: true,
  },
})
