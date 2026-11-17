import { defineConfig } from 'vite'
import preact from '@preact/preset-vite'

// Web build. Served by the companion server in production; `npm run dev` for local work.
export default defineConfig({
  plugins: [preact()],
  base: './',
  define: { __TIZEN__: 'false' },
  server: { port: 5173, host: true },
  build: { outDir: 'dist', target: 'es2020' },
})
