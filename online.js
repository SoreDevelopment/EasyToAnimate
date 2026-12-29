// Accounts, codes that work on any computer, and published drives. Everything online goes through here.
// The other side is server/server.mjs.
const { net, safeStorage } = require('electron');
const { createHash } = require('node:crypto');
const { promisify } = require('node:util');
const fs = require('node:fs');
const path = require('node:path');
const gzip = promisify(require('node:zlib').gzip);

const AWAY = 'The online service can\'t be reached. Check your internet connection.';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = function online(config, home, tell = () => {}) {
  if (!config) return null;
  const base = config.url.replace(/\/+$/, '');
  if (!/^https:\/\//.test(base) && !/^http:\/\/(127\.0\.0\.1|localhost)(:|$)/.test(base)) throw new Error('The online service needs https.');
  // The sign-in is kept for next time, locked with the key of this Windows account.
  if (process.platform === 'linux') safeStorage.setUsePlainTextEncryption(true); // test machines have no key store
  const file = path.join(home, 'account.bin');
  let kept = null;
  try { const k = JSON.parse(safeStorage.decryptString(fs.readFileSync(file))); if (k.token && k.user) kept = k; } catch { /* signed out */ }
  const keep = (value) => {
    kept = value;
    if (!kept) { fs.rmSync(file, { force: true }); return; }
    if (!safeStorage.isEncryptionAvailable()) return; // stays signed in until the app closes
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(file, safeStorage.encryptString(JSON.stringify(kept)));
  };

  /** Asks the server. body: an object, or bytes. Tries again when the line drops or the server is just starting. */
  async function ask(method, where, body, { key, range, tries = 1, signed = true } = {}) {
    const raw = Buffer.isBuffer(body), token = signed && kept?.token;
    const headers = {
      ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(key ? { 'X-Owner-Key': key } : {}), ...(range ? { Range: range } : {}),
      ...(body === undefined ? {} : { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' }),
    };
    for (let n = 1; ; n++) {
      let res, data;
      try {
        res = await net.fetch(base + where, { method, headers, body: body === undefined ? undefined : raw ? body : JSON.stringify(body), signal: AbortSignal.timeout(118e3), credentials: 'omit', cache: 'no-store' });
        data = Buffer.from(await res.arrayBuffer());
      } catch (e) {
        console.error(method, where.split('?')[0], e.message);
        if (n < tries) { await wait(n * 1500); continue; }
        throw Object.assign(new Error(AWAY), { status: 0 });
      }
      if (res.ok && range) return data;
      let value = null;
      try { value = JSON.parse(data); } catch { /* not from our server */ }
      if (res.ok && value) return value;
      if (n < tries && [502, 503, 504].includes(res.status)) { await wait(n * 1500); continue; }
      if (res.status === 401 && !value?.need && token && token === kept?.token) keep(null);
      if (res.status === 404 && /^There is nothing here/.test(value?.error || '')) throw Object.assign(new Error('The server does not have this yet. It comes with the next update of the server.'), { status: 404 }); // a server older than this app
      throw Object.assign(new Error(value?.error || 'The online service is not working right now. Try again in a moment.'), { status: res.status, more: value });
    }
  }
  let checked = false;
  const need = () => { if (!kept) throw new Error('Sign in first.'); };
  /** The server wants the second step too: an answer for the app, not a failure. */
  const step = async (work) => { try { return await work(); } catch (e) { if (e.more?.need) return { need: e.more.need, error: e.more.wrong ? e.message : '' }; throw e; } };
  const enter = (r) => { checked = true; keep({ token: r.token, user: r.user }); return { ...r.user, codes: r.codes || null }; };
  // What the settings can change, and where.
  const CHANGES = { name: 'name', password: 'password', email: 'email', confirm: 'confirm', emailCode: 'email-code', twoStep: 'two-step', twoStepOn: 'two-step/on', twoStepOff: 'two-step/off', codes: 'codes', others: 'others', delete: 'delete' };
  const code = (c) => ({ code: c.code, expires: c.code ? c.expires : 0 });

  /** Sends what is not there yet, a piece at a time. files: { name: bytes }. Returns { name: hash }. */
  async function sendIn(files) {
    const list = Object.entries(files).map(([name, data]) => ({ name, data: Buffer.from(data), hash: createHash('sha256').update(data).digest('hex') }));
    const total = list.reduce((s, f) => s + f.data.length, 0);
    let before = 0;
    for (const { data, hash } of list) {
      let r = await ask('POST', '/api/files', { hash, size: data.length }, { tries: 4 });
      for (let stuck = 0; !r.done;) {
        const from = r.at;
        tell(Math.floor(((before + from) / total) * 100));
        try { r = { ...r, ...await ask('PUT', `/api/files/${hash}?at=${from}`, data.subarray(from, from + r.piece)) }; } catch (e) {
          if (++stuck > 6 || ![0, 409, 500, 502, 503, 504].includes(e.status)) throw e;
          await wait(stuck * 1000);
          r = { ...r, ...await ask('POST', '/api/files', { hash, size: data.length }, { tries: 4 }) }; // it knows how far it got
        }
      }
      before += data.length;
      tell(Math.floor((before / total) * 100));
    }
    return Object.fromEntries(list.map((f) => [f.name, f.hash]));
  }
  async function attach(id, set, files) {
    for (let n = 0; ; n++) {
      try { await ask('POST', `/api/drives/${id}/files`, { set, files: await sendIn(files) }, { tries: 3 }); return; } catch (e) { if (n || !e.more?.missing) throw e; }
    }
  }

  const api = {
    async account() {
      if (kept && !checked) try { const user = await ask('GET', '/api/me'); checked = true; keep({ ...kept, user }); } catch { /* signed out elsewhere, or no internet */ }
      return kept?.user || null;
    },
    signIn: (email, password, second) => step(async () => enter(await ask('POST', '/api/sign-in', { email, password, step: second }, { signed: false }))),
    async signUp(name, email, password) { return enter(await ask('POST', '/api/sign-up', { name, email, password }, { signed: false })); },
    forgot: (email) => ask('POST', '/api/forgot', { email }, { signed: false }),
    reset: (email, typed, password, second) => step(async () => enter(await ask('POST', '/api/reset', { email, code: typed, password, step: second }, { signed: false }))),
    async settings() { need(); return ask('GET', '/api/account', undefined, { tries: 2 }); },
    async change(what, values) {
      need();
      if (!Object.hasOwn(CHANGES, what)) throw new Error('unknown change');
      return step(async () => {
        const r = await ask('POST', `/api/account/${CHANGES[what]}`, values || {});
        if (what === 'delete') keep(null); else if (['name', 'email', 'emailCode'].includes(what)) keep({ ...kept, user: await ask('GET', '/api/me') });
        return r;
      });
    },
    wayIn: (key, email) => ask('POST', '/api/owner/way-in', { email }, { key }),
    async signOut() { try { await ask('POST', '/api/sign-out'); } catch { /* forgotten here anyway */ } keep(null); },

    /** Uploads a drive and gives it a private code. With an id, replaces that drive's files. */
    async store(id, name, seconds, files) {
      id = await api.put(id, name, seconds, files);
      return { id, ...code(await ask('POST', `/api/drives/${id}/code`, undefined, { tries: 3 })) };
    },
    async put(id, name, seconds, files) {
      id = await api.row(id, name, seconds);
      const packed = {};
      for (const [n, data] of Object.entries(files)) packed[n] = await gzip(data, { level: 6 });
      await attach(id, 'drive', packed);
      return id;
    },
    async row(id, name, seconds) { need(); return (await ask('POST', '/api/drives', { id, name, seconds })).id; },
    async publish(id, how, video, poster) {
      need();
      if (video) await attach(id, 'film', { 'preview.webm': video, 'poster.jpg': poster });
      return code(await ask('POST', `/api/drives/${id}/publish`, { how }));
    },
    async renew(id) { need(); return code(await ask('POST', `/api/drives/${id}/code`)); },
    async remove(id) { need(); await ask('DELETE', `/api/drives/${id}`); },
    async mine() {
      if (!kept) return [];
      return (await ask('GET', '/api/drives', undefined, { tries: 2 })).map(({ id, ...d }) => ({ online: id, ...d, ...code(d) }));
    },
    async community(kind, before) {
      const list = await ask('GET', `/api/community?kind=${encodeURIComponent(kind)}${before ? `&before=${Number(before)}` : ''}`, undefined, { tries: 2 });
      const at = (d, f) => `${base}/films/${d.id}/${f}?t=${d.published_at}`;
      return list.map((d) => ({ ...d, video: at(d, 'preview.webm'), poster: at(d, 'poster.jpg') }));
    },

    /** Copies the whole server into a folder. Files that are there from last time are not fetched again. */
    async backup(key, folder) {
      const { files } = await ask('POST', '/api/backup', undefined, { key, tries: 2 });
      const total = files.reduce((s, f) => s + f.size, 0);
      let done = 0, fresh = 0;
      for (const f of files) {
        const to = inside(folder, f.path);
        if (f.path !== 'data.db' && fs.existsSync(to) && fs.statSync(to).size === f.size) { done += f.size; continue; }
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.writeFileSync(`${to}.tmp`, '');
        let got = 0, gone = false;
        while (got < f.size) {
          let data;
          try { data = await ask('GET', `/api/backup?path=${encodeURIComponent(f.path)}`, undefined, { key, range: `bytes=${got}-`, tries: 5 }); } catch (e) { if (e.status !== 404) throw e; gone = true; break; } // deleted meanwhile
          if (!data.length) throw new Error(AWAY);
          fs.appendFileSync(`${to}.tmp`, data);
          got += data.length;
          tell(Math.floor(((done + got) / total) * 100));
        }
        done += f.size;
        if (gone) { fs.rmSync(`${to}.tmp`); continue; }
        if (f.path !== 'data.db' && createHash('sha256').update(fs.readFileSync(`${to}.tmp`)).digest('hex') !== path.basename(to)) throw new Error('A file was damaged on the way. Try again.');
        fs.renameSync(`${to}.tmp`, to);
        fresh++;
      }
      return { files: files.length, fresh, size: total };
    },
    /** Puts a backup into a new, empty server. */
    async restore(key, folder) {
      const list = ['data.db'];
      if (!fs.existsSync(path.join(folder, 'data.db'))) throw new Error('There is no backup in this folder. Choose the folder with the file data.db in it.');
      const files = path.join(folder, 'files');
      for (const o of fs.existsSync(files) ? fs.readdirSync(files) : []) for (const h of fs.readdirSync(path.join(files, o))) if (/^[0-9a-f]{64}$/.test(h)) list.push(`files/${o}/${h}`);
      const total = list.reduce((s, f) => s + fs.statSync(path.join(folder, f)).size, 0);
      let done = 0;
      for (const f of list) {
        const data = fs.readFileSync(path.join(folder, f));
        for (let at = 0, stuck = 0; at < data.length;) {
          try { at = (await ask('PUT', `/api/restore?path=${encodeURIComponent(f)}&size=${data.length}&at=${at}`, data.subarray(at, at + 4 * 1024 * 1024), { key })).at; } catch (e) {
            if (++stuck > 6 || ![0, 409, 502, 503, 504].includes(e.status) || (e.status === 409 && e.more?.at === undefined)) throw e;
            if (e.more?.at !== undefined) at = e.more.at;
            await wait(stuck * 1000);
          }
          tell(Math.floor(((done + at) / total) * 100));
        }
        done += data.length;
      }
      return ask('POST', '/api/restore', undefined, { key });
    },
  };
  function inside(folder, name) {
    if (name !== 'data.db' && !/^files\/[0-9a-f-]{36}\/[0-9a-f]{64}$/.test(name)) throw new Error('The server sent a file name that does not belong in a backup.');
    return path.join(folder, ...name.split('/'));
  }
  return api;
};
