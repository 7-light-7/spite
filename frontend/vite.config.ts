import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Forward /api/* to the FastAPI dev server, stripping the prefix
    // (e.g. /api/healthz -> http://localhost:8000/healthz)
    proxy: {
      '/api': {
        // compose.dev.yaml points this at the backend container
        target: process.env.API_TARGET ?? 'http://localhost:8000',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
})
