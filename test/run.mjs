import { _electron } from 'playwright-core';
import fs from 'node:fs';
const home = process.env.DRIVE_RECORDER_HOME ||= '/tmp/drhome';
fs.mkdirSync('/tmp/shots', { recursive: true });
export async function launch(args = []) {
  const app = await _electron.launch({ args: ['.', '--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', `--user-data-dir=${home}/ud`, ...args], env: { ...process.env, DRIVE_RECORDER_HOME: home } });
  const page = await app.firstWindow();
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && !/GPU stall|Security/.test(m.text()) && console.log('  [page]', m.text().slice(0, 300)));
  page.on('pageerror', (e) => console.log('  [pageerror]', e.message));
  await page.waitForFunction(() => window.__app);
  return { app, page };
}
export const shot = (page, n) => page.screenshot({ path: `/tmp/shots/${n}.png` });
export async function fakePad(page) {
  await page.evaluate(() => {
    const b = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
    window.padState = { id: 'Xbox 360 Controller (XInput STANDARD GAMEPAD)', connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: b };
    navigator.getGamepads = () => [window.padState];
    window.setPad = (o) => {
      if (o.steer !== undefined) padState.axes[0] = o.steer;
      for (const [k, i] of [['a', 0], ['b', 1], ['lt', 6], ['rt', 7]]) if (o[k] !== undefined) padState.buttons[i] = { value: o[k], pressed: o[k] > 0.1 };
    };
  });
}
export async function driveABit(page) {
  const go = async (o, ms) => { await page.evaluate((x) => setPad(x), o); await page.waitForTimeout(ms); };
  await go({ rt: 1 }, 4000); await go({ steer: 0.7 }, 2500); await go({ a: 1 }, 1200);
  await shot(page, 'drive-slide');
  await go({ a: 0, steer: -0.6 }, 2500); await go({ rt: 0, lt: 1, steer: 0 }, 2500); await go({ lt: 0 }, 500);
}
