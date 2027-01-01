import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'path'

// https://vite.dev/config/
export default defineConfig({
  root: path.resolve(__dirname),
  // The Pages deploy workflow sets VITE_BASE_PATH=/FLARE/app/
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@flare/core': path.resolve(__dirname, '../packages/core/src/index.ts')
    }
  },
  server: {
    port: 5173
  },
  build: {
    rollupOptions: {
      output: {
        // Libraries apart from the app: no chunk is large, and they stay cached across releases.
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react';
          if (/node_modules\/(reactflow|@reactflow|dagre|graphlib|lodash|d3-[a-z]+)\//.test(id)) return 'graph';
          if (/node_modules\/(marked|dompurify)\//.test(id)) return 'markdown';
          return undefined;
        }
      }
    }
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // Only collect Vitest unit tests; Playwright specs live in tests/e2e
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    exclude: ['tests/**', 'node_modules/**', 'dist/**']
  }
})
