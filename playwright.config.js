export default {
  testDir: './tests',
  testMatch: /.*\.spec\.js/,
  timeout: 180000,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4192',
    headless: true,
    viewport: { width: 1440, height: 900 },
    launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
  },
  webServer: { command: 'python3 -m http.server 4192 --bind 127.0.0.1', url: 'http://127.0.0.1:4192', reuseExistingServer: true },
};
