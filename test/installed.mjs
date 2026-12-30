// On Windows, after the setup has run: opens the installed app, drives the sample car, adds the plugin and brings the drive into Blender.
// node test/installed.mjs [blender.exe]
import { chromium } from 'playwright-core';
import assert from 'node:assert';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakePad } from './run.mjs';

delete process.env.DRIVE_RECORDER_HOME; // run.mjs sets it for the other tests
const blender = process.argv[2];
const programs = path.join(process.env.LOCALAPPDATA, 'Programs');
const exe = fs.readdirSync(programs).map((d) => path.join(programs, d, 'EasyToAnimate.exe')).find((f) => fs.existsSync(f));
assert(exe, 'the app is not installed');
for (const f of ['LICENSE.txt', 'THIRD-PARTY-NOTICES.txt', 'LICENSES.chromium.html']) assert(fs.existsSync(path.join(path.dirname(exe), f)), `${f} is missing`);
const desktop = execFileSync('powershell', ['-NoProfile', '-Command', '[Environment]::GetFolderPath("Desktop")'], { encoding: 'utf8' }).trim();
assert(fs.existsSync(path.join(desktop, 'EasyToAnimate.lnk')), 'no shortcut on the desktop');
console.log('installed in', path.dirname(exe));

fs.mkdirSync('shots', { recursive: true });
// A normal start, like a double-click on the shortcut.
const powershell = (c) => execFileSync('powershell', ['-NoProfile', '-Command', c], { encoding: 'utf8' }).trim();
const plain = spawn(exe, [], { stdio: 'ignore' });
let title = '';
for (let i = 0; i < 30 && !title; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  title = powershell('(Get-Process EasyToAnimate -ErrorAction SilentlyContinue | Where-Object MainWindowTitle | Select-Object -First 1).MainWindowTitle');
}
powershell(`Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object System.Drawing.Bitmap $b.Width, $b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen(0, 0, 0, 0, $i.Size); $i.Save("$PWD\\shots\\desktop.png")`);
console.log('window title:', title || 'none', 'exit code:', plain.exitCode);
if (title !== 'EasyToAnimate') console.log(powershell(`Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes; Get-Process EasyToAnimate | Where-Object MainWindowTitle | ForEach-Object { [System.Windows.Automation.AutomationElement]::FromHandle($_.MainWindowHandle).FindAll('Descendants', [System.Windows.Automation.Condition]::TrueCondition) | ForEach-Object { $_.Current.Name } }`));
assert.equal(title, 'EasyToAnimate');
powershell('Get-Process EasyToAnimate | Where-Object MainWindowTitle | ForEach-Object { $_.CloseMainWindow() }');
for (let i = 0; i < 20 && plain.exitCode === null; i++) await new Promise((r) => setTimeout(r, 500));
assert.equal(plain.exitCode, 0, 'the app did not close');
console.log('opens and closes');

// Once more, this time with a way for the test to press its buttons.
const child = spawn(exe, ['--remote-debugging-port=9333', `--user-data-dir=${path.join(os.tmpdir(), 'eta-test')}`, '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'], { stdio: 'inherit' });
let app;
for (let i = 0; !app; i++) {
  try { app = await chromium.connectOverCDP('http://127.0.0.1:9333', { timeout: 5000 }); } catch (e) { if (i > 30) throw e; await new Promise((r) => setTimeout(r, 1000)); }
}
let code;
try {
  const page = app.contexts()[0].pages()[0] || await app.contexts()[0].waitForEvent('page');
  page.on('pageerror', (e) => console.log('[page]', e.message));
  await page.waitForFunction(() => window.__app);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'shots/start.png' });
  if (blender) {
    await page.click('#addon');
    await page.waitForFunction(() => /^Done|not installed|could not/.test(document.querySelector('#toast').textContent), null, { timeout: 330000 }); // the first start of Blender is slow here, and the app allows 5 minutes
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
} finally { await app.close(); child.kill(); }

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
