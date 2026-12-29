const { app, BrowserWindow, clipboard, dialog, ipcMain, shell } = require('electron');
const { spawn, execFile } = require('node:child_process');
const { randomInt } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { unzipSync } = require('fflate');

// The folder the app and the Blender add-on share.
const HOME = process.env.DRIVE_RECORDER_HOME || path.join(os.homedir(), 'DriveRecorder'); // the name from before EasyToAnimate, so that earlier drives stay
const TAKES = path.join(HOME, 'takes');
const OUTBOX = path.join(HOME, 'from-blender');
const SCRIPTS = path.join(__dirname, 'blender').replace('app.asar', 'app.asar.unpacked');
const MODELS = ['glb', 'gltf', 'fbx', 'obj', 'blend'];
const SIDE = /\.(bin|mtl|png|jpe?g|tga|bmp|webp|gif)$/i;
const LIMIT = 1024 * 1024 * 1024;

// Blender from the Microsoft Store starts this app inside its own box, where the usual settings folder is another one.
if (process.platform === 'win32') {
  const was = path.join(app.getPath('userData'), 'Local State'), now = path.join(HOME, 'app'); // it holds the key of the sign-in
  try { if (!fs.existsSync(path.join(now, 'Local State')) && fs.existsSync(was)) { fs.mkdirSync(now, { recursive: true }); fs.copyFileSync(was, path.join(now, 'Local State')); } } catch (e) { console.error(e); }
  app.setPath('userData', now);
}
app.commandLine.appendSwitch('disable-component-update');
// Where accounts and published drives live. Without this file the app works on this computer only.
const SERVICE = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'dist', 'service.json'), 'utf8')); } catch { return null; } })();
let online = null;
let win = null;
let pending = null;
const readJSON = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const writeJSON = (p, v) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(`${p}.tmp`, JSON.stringify(v));
  fs.renameSync(`${p}.tmp`, p);
};
const ext = (p) => path.extname(p).slice(1).toLowerCase();
const jobArg = (argv) => {
  const get = (k) => argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) || null;
  const job = { car: get('car'), scene: get('scene') };
  return job.car || job.scene ? job : null;
};

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_e, argv) => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    const job = jobArg(argv);
    if (job) win.webContents.send('open', job);
  });
  app.whenReady().then(() => {
    writeJSON(path.join(HOME, 'app.json'), { exe: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath, args: app.isPackaged ? [] : [app.getAppPath()] });
    online = require('./online.js')(SERVICE, HOME, (percent) => win?.webContents.send('progress', percent));
    pending = jobArg(process.argv);
    win = new BrowserWindow({
      width: 1360, height: 820, minWidth: 900, minHeight: 600, backgroundColor: '#cfd8dd', title: 'EasyToAnimate',
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
    });
    win.removeMenu();
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.loadFile(path.join(__dirname, 'dist', 'index.html'));
  });
  app.on('window-all-closed', () => app.quit());
}

ipcMain.on('ready', () => { if (pending) win.webContents.send('open', pending); pending = null; });

// Finding Blender -------------------------------------------------------------
const settingsFile = () => path.join(HOME, 'settings.json');
// Windows does not let other programs start the files of a Store app. It has a door of its own: an alias that starts the launcher.
const fromStore = (exe) => /\\WindowsApps\\/i.test(exe || '');
function storeBlender() {
  if (process.platform !== 'win32' || !process.env.LOCALAPPDATA) return null;
  const dir = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps');
  try { return fs.readdirSync(dir).includes('blender-launcher.exe') ? path.join(dir, 'blender-launcher.exe') : null; } catch { return null; }
}
function findBlender() {
  const seen = [readJSON(path.join(HOME, 'blender.json'))?.exe, readJSON(settingsFile())?.blender];
  if (process.platform === 'win32') {
    const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')].filter(Boolean);
    for (const r of roots) {
      const base = path.join(r, 'Blender Foundation');
      let dirs = [];
      try { dirs = fs.readdirSync(base); } catch { /* not installed there */ }
      dirs.sort((a, b) => parseFloat(b.replace(/[^\d.]/g, '') || 0) - parseFloat(a.replace(/[^\d.]/g, '') || 0));
      seen.push(...dirs.map((d) => path.join(base, d, 'blender.exe')));
      seen.push(path.join(r, 'Steam', 'steamapps', 'common', 'Blender', 'blender.exe'));
    }
  }
  for (const p of seen) {
    if (fromStore(p)) return storeBlender() || p; // without its alias it can't be started, and the message says so
    else if (p && fs.existsSync(p)) return p;
  }
  return storeBlender();
}
async function needBlender() {
  const found = findBlender();
  if (found) return found;
  const r = await dialog.showOpenDialog(win, {
    title: 'Where is Blender?', properties: ['openFile'],
    filters: process.platform === 'win32' ? [{ name: 'blender.exe', extensions: ['exe'] }] : [],
  });
  if (r.canceled) throw new Error('Blender was not found, so this could not be done.');
  writeJSON(settingsFile(), { ...readJSON(settingsFile()), blender: r.filePaths[0] });
  return r.filePaths[0];
}
const run = (exe, args) => new Promise((done, fail) => {
  execFile(exe, args, { timeout: 300000, maxBuffer: 64e6, windowsHide: true }, (e, out, err) => (e ? fail(Object.assign(e, { out: `${out}\n${err}` })) : done(out)));
});

// Reading models ----------------------------------------------------------------
function pick(names) {
  for (const e of MODELS) {
    const c = names.filter((n) => ext(n) === e && !/__MACOSX/.test(n));
    if (c.length) return c.sort((a, b) => a.split('/').length - b.split('/').length)[0];
  }
  return null;
}
function siblings(file) {
  const root = path.dirname(file), out = {};
  let total = 0, seen = 0;
  const own = path.basename(file).replace(/\.[^.]+$/, '').toLowerCase();
  const walk = (dir, depth) => {
    let list = [];
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const d of list) {
      if (++seen > 4000) return;
      const p = path.join(dir, d.name);
      if (d.isDirectory()) { if (depth < 2 && (/tex|image|map|source|mat/i.test(d.name) || d.name.toLowerCase().startsWith(own))) walk(p, depth + 1); continue; }
      if (!SIDE.test(d.name)) continue;
      const size = fs.statSync(p).size;
      if (total + size > LIMIT) continue;
      total += size;
      out[path.relative(root, p).split(path.sep).join('/')] = fs.readFileSync(p);
    }
  };
  walk(root, 0);
  return out;
}
// Not the usual folder for such files: a Blender from the Microsoft Store sees another one there.
const workDir = () => { fs.mkdirSync(path.join(HOME, 'work'), { recursive: true }); return fs.mkdtempSync(path.join(HOME, 'work', 'w-')); };
async function fromBlend(file) {
  const exe = await needBlender();
  const dir = workDir();
  const out = path.join(dir, 'car.glb');
  try {
    // Downloaded files are not trusted: scripts inside them stay off.
    await run(exe, ['--background', '--factory-startup', '--disable-autoexec', file, '--python-exit-code', '3', '--python', path.join(SCRIPTS, 'convert_blend.py'), '--', out]);
    return fs.readFileSync(out);
  } catch (e) {
    console.error(e.out || e);
    if (e.code !== 'ENOENT' && typeof e.code === 'string') throw new Error(`Windows could not start Blender (${e.code}). Open the .blend file in Blender and send the car from the Drive tab there.`);
    throw new Error('Blender could not turn this .blend file into a model. It may be empty or made with a newer Blender.');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

ipcMain.handle('read-model', async (_e, file, kind) => {
  if (!file) {
    const r = await dialog.showOpenDialog(win, {
      title: kind === 'scene' ? 'Choose a scene' : 'Choose a car', properties: ['openFile'],
      filters: [{ name: '3D models', extensions: [...MODELS, 'zip'] }],
    });
    if (r.canceled) return null;
    file = r.filePaths[0];
  }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error('That is not a file this app can open. If it is a folder, choose the model file inside it.');
  let name = path.basename(file).replace(/\.[^.]+$/, '');
  const e = ext(file);
  if (e === 'zip') {
    let total = 0;
    let all;
    try {
      all = unzipSync(fs.readFileSync(file), {
        filter: (f) => {
          if (f.name.endsWith('/') || /__MACOSX/.test(f.name) || !(MODELS.includes(ext(f.name)) || SIDE.test(f.name) || ext(f.name) === 'zip')) return false;
          total += f.originalSize;
          if (total > LIMIT) throw new Error('too big');
          return true;
        },
      });
    } catch { throw new Error('This ZIP could not be read. Try unpacking it and choosing the model file inside.'); }
    let main = pick(Object.keys(all));
    if (!main) { // some sites put a ZIP inside the ZIP
      for (const z of Object.keys(all).filter((n) => ext(n) === 'zip')) {
        Object.assign(all, unzipSync(all[z], { filter: (f) => { total += f.originalSize; return total <= LIMIT && (MODELS.includes(ext(f.name)) || SIDE.test(f.name)); } }));
      }
      main = pick(Object.keys(all));
    }
    if (!main) throw new Error('There is no GLB, glTF, FBX, OBJ or BLEND file in this ZIP.');
    if (ext(main) === 'blend') {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drive-recorder-'));
      try {
        for (const [n, data] of Object.entries(all)) {
          const to = path.resolve(dir, n);
          if (!to.startsWith(dir + path.sep)) continue; // never write outside the folder
          fs.mkdirSync(path.dirname(to), { recursive: true });
          fs.writeFileSync(to, data);
        }
        return { name, main: 'car.glb', files: { 'car.glb': await fromBlend(path.resolve(dir, main)) }, fromBlender: false };
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
    return { name, main, files: all, fromBlender: false };
  }
  if (!MODELS.includes(e)) throw new Error(`This app can't open .${e} files. Use GLB, glTF, FBX, OBJ, BLEND or a ZIP with one of those.`);
  if (e === 'blend') return { name, main: 'car.glb', files: { 'car.glb': await fromBlend(file) }, fromBlender: false };
  const fromBlender = path.dirname(path.resolve(file)) === path.resolve(OUTBOX);
  if (fromBlender) name = readJSON(path.join(OUTBOX, `${name}.json`))?.name || name;
  const main = path.basename(file);
  return { name, main, files: { ...(e === 'glb' ? {} : siblings(file)), [main]: fs.readFileSync(file) }, fromBlender };
});

// Handing over --------------------------------------------------------------------
const safe = (s) => String(s).replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/[. ]+$/, '').slice(0, 60) || 'Drive';
const DAY = 24 * 60 * 60 * 1000;
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0, O, 1, I or L, which look alike
const takeDir = (id) => {
  const dir = path.join(TAKES, path.basename(String(id)));
  if (path.dirname(dir) !== TAKES || !fs.existsSync(path.join(dir, 'drive.json'))) throw new Error('This drive is no longer there.');
  return dir;
};
const codeFile = (id) => path.join(TAKES, id, 'code.json');
/** The drives on this computer, newest first. Drives from older versions have no code yet. */
function here() {
  let names = [];
  try { names = fs.readdirSync(TAKES); } catch { /* nothing yet */ }
  return names.filter((n) => fs.existsSync(path.join(TAKES, n, 'drive.json'))).sort().reverse().map((id) => {
    const c = readJSON(codeFile(id)) || {};
    return { id, name: id.slice(20) || id, made: fs.statSync(path.join(TAKES, id, 'drive.json')).mtimeMs, seconds: null, code: null, expires: 0, online: null, visibility: 'private', ...c };
  });
}
function newCode() {
  const used = new Set(here().map((h) => h.code));
  for (;;) {
    const c = Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
    if (!used.has(c)) return c;
  }
}
/** Writes down what is known about a drive's code. expires: a time, or null for never. */
function note(id, more) {
  const { id: _, ...was } = here().find((h) => h.id === id);
  writeJSON(codeFile(id), { ...was, ...more });
  return { ...was, ...more, id };
}
const turnOnHere = (id) => note(id, { code: here().find((h) => h.id === id).code || newCode(), expires: Date.now() + DAY });
function keepFiles(id, name, files) {
  let dir = null;
  if (id) try { dir = takeDir(id); } catch { /* deleted since: make it again */ }
  const again = !!dir;
  dir ||= path.join(TAKES, `${new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)} ${safe(name)}`);
  fs.mkdirSync(dir, { recursive: true });
  for (const n of PARTS) {
    if (files[n]) fs.writeFileSync(path.join(dir, n), files[n]); else fs.rmSync(path.join(dir, n), { force: true });
  }
  const { useOriginals } = JSON.parse(Buffer.from(files['drive.json']).toString());
  if (useOriginals && !again) fs.copyFileSync(path.join(OUTBOX, 'car.json'), path.join(dir, 'originals.json'));
  return path.basename(dir);
}
const PARTS = ['car.glb', 'ground.glb', 'scene.glb', 'drive.json'];
const pack = (files) => Object.fromEntries(PARTS.filter((n) => files[n]).map((n) => [n, Buffer.from(files[n])]));

// files: for this computer. away: for other computers, if that differs.
ipcMain.handle('make-code', async (_e, { name, seconds, id, files, away }) => {
  id = keepFiles(id, name, files);
  let h = note(id, { name, seconds });
  if (!(online && await online.account())) return turnOnHere(id);
  try {
    const { id: at, ...c } = await online.store(h.online, name, seconds, pack(away || files));
    return note(id, { online: at, ...c });
  } catch (e) {
    h = h.expires === null ? h : turnOnHere(id);
    return { ...h, only: e.message };
  }
});
ipcMain.handle('publish', async (_e, { name, seconds, id, files, away, how, video, poster }) => {
  id = keepFiles(id, name, files);
  let h = note(id, { name, seconds });
  if (how === 'free') h = note(id, { online: await online.put(h.online, name, seconds, pack(away || files)) });
  else h = note(id, { online: await online.row(h.online, name, seconds) });
  return note(id, { visibility: how, ...await online.publish(h.online, how, Buffer.from(video), Buffer.from(poster)) });
});
ipcMain.handle('history', async () => {
  const local = here();
  let mine = [], problem = null;
  if (online) try { mine = await online.mine(); } catch (e) { problem = e.message; }
  for (const m of mine) { // what is online is right: it may have been changed on another computer
    const h = local.find((l) => l.online === m.online);
    if (!h) { local.push({ id: null, ...m }); continue; }
    const { made, ...rest } = m;
    if (Object.entries(rest).some(([k, v]) => h[k] !== v) && (rest.code || !h.code)) Object.assign(h, note(h.id, rest));
    h.live = true;
  }
  return { drives: local.map((h) => ({ ...h, live: h.live || !h.id })).sort((a, b) => b.made - a.made), problem };
});
ipcMain.handle('renew', async (_e, { id, online: at, live }) => {
  if (!live) return turnOnHere(path.basename(takeDir(id)));
  const c = await online.renew(at);
  return id ? note(id, c) : c;
});
ipcMain.handle('unpublish', async (_e, { id, online: at }) => {
  const c = await online.publish(at, 'private');
  if (id) note(id, { visibility: 'private', ...c });
});
ipcMain.handle('forget', async (_e, { id, online: at, live }) => {
  if (live) await online.remove(at);
  if (id) await shell.trashItem(takeDir(id));
});
for (const k of ['account', 'signIn', 'signUp', 'signOut', 'community', 'forgot', 'reset', 'settings', 'change', 'wayIn']) ipcMain.handle(`online-${k}`, (_e, ...a) => (online ? online[k](...a) : null));
// For whoever runs the server.
ipcMain.handle('backup', async (_e, key, put) => {
  const r = await dialog.showOpenDialog(win, { title: put ? 'Choose the folder with the backup' : 'Choose a folder for the backup', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled) return null;
  return { folder: r.filePaths[0], ...await (put ? online.restore(key, r.filePaths[0]) : online.backup(key, r.filePaths[0])) };
});
// How the person likes the app. Only what the app knows is kept.
const LIKES = { mph: false, style: 'normal', camera: 0, smooth: true };
const likes = () => ({ ...LIKES, ...readJSON(settingsFile())?.likes });
ipcMain.handle('likes', (_e, more) => {
  if (more) writeJSON(settingsFile(), { ...readJSON(settingsFile()), likes: Object.fromEntries(Object.entries({ ...likes(), ...more }).filter(([k, v]) => k in LIKES && typeof v === typeof LIKES[k])) });
  return { ...likes(), version: app.getVersion() };
});
ipcMain.handle('save-text', async (_e, name, text) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('documents'), `${safe(name)}.txt`), filters: [{ name: 'Text', extensions: ['txt'] }] });
  if (r.canceled) return null;
  fs.writeFileSync(r.filePath, String(text));
  return r.filePath;
});
ipcMain.handle('has-online', () => !!online);
ipcMain.handle('copy', (_e, text) => clipboard.writeText(String(text)));

ipcMain.handle('save', async (_e, name, data) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('documents'), `${safe(name.replace(/\.glb$/, ''))}.glb`), filters: [{ name: 'GLB', extensions: ['glb'] }] });
  if (r.canceled) return null;
  fs.writeFileSync(r.filePath, data);
  return r.filePath;
});

const ADDON = '1.5.1'; // VERSION in the add-on
const PLUGIN = path.join(HOME, 'EasyToAnimate Link.zip');
/** Leaves the plugin where Blender can find it: the plugin offers to update itself from there. */
function offerPlugin() {
  fs.mkdirSync(HOME, { recursive: true });
  fs.copyFileSync(path.join(SCRIPTS, 'drive_recorder_addon.zip'), PLUGIN);
  writeJSON(path.join(HOME, 'plugin.json'), { version: ADDON, file: PLUGIN });
}
app.whenReady().then(() => { try { offerPlugin(); } catch (e) { console.error(e); } });
ipcMain.handle('show-plugin', () => { offerPlugin(); shell.showItemInFolder(PLUGIN); });
ipcMain.handle('blender-state', () => {
  const beat = readJSON(path.join(HOME, 'blender.json'));
  return { blender: findBlender(), addon: !!beat || readJSON(settingsFile())?.addon === ADDON, old: !!beat && beat.addon !== ADDON && readJSON(settingsFile())?.addon !== ADDON, open: !!beat && Math.abs(Date.now() / 1000 - beat.time) < 6 };
});
ipcMain.handle('open-blender', async () => {
  const child = spawn(await needBlender(), [], { detached: true, stdio: 'ignore' });
  child.on('error', (err) => console.error(err));
  child.unref();
});
ipcMain.handle('install-addon', async () => {
  const exe = await needBlender();
  offerPlugin();
  const dir = workDir(), out = path.join(dir, 'result.json');
  let failed = null;
  try { await run(exe, ['--background', '--python', path.join(SCRIPTS, 'install_addon.py'), '--', PLUGIN, out]); } catch (e) { failed = e; console.error(e.out || e); }
  const r = readJSON(out);
  fs.rmSync(dir, { recursive: true, force: true });
  if (r?.ok) { writeJSON(settingsFile(), { ...readJSON(settingsFile()), addon: ADDON }); return; }
  const why = r?.error || (typeof failed?.code === 'string' ? `Windows could not start Blender (${failed.code}).` : failed?.killed ? 'Blender took too long.' : 'Blender closed without an answer.');
  fs.appendFileSync(path.join(HOME, 'errors.txt'), `${new Date().toISOString()} plugin, ${exe}\n${why}\n${failed?.out || failed || ''}\n`);
  throw new Error(`The plugin was not installed. ${why}`);
});
