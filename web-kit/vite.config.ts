import { defineConfig } from 'vite'
import { networkPlugin } from './vite.network.ts'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react(), networkPlugin()],
  resolve: { alias: { '@dr/shared': decodeURIComponent(new URL('./src/network/shared/index.ts', import.meta.url).pathname) } },
  server: { host: '127.0.0.1', port: 5310, strictPort: true },
})
