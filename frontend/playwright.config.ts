import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end contra el **servidor único real**: el mismo proceso Python que
 * sirve la API y el SPA compilado. Sin mocks: si algo no existe de verdad, la
 * prueba falla.
 *
 *   cd frontend && npm run e2e          # arranca el servidor y recorre la consola
 *
 * El recorrido no aplica políticas ni requiere privilegios: cubre hasta donde el
 * operador llega con un helper no instalado, que es el estado real de una máquina
 * de desarrollo.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.AIGATE_E2E_BASE_URL ?? 'http://127.0.0.1:8507',
    trace: 'retain-on-failure',
    video: 'off',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: process.env.AIGATE_E2E_BASE_URL
    ? undefined
    : {
        command: '../.venv/bin/python -m aigate.api --port 8507',
        cwd: '..',
        url: 'http://127.0.0.1:8507/api/v1/system/health',
        reuseExistingServer: !process.env.CI,
        timeout: 60_000,
      },
});
