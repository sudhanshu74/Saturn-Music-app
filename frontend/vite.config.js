import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const origin = env.VITE_API_URL?.trim().replace(/\/+$/, '')
  if ((process.env.VERCEL && !origin) || (origin && new URL(origin).origin !== origin) ||
      (process.env.VERCEL && !origin.startsWith('https://'))) {
    throw new Error('Set VITE_API_URL to the Render HTTPS origin without /api, then rebuild.')
  }
  return {
    plugins: [react()],
    server: { proxy: { '/api': { target: origin || 'http://localhost:5000', changeOrigin: true } } },
  }
})
