import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Relative asset paths so the same build works at sketcheaze.com/ and at /sketch/ on the Clipeazy domain.
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { proxy: { '/api': 'http://localhost:3000' } },
  build: { chunkSizeWarningLimit: 1500 },
})
