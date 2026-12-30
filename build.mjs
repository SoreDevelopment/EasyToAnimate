import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { zipSync } from 'fflate';
fs.rmSync('dist', { recursive: true, force: true });
fs.mkdirSync('dist/draco', { recursive: true });
await build({ entryPoints: ['src/app.js'], bundle: true, outfile: 'dist/app.js', format: 'iife', minify: true, target: 'chrome130', define: { 'import.meta.url': 'document.baseURI' } });
fs.copyFileSync('src/style.css', 'dist/style.css');
// The address of the online part: { url }.
const from = process.env.SERVICE || 'service.json';
const service = fs.existsSync(from) ? JSON.parse(fs.readFileSync(from)) : null;
fs.writeFileSync('dist/index.html', fs.readFileSync('src/index.html', 'utf8').replaceAll('%SERVICE%', service ? new URL(service.url).origin : ''));
if (service) fs.writeFileSync('dist/service.json', JSON.stringify(service)); else console.log('no service.json: building without accounts');
const d = 'node_modules/three/examples/jsm/libs/draco/gltf';
for (const f of fs.readdirSync(d)) fs.copyFileSync(path.join(d, f), `dist/draco/${f}`);
const files = {};
for (const f of ['__init__.py', 'take.py', 'codes.py', 'look.py', 'room.hdr', 'blender_manifest.toml']) files[f] = fs.readFileSync(`blender/drive_recorder/${f}`);
if (service) files['service.json'] = new TextEncoder().encode(JSON.stringify(service));
fs.writeFileSync('blender/drive_recorder_addon.zip', zipSync(files));
