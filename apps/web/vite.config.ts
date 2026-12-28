import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { viteStaticCopy } from 'vite-plugin-static-copy'

const cesiumSource = 'node_modules/cesium/Build/Cesium'
// Cesium loads its workers, assets and widget CSS at runtime from this folder (see main.tsx).
const cesiumBaseUrl = 'cesium'

export default defineConfig({
  resolve: {
    alias: [
      // Cesium's ready-made release build. The default entry point is the source with debug
      // checks on every math call, which makes the map noticeably slower.
      { find: /^cesium$/, replacement: fileURLToPath(new URL(`${cesiumSource}/index.js`, import.meta.url)) },
    ],
  },
  plugins: [
    react(),
    viteStaticCopy({
      targets: [
        {
          src: `${cesiumSource}/{ThirdParty,Workers,Assets,Widgets}/**/*`,
          dest: cesiumBaseUrl,
          // strip node_modules/cesium/Build/Cesium so files land in /cesium/Assets/...
          rename: { stripBase: 4 },
        },
      ],
    }),
  ],
  test: {
    include: ['src/**/*.test.ts'],
  },
  server: {
    proxy: {
      // FastAPI backend during development
      '/api': 'http://localhost:8000',
      '/files': 'http://localhost:8000',
    },
  },
})
