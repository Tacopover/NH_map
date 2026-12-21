// Starts the API for the browser tests with a throw-away data folder. Works on Windows,
// macOS and Linux. Python: $PYTHON, else services/api/.venv, else python on the PATH.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const apiDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../services/api')
const windows = process.platform === 'win32'
const venvPython = join(apiDir, '.venv', windows ? 'Scripts/python.exe' : 'bin/python')
const python = process.env.PYTHON || (existsSync(venvPython) ? venvPython : windows ? 'python' : 'python3')

// One fixed folder, emptied at each start: Playwright kills this script when the tests end,
// so there is no reliable moment to clean up afterwards.
function freshDataDir() {
  const dir = join(tmpdir(), 'nh-map-e2e')
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
    mkdirSync(dir)
    return dir
  } catch {
    return mkdtempSync(join(tmpdir(), 'nh-map-e2e-')) // still locked by an old run (Windows)
  }
}
const dataDir = freshDataDir()
const api = spawn(python, ['-m', 'uvicorn', 'app.main:app', '--port', '8000'], {
  cwd: apiDir,
  env: { ...process.env, NH_DATA_DIR: dataDir },
  stdio: 'inherit',
})

api.on('error', (err) => {
  console.error(`Could not start the API with "${python}": ${err.message}`)
  process.exit(1)
})
api.on('exit', (code) => process.exit(code ?? 0))
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => api.kill(signal))
