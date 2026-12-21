import { defineConfig } from '@playwright/test'

// Cesium needs WebGL; in headless CI that comes from SwiftShader.
export default defineConfig({
  // keep unit tests (vitest) and e2e tests (playwright) apart

  testDir: 'e2e',
  timeout: 120_000,
  use: {
    baseURL: 'http://localhost:5173',
    viewport: { width: 1400, height: 850 },
    launchOptions: {
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
      executablePath: process.env.CHROMIUM_PATH || undefined,
    },
  },
  webServer: [
    {
      command: 'npm run dev -- --port 5173 --strictPort',
      url: 'http://localhost:5173',
      reuseExistingServer: true,
    },
    {
      // API with its own throw-away data folder; PYTHON can point at a virtualenv.
      command: `cd ../../services/api && NH_DATA_DIR=$(mktemp -d) \${PYTHON:-python} -m uvicorn app.main:app --port 8000`,
      url: 'http://localhost:8000/api/health',
      reuseExistingServer: true,
    },
  ],
})
