import { defineConfig } from '@playwright/test';
const remote = process.env.WEBHAND_TEST_URL;
export default defineConfig({
  testDir: 'tests',
  workers: 1,
  timeout: 120000,
  use: {
    baseURL: remote || 'http://127.0.0.1:4818/',
    viewport: { width: 1366, height: 800 },
    launchOptions: {
      executablePath: process.env.WEBHAND_CHROMIUM || undefined,
      args: [
        '--enable-unsafe-swiftshader',
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        '--mute-audio',
      ],
    },
  },
  webServer: remote
    ? undefined
    : { command: 'npm run preview -- --host 127.0.0.1 --port 4818 --strictPort', port: 4818 },
});
