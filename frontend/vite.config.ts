import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/zrender/')) return 'render'
          if (id.includes('/node_modules/echarts/')) return 'echarts'
        },
      },
    },
  },
  server: { proxy: { '/api': 'http://127.0.0.1:8002' } },
  preview: { proxy: { '/api': 'http://127.0.0.1:8002' } },
})
