import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// In dev, the browser talks ONLY to Vite (localhost:5173). Vite forwards any
// /api/* request to FastAPI. Benefits:
//   * The frontend code uses relative URLs ("/api/scorecard") everywhere, which
//     also work unchanged in production where FastAPI serves the built app.
//   * No CORS headaches in dev, because the browser sees a single origin.
// VITE_API_PROXY is set by docker-compose (http://api:8000); default for
// running `npm run dev` directly on your machine.
const apiTarget = process.env.VITE_API_PROXY || 'http://localhost:8000'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: { '/api': { target: apiTarget, changeOrigin: true } },
    // Docker Desktop on Mac/Windows doesn't forward file-change events into
    // containers; polling makes hot reload work there.
    watch: { usePolling: process.env.CHOKIDAR_USEPOLLING === 'true' },
  },
  build: {
    // react-pdf (~1.2 MB) is lazy-loaded only when exporting, so its size
    // doesn't affect page load; raise the warning limit accordingly.
    chunkSizeWarningLimit: 1300,
    // Split big, rarely-changing libraries into their own files. Browsers cache
    // them separately, so deploying an app change doesn't force users to
    // re-download all of React + Recharts.
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/recharts') || id.includes('node_modules/d3-')) return 'charts'
          if (id.includes('node_modules/react')) return 'react'
        },
      },
    },
  },
})
