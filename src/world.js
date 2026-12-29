// The place you drive in. Built in Blender axes (Z up), in metres.
import * as THREE from 'three';
import { MAPS, RAMPS, hillsHeight } from './physics.js';

const rolling = (x, y) => { // the hills without the ramps on top
  const on = RAMPS.some((p) => Math.abs(x - p.x) < p.w / 2 && y > p.y && y < p.y + p.len);
  return on ? 0 : hillsHeight(x, y);
};

function grid(x0, x1, y0, y1, step, height, tile) {
  const nx = Math.round((x1 - x0) / step), ny = Math.round((y1 - y0) / step);
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const x = x0 + i * step, y = y0 + j * step;
    pos.push(x, y, height(x, y)); uv.push(x / tile, y / tile);
  }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
    idx.push(a, b, d, a, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function rampGeometry(p) {
  const n = 14, pos = [], idx = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, y = p.y + p.len * t, z = p.h * t * (0.45 + 0.55 * t);
    pos.push(p.x - p.w / 2, y, z, p.x + p.w / 2, y, z, p.x - p.w / 2, y, -0.05, p.x + p.w / 2, y, -0.05);
  }
  const quad = (a, b, c, d) => idx.push(a, b, c, a, c, d);
  for (let i = 0; i < n; i++) {
    const a = i * 4, b = a + 4;
    quad(a, a + 1, b + 1, b);
    quad(a + 2, a, b, b + 2);
    quad(a + 1, a + 3, b + 3, b + 1);
  }
  const e = n * 4;
  quad(e, e + 1, e + 3, e + 2);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const f = g.toNonIndexed();
  f.computeVertexNormals();
  return f;
}

function asphalt() {
  const s = 1024, c = document.createElement('canvas');
  c.width = c.height = s;
  const x = c.getContext('2d');
  x.fillStyle = '#7d8183'; x.fillRect(0, 0, s, s);
  const img = x.getImageData(0, 0, s, s);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rnd() - 0.5) * 22;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
  }
  x.putImageData(img, 0, 0);
  // Slab joints every 10 m and one painted cross per tile: speed needs something to read against.
  x.strokeStyle = 'rgba(52,56,58,.55)'; x.lineWidth = 3;
  for (const p of [0, s / 2]) { x.beginPath(); x.moveTo(p, 0); x.lineTo(p, s); x.moveTo(0, p); x.lineTo(s, p); x.stroke(); }
  x.fillStyle = 'rgba(244,244,238,.85)';
  x.fillRect(s / 4 - 3, s / 4 - 38, 6, 76); x.fillRect(s / 4 - 38, s / 4 - 3, 76, 6);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class World {
  constructor() {
    this.group = new THREE.Group();
    this.mat = new THREE.MeshStandardMaterial({ map: asphalt(), roughness: 0.95 });
    this.rampMat = new THREE.MeshStandardMaterial({ color: 0xffd21f, roughness: 0.7 });
    this.set('flat');
  }
  /** place: the imported scene, when map is 'scene'. */
  set(map, place = null) {
    if (this.map === map && this.place === place) return;
    this.map = map;
    this.place = place;
    if (this.ground) { this.ground.geometry.dispose(); this.ground = null; }
    this.group.clear();
    if (map === 'scene') { this.group.add(place.group); return; }
    this.center = [0, 0];
    this.ground = new THREE.Mesh(this.patch(), this.mat);
    this.ground.receiveShadow = true;
    this.group.add(this.ground);
    if (map === 'hills') for (const p of RAMPS) {
      const m = new THREE.Mesh(rampGeometry(p), this.rampMat);
      m.castShadow = m.receiveShadow = true;
      this.group.add(m);
    }
  }
  patch() {
    const [x, y] = this.center;
    return this.map === 'flat' ? grid(x - 1200, x + 1200, y - 1200, y + 1200, 600, () => 0, 20)
      : grid(x - 360, x + 360, y - 360, y + 360, 3, rolling, 20);
  }
  follow(x, y) {
    if (!this.ground) return;
    const lim = this.map === 'flat' ? 500 : 90;
    if (Math.abs(x - this.center[0]) < lim && Math.abs(y - this.center[1]) < lim) return;
    this.center = [Math.round(x / 60) * 60, Math.round(y / 60) * 60];
    this.ground.geometry.dispose();
    this.ground.geometry = this.patch();
  }
}

/** The ground a take was driven on, for Blender. Nothing for the flat lot. */
export function groundMesh(take) {
  if (!MAPS[take.map]?.height) return null;
  const ix = take.channels.indexOf('root.lx'), iy = take.channels.indexOf('root.ly');
  let [x0, x1, y0, y1] = [-50, 50, -30, 90];
  for (const f of take.frames) {
    x0 = Math.min(x0, f[ix] - 60); x1 = Math.max(x1, f[ix] + 60);
    y0 = Math.min(y0, f[iy] - 60); y1 = Math.max(y1, f[iy] + 60);
  }
  const step = Math.max(2, Math.sqrt(((x1 - x0) * (y1 - y0)) / 90000));
  const g = new THREE.Group();
  const floor = new THREE.Mesh(grid(x0, x1, y0, y1, step, rolling, 20), new THREE.MeshStandardMaterial({ name: 'Drive Ground', color: 0x7d8183, roughness: 0.95 }));
  floor.name = 'Drive Ground';
  g.add(floor);
  const mat = new THREE.MeshStandardMaterial({ name: 'Drive Ramp', color: 0xffd21f, roughness: 0.7 });
  RAMPS.forEach((p, i) => { const m = new THREE.Mesh(rampGeometry(p), mat); m.name = `Drive Ramp ${i + 1}`; g.add(m); });
  return g;
}
