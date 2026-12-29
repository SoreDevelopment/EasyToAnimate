// Bumps go, everything that is meant to be there stays.
import { build } from 'esbuild';
import assert from 'node:assert';
await build({ stdin: { contents: "export * from './src/smooth.js'; export * from './src/scene.js'; export * as THREE from 'three';", resolveDir: '.' }, bundle: true, format: 'esm', outfile: '/tmp/smooth.mjs' });
const { smooth, middle, Place, THREE } = await import('/tmp/smooth.mjs');
const hill = (x, y) => 0.06 * x + 2.2 * Math.sin(y / 19); // slopes and a rolling road
const bump = (x, y, cx, cy, r, h) => { const d = Math.hypot(x - cx, y - cy) / r; return d < 1 ? h * (1 - d * d) ** 2 : 0; };
const bumps = [[1, 5, 0.9, 0.09], [-2, 12, 0.7, 0.2], [0, -10, 1.1, -0.12], [2, -20, 0.4, 0.06], [-1, 25, 1.4, 0.15]];
const noise = (x, y) => 0.012 * Math.sin(x * 5.1 + y * 3.3) * Math.sin(y * 4.7 - x);
const kerb = (x) => (Math.abs(x) > 5 ? 0.14 : 0); // a pavement on both sides
const make = (H) => { const n = 260, m = 600, pos = [], idx = []; for (let j = 0; j <= m; j++) for (let i = 0; i <= n; i++) { const x = (i / n - 0.5) * 16, y = (j / m - 0.5) * 90; pos.push(x, H(x, y), -y); if (i < n && j < m) { const a = j * (n + 1) + i; idx.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1); } } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return new THREE.Mesh(g, new THREE.MeshStandardMaterial()); };
for (const scale of [1, 0.01]) {
  const root = new THREE.Group();
  const road = make((x, y) => hill(x, y) + kerb(x) + noise(x, y) + bumps.reduce((s, b) => s + bump(x, y, ...b), 0)); road.name = 'ground'; root.add(road);
  const wall = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.2, 8), new THREE.MeshStandardMaterial()); wall.position.set(3, 0.6 + hill(3, -30), 30); root.add(wall);
  const post = new THREE.Mesh(new THREE.BoxGeometry(0.3, 2.5, 0.3), new THREE.MeshStandardMaterial()); post.position.set(-3, 1.2 + hill(-3, 30), -30); root.add(post);
  root.scale.setScalar(1 / scale);
  const place = new Place(root, 'test', { scale }); const wallWas = wall.geometry.attributes.position.array.slice(), roadWas = road.geometry.attributes.position.array.slice();
  const off = (list) => list.map(([x, y]) => place.height(x, y, hill(x, y) + 0.4) - hill(x, y));
  const tops = () => off(bumps), rms = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
  const open = []; for (let i = 0; i < 400; i++) open.push([((i * 7) % 80) / 10 - 4, ((i * 13) % 700) / 10 - 35]); const clear = open.filter(([x, y]) => !(y < -24 && x > 1.5) && !(Math.hypot(x + 3, y - 30) < 1.5));
  const was = [tops(), rms(off(clear))]; const r = await smooth(place, { x: 0, y: 0, z: hill(0, 0) });
  const now = [tops(), rms(off(clear))]; console.log(`scale ${scale}: bumps ${was[0].map((v) => v.toFixed(3))} -> ${now[0].map((v) => v.toFixed(3))}, rough ${was[1].toFixed(4)} -> ${now[1].toFixed(4)} m, lumps ${r.lumps}, tallest ${r.tallest.toFixed(3)}, area ${r.area.toFixed(0)}`);
  assert(now[0].every((v) => Math.abs(v) < 0.03)); assert(now[1] < 0.01);
  const kerbs = off([[5.6, 0], [6.5, 10], [-6.5, -14], [-5.6, 20]]); console.log('  kerb still', kerbs.map((v) => v.toFixed(3)).join(' ')); assert(kerbs.every((v) => Math.abs(v - 0.14) < 0.03)); assert(off([[4.6, 0], [-4.6, 10]]).every((v) => Math.abs(v) < 0.03));
  const w = place.ray(1, -30, hill(1, -30) + 0.6, 1, 0, 0, 10); assert(w && Math.abs(w.distance - 1.8) < 0.02); assert(place.ray(-5, 30, hill(-5, 30) + 1, 1, 0, 0, 10).distance < 2);
  const wn = wall.geometry.attributes.position.array; console.log('  wall moved', Math.max(...wallWas.map((v, i) => Math.abs(v - wn[i]))).toFixed(3)); assert(wallWas.every((v, i) => Math.abs(v - wn[i]) < 0.02));
  const m = middle(place, r.grid, { x: 0, y: 0 }); console.log('  start', m.x.toFixed(1), m.y.toFixed(1), 'yaw', m.yaw.toFixed(2)); assert(Math.abs(m.x) < 2.5);
  r.undo(); assert(roadWas.every((v, i) => v === road.geometry.attributes.position.array[i])); assert(Math.abs(tops()[1] - was[0][1]) < 1e-6);
}
console.log('smoothing keeps slopes, kerbs, walls and posts, and can be undone');
