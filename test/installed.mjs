// On Windows, after the setup has run: opens the installed app, drives the sample car, adds the plugin and brings the drive into Blender.
// node test/installed.mjs [blender.exe]
import { _electron } from 'playwright-core';
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakePad } from './run.mjs';

const blender = process.argv[2];
const programs = path.join(process.env.LOCALAPPDATA, 'Programs');
const exe = fs.readdirSync(programs).map((d) => path.join(programs, d, 'EasyToAnimate.exe')).find((f) => fs.existsSync(f));
assert(exe, 'the app is not installed');
for (const f of ['LICENSE.txt', 'THIRD-PARTY-NOTICES.txt', 'LICENSES.chromium.html']) assert(fs.existsSync(path.join(path.dirname(exe), f)), `${f} is missing`);
const desktop = execFileSync('powershell', ['-NoProfile', '-Command', '[Environment]::GetFolderPath("Desktop")'], { encoding: 'utf8' }).trim();
assert(fs.existsSync(path.join(desktop, 'EasyToAnimate.lnk')), 'no shortcut on the desktop');
console.log('installed in', path.dirname(exe));

fs.mkdirSync('shots', { recursive: true });
const app = await _electron.launch({ executablePath: exe, args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
let code;
try {
  const page = await app.firstWindow();
  page.on('pageerror', (e) => console.log('[page]', e.message));
  await page.waitForFunction(() => window.__app);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'shots/start.png' });
  if (blender) {
    await page.click('#addon');
    await page.waitForFunction(() => /^Done|not installed|could not/.test(document.querySelector('#toast').textContent), null, { timeout: 180000 });
    const said = await page.textContent('#toast');
    await page.screenshot({ path: 'shots/plugin.png' });
    assert.match(said, /^Done/);
    console.log('plugin added from the app');
  }
  await page.click('#sample');
  await page.waitForTimeout(1000);
  await fakePad(page);
  await page.click('#go');
  await page.waitForTimeout(800);
  await page.evaluate(() => setPad({ rt: 1 }));
  await page.waitForTimeout(4000);
  await page.evaluate(() => setPad({ steer: 0.6 }));
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'shots/drive.png' });
  await page.evaluate(() => setPad({ b: 1 }));
  await page.waitForTimeout(1500);
  await page.click('#send');
  await page.waitForFunction(() => document.querySelector('#code').textContent.trim(), null, { timeout: 60000 });
  code = (await page.textContent('#code')).trim();
  await page.screenshot({ path: 'shots/code.png' });
  console.log('recorded a drive, code', code);
} finally { await app.close(); }

if (blender) {
  const py = path.join(os.tmpdir(), 'bring.py');
  fs.writeFileSync(py, `import bpy
bpy.context.window_manager.drive_recorder_code = ${JSON.stringify(code)}
assert bpy.ops.drive_recorder.bring() == {"FINISHED"}
moving = [o.name for o in bpy.data.objects if o.animation_data and o.animation_data.action]
print("ANIMATED", len(moving), moving[:8], "frames", bpy.context.scene.frame_start, bpy.context.scene.frame_end)
assert len(moving) >= 5
`);
  const out = execFileSync(blender, ['--background', '--python-exit-code', '1', '--python', py], { encoding: 'utf8', timeout: 180000 });
  console.log(out.split('\n').find((l) => l.startsWith('ANIMATED')));
  assert.match(out, /ANIMATED/);
}
console.log('the installed app works');
