import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { TGALoader } from 'three/examples/jsm/loaders/TGALoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { cleanMaterial } from './materials.js';
import { detect, assign, islands, prepare, scenery, boxOf, union, STEER_PART, STEERING_WHEEL } from './detect.js';

export const TO_ZUP = new THREE.Matrix4().makeRotationX(Math.PI / 2); // three (Y up) -> Blender (Z up)
export const TO_YUP = new THREE.Matrix4().makeRotationX(-Math.PI / 2);

/** files: { 'relative/path': Uint8Array }, main: path of the model */
export async function loadModel(main, files) {
  const urls = [];
  const byName = new Map();
  for (const [p, data] of Object.entries(files)) {
    byName.set(p.toLowerCase(), data);
    byName.set(p.split('/').pop().toLowerCase(), data);
  }
  const manager = new THREE.LoadingManager();
  const missing = [];
  let settle;
  const settled = new Promise((r) => { settle = r; });
  let started = false;
  manager.onStart = () => { started = true; };
  manager.onLoad = () => settle();
  manager.addHandler(/\.tga$/i, new TGALoader(manager));
  manager.setURLModifier((url) => {
    if (/^(blob:|data:)/.test(url) || url.startsWith('draco/')) return url;
    const clean = decodeURIComponent(url).replace(/\\/g, '/').replace(/^\.?\//, '').toLowerCase();
    const data = byName.get(clean) || byName.get(clean.split('/').pop());
    if (!data) { missing.push(clean.split('/').pop()); return 'data:,'; }
    const u = URL.createObjectURL(new Blob([data]));
    urls.push(u);
    return u;
  });
  const bytes = files[main];
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const ext = main.split('.').pop().toLowerCase();
  let object;
  if (ext === 'glb' || ext === 'gltf') {
    const draco = new DRACOLoader(manager).setDecoderPath('draco/');
    const loader = new GLTFLoader(manager).setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loader.parseAsync(ext === 'glb' ? buffer : new TextDecoder().decode(bytes), '');
    object = gltf.scene || gltf.scenes[0];
    draco.dispose();
  } else if (ext === 'fbx') {
    object = new FBXLoader(manager).parse(buffer, '');
  } else if (ext === 'obj') {
    const text = new TextDecoder().decode(bytes);
    const loader = new OBJLoader(manager);
    const lib = /^mtllib\s+(.+)$/m.exec(text);
    const mtl = (lib && byName.get(lib[1].trim().split(/[\\/]/).pop().toLowerCase()))
      || byName.get(main.split('/').pop().replace(/obj$/i, 'mtl').toLowerCase());
    if (mtl) {
      const mats = new MTLLoader(manager).parse(new TextDecoder().decode(mtl), '');
      mats.preload();
      loader.setMaterials(mats);
    }
    object = loader.parse(text);
  } else {
    throw new Error(`This app can't open .${ext} files. Use GLB, glTF, FBX, OBJ, BLEND or a ZIP with one of those.`);
  }
  if (started) await Promise.race([settled, new Promise((r) => setTimeout(r, 15000))]);
  const cm = ext === 'fbx' ? (object.userData?.unitScaleFactor || 1) / 100 : 1;
  setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 20000);
  return { object, missing: [...new Set(missing)].filter(Boolean), metres: cm };
}

const LABELS = { FL: 'Front left', FR: 'Front right', RL: 'Rear left', RR: 'Rear right', F: 'Front', R: 'Rear' };

export class Car {
  constructor(object, name, fromBlender) {
    this.name = name;
    this.fromBlender = fromBlender;
    this.upright = new THREE.Matrix4(); // the "stand it up" button changes this
    this.length = null; // metres; null = automatic
    object.updateMatrixWorld(true);
    this.sources = [];
    let n = 0;
    object.traverse((o) => {
      if (!o.isMesh || !o.geometry?.attributes?.position || !o.geometry.attributes.position.count) return;
      let geometry = o.geometry;
      if (o.isSkinnedMesh || o.morphTargetInfluences?.length) {
        geometry = geometry.clone();
        const p = geometry.attributes.position, v = new THREE.Vector3();
        const flat = new Float32Array(p.count * 3);
        for (let i = 0; i < p.count; i++) { o.getVertexPosition(i, v); v.toArray(flat, i * 3); }
        geometry.setAttribute('position', new THREE.BufferAttribute(flat, 3));
        geometry.deleteAttribute('skinIndex'); geometry.deleteAttribute('skinWeight');
        geometry.morphAttributes = {};
      }
      let id = null, names = [];
      for (let a = o; a; a = a.parent) {
        if (id === null && a.userData?.drive_id !== undefined) id = String(a.userData.drive_id);
        if (a !== object && a.name) names.push(a.name);
      }
      this.sources.push({
        id: id ?? `p${n}`, key: n++, name: o.name || `Part ${n}`, path: names.join(' / '),
        geometry, material: cleanMaterial(o.material), matrix: o.matrixWorld.clone(),
      });
    });
    if (!this.sources.length) throw new Error('No 3D shapes were found in this file.');
    this.buildParts();
    this.dropScenery();
    this.analyse();
  }

  materialAt(source, tri) {
    if (!Array.isArray(source.material)) return source.material?.name || '';
    const g = source.geometry.groups.find((q) => tri * 3 >= q.start && tri * 3 < q.start + q.count);
    return source.material[g?.materialIndex || 0]?.name || '';
  }

  /** Floors, painted shadows and studio backdrops stay behind. */
  dropScenery() {
    const names = (p, isl) => {
      if (!isl) return [].concat(p.source.material).map((m) => m?.name || '').slice(0, 1).join('');
      const set = new Set();
      for (let t = 0; t < p.triIsland.length; t++) if (p.triIsland[t] === isl.id) { set.add(this.materialAt(p.source, t)); if (set.size > 1) break; }
      return set.size === 1 ? [...set][0] : '';
    };
    const gone = scenery(this.parts, names);
    this.dropped = gone.length;
    this.cut = false;
    for (const { part, islands: ids } of gone) {
      const s = part.source;
      if (!ids) { this.sources.splice(this.sources.indexOf(s), 1); continue; }
      const bad = new Set(ids), keep = [];
      part.triIsland.forEach((i, t) => { if (!bad.has(i)) keep.push(t); });
      s.geometry = subset(s.geometry, part.index, keep);
      this.cut = true;
    }
  }

  /** Named parts and materials with their place, to tell front from back. */
  labels() {
    const out = [];
    for (const p of this.parts) {
      out.push({ name: p.name, center: p.box.center });
      const s = p.source;
      if (!Array.isArray(s.material)) { out.push({ name: s.material?.name || '', center: p.box.center }); continue; }
      const by = new Map();
      for (const g of s.geometry.groups) {
        const n = s.material[g.materialIndex]?.name || '';
        if (!by.has(n)) by.set(n, []);
        for (let i = g.start; i < Math.min(g.start + g.count, p.index.length); i++) by.get(n).push(p.index[i]);
      }
      for (const [name, verts] of by) if (verts.length) out.push({ name, center: boxOf(p.pos, verts).center });
    }
    return out;
  }

  buildParts() {
    const v = new THREE.Vector3(), m = new THREE.Matrix4();
    this.parts = this.sources.map((s) => {
      m.multiplyMatrices(this.upright, TO_ZUP).multiply(s.matrix);
      const p = s.geometry.attributes.position;
      const pos = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) v.fromBufferAttribute(p, i).applyMatrix4(m).toArray(pos, i * 3);
      const g = s.geometry.index;
      const index = g ? Uint32Array.from(g.array) : Uint32Array.from({ length: p.count - (p.count % 3) }, (_, i) => i);
      return { id: s.key, name: s.path || s.name, own: s.name, pos, index, source: s };
    });
  }

  analyse() {
    this.buildParts();
    prepare(this.parts);
    const d = detect(this.parts, this.labels());
    this.wheels = d.wheels;
    this.forward = d.forward;
    this.frontSure = d.sure;
  }

  flip() { this.forward = this.forward.map((x) => -x || 0); }
  turn() {
    this.forward = [-this.forward[1] || 0, this.forward[0] || 0];
  }
  tip() {
    this.upright.premultiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
    this.analyse();
  }

  get bike() { return this.wheels.length === 2 && this.inline(); }
  inline() {
    const a = this.wheels[0].axis, [w, x] = this.wheels;
    return Math.abs(w.center[a] - x.center[a]) < w.radius;
  }

  /** Builds the rig. Everything below `this.group` uses Blender axes, in metres. */
  build() {
    const parts = prepare(this.parts);
    const car = union(parts.map((p) => p.box));
    const [fx, fy] = this.forward;
    const longSide = Math.abs(fx) > 0.5 ? car.size[0] : car.size[1];
    const two = this.wheels.length === 2 && this.inline();
    const natural = two ? [1.2, 3.2] : [2, 13];
    this.scale = this.length ? this.length / longSide
      // Try the usual units first: metres, centimetres, millimetres, inches.
      : [1, 0.01, 0.001, 0.0254].find((u) => longSide * u >= natural[0] && longSide * u <= natural[1]) || (two ? 2.1 : 4.5) / longSide;
    this.shownLength = longSide * this.scale;

    const c = this.wheels.length ? union(this.wheels.map((w) => ({ min: w.center, max: w.center }))).center : car.center;
    const floor = this.wheels.length ? Math.min(...this.wheels.map((w) => w.center[2] - w.radius)) : car.min[2];
    const yaw = Math.atan2(fx, fy); // turns the car's front to +Y
    const A = new THREE.Matrix4().makeScale(this.scale, this.scale, this.scale)
      .multiply(new THREE.Matrix4().makeRotationZ(yaw))
      .multiply(new THREE.Matrix4().makeTranslation(-c[0], -c[1], -floor));
    this.align = A.clone().multiply(this.upright);

    const wheels = this.wheels.map((w, i) => {
      const p = new THREE.Vector3(...w.center).applyMatrix4(A);
      return { src: i, x: p.x, y: p.y, z: p.z, r: w.radius * this.scale };
    });
    const ys = wheels.map((w) => w.y);
    const mid = ys.length ? (Math.max(...ys) + Math.min(...ys)) / 2 : 0;
    const count = {};
    for (const w of wheels) {
      w.steer = w.y > mid && w.y > Math.max(...ys) - w.r;
      let code = (w.y >= mid ? 'F' : 'R') + (two ? '' : w.x < -w.r * 0.3 ? 'L' : w.x > w.r * 0.3 ? 'R' : '');
      count[code] = (count[code] || 0) + 1;
      w.label = (LABELS[code] || code) + (count[code] > 1 ? ` ${count[code]}` : '');
      w.code = code + (count[code] > 1 ? count[code] : '');
    }

    const box = new THREE.Box3();
    for (const p of parts) box.union(new THREE.Box3(new THREE.Vector3(...p.box.min), new THREE.Vector3(...p.box.max)).applyMatrix4(A));
    this.bounds = box;
    const cg = box.min.z + (box.max.z - box.min.z) * 0.38;

    // Which part goes where.
    const taken = new Map(); // part -> [{node, islands}]
    for (const a of assign(this.parts, this.wheels)) {
      if (!taken.has(a.part)) taken.set(a.part, []);
      taken.get(a.part).push({ node: `${a.spin ? 'wheel' : 'susp'}${a.wheel}`, islands: a.islands });
    }
    const column = two ? [] : parts.filter((p) => STEERING_WHEEL.test(p.name) && !taken.has(p));
    const sw = column.length ? union(column.map((p) => p.box)) : null;

    // The bones of the rig. Fixed "pivot" nodes hold tilted axes.
    const nodes = [{ id: 'root', name: 'Drive', parent: null, loc: [0, 0, 0] }];
    if (two) nodes.push({ id: 'lean', name: 'Lean', parent: 'root', loc: [0, 0, 0] });
    nodes.push({ id: 'body', name: 'Body', parent: two ? 'lean' : 'root', loc: [0, 0, cg] });
    if (two) {
      const f = wheels.reduce((a, b) => (b.y > a.y ? b : a));
      const rake = 0.42;
      // The steering axis leans back and passes just behind the front axle.
      nodes.push({ id: 'steerPivot', name: 'Fork', parent: 'body', loc: [0, f.y - 0.05, f.z - cg], rot: [rake, 0, 0], fixed: true });
      nodes.push({ id: 'steer', name: 'Steering', parent: 'steerPivot', loc: [0, 0, 0] });
    }
    if (sw) {
      const b = new THREE.Box3(new THREE.Vector3(...sw.min), new THREE.Vector3(...sw.max)).applyMatrix4(A);
      const p = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3());
      // A tilted disc of diameter x is taller the more upright it stands.
      const tilt = Math.acos(Math.min(1, s.y / Math.max(s.x, 1e-6)));
      nodes.push({ id: 'swheelPivot', name: 'Column', parent: 'body', loc: [p.x, p.y, p.z - cg], rot: [tilt, 0, 0], fixed: true });
      nodes.push({ id: 'swheel', name: 'Steering Wheel', parent: 'swheelPivot', loc: [0, 0, 0] });
    }

    this.group = new THREE.Group();
    this.nodes = {};
    const addNode = (n) => {
      const g = new THREE.Group();
      g.name = n.name;
      g.rotation.order = 'ZYX'; // the same as Blender's XYZ
      g.position.set(...n.loc);
      if (n.rot) g.rotation.set(...n.rot); else n.rot = [0, 0, 0];
      (n.parent ? this.nodes[n.parent] : this.group).add(g);
      this.nodes[n.id] = g;
    };
    nodes.forEach(addNode);
    this.group.updateMatrixWorld(true);
    wheels.forEach((w, i) => {
      const front = two && w.steer;
      const parent = front ? 'steer' : two ? 'body' : 'root';
      const at = new THREE.Matrix4().makeTranslation(w.x, w.y, w.z);
      const local = this.nodes[parent].matrixWorld.clone().invert().multiply(at);
      const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
      local.decompose(p, q, s);
      let susParent = parent;
      if (front) {
        // Undo the fork's tilt, so that suspension moves straight up and the wheel spins on its axle.
        const e = new THREE.Euler().setFromQuaternion(q, 'ZYX');
        const n = { id: `hub${i}`, name: `Hub ${w.code}`, parent, loc: p.toArray(), rot: [e.x, e.y, e.z], fixed: true };
        nodes.push(n); addNode(n);
        susParent = n.id; p.set(0, 0, 0);
      }
      for (const n of [
        { id: `susp${i}`, name: `Suspension ${w.code}`, parent: susParent, loc: p.toArray() },
        { id: `wheel${i}`, name: `Wheel ${w.code}`, parent: `susp${i}`, loc: [0, 0, 0] },
      ]) { nodes.push(n); addNode(n); }
    });
    this.group.updateMatrixWorld(true);
    this.nodeList = nodes;

    // Put the shapes on the rig.
    this.meshes = [];
    this.attach = {};
    let split = false, clash = false;
    const place = (source, geometry, node, id, world) => {
      const mesh = new THREE.Mesh(geometry, source.material);
      mesh.name = source.name;
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(this.nodes[node].matrixWorld).invert().multiply(world);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.userData = { drive_id: id, key: source.key };
      mesh.userData.world = world;
      this.nodes[node].add(mesh);
      this.meshes.push(mesh);
      if (this.attach[id] && this.attach[id] !== node) clash = true;
      this.attach[id] = node;
    };
    for (const p of parts) {
      const s = p.source;
      const world = new THREE.Matrix4().multiplyMatrices(this.align, TO_ZUP).multiply(s.matrix);
      const home = column.includes(p) ? 'swheel' : two && STEER_PART.test(p.name) ? 'steer' : 'body';
      const uses = taken.get(p);
      if (!uses) { place(s, s.geometry, home, s.id, world); continue; }
      if (!uses[0].islands) { place(s, s.geometry, uses[0].node, s.id, world); continue; }
      split = true;
      const owner = new Map();
      uses.forEach((u, k) => u.islands.forEach((i) => owner.set(i, k)));
      islands(p);
      const buckets = uses.map(() => []), rest = [];
      p.triIsland.forEach((isl, t) => (owner.has(isl) ? buckets[owner.get(isl)] : rest).push(t));
      buckets.forEach((tris, k) => tris.length && place(s, subset(s.geometry, p.index, tris), uses[k].node, `${s.id}_w${k}`, world));
      if (rest.length) place(s, subset(s.geometry, p.index, rest), home, `${s.id}_b`, world);
    }
    this.useOriginals = this.fromBlender && !split && !clash && !this.cut;
    if (!this.useOriginals) {
      this.attach = {};
      this.meshes.forEach((m, i) => { m.userData.drive_id = `m${i}`; this.attach[`m${i}`] = this.nodeIdOf(m.parent); });
    }
    this.spec = { halfLength: (box.max.y - box.min.y) / 2, halfWidth: (box.max.x - box.min.x) / 2, bike: two, hasSteeringWheel: !!sw, wheels: wheels.map(({ x, y, r, steer }) => ({ x, y, r, steer })) };
    this.wheelInfo = wheels;
    this.group.children[0].add(underShadow(box, wheels));
    return this;
  }

  nodeIdOf(group) { return Object.keys(this.nodes).find((k) => this.nodes[k] === group); }

  /** The car standing still at the origin, as a GLB whose parts carry their drive_id. */
  async staticGLB() {
    const scene = new THREE.Scene();
    for (const m of this.meshes) {
      const c = new THREE.Mesh(m.geometry, m.material);
      c.name = m.name;
      c.matrixAutoUpdate = false;
      c.matrix.multiplyMatrices(TO_YUP, m.userData.world);
      c.userData = { drive_id: m.userData.drive_id };
      scene.add(c);
    }
    return exportGLB(scene);
  }
}

let soft = null;
/** The dark under a standing car, where no light from the sky gets in. Only for the picture here: it is not exported. */
function underShadow(box, wheels) {
  if (!soft) {
    const c = new OffscreenCanvas(128, 128), g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (const [at, a] of [[0, 1], [0.45, 0.85], [0.75, 0.3], [1, 0]]) r.addColorStop(at, `rgba(0,0,0,${a})`);
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
    soft = new THREE.CanvasTexture(c);
  }
  const all = new THREE.Group();
  const spot = (x, y, w, l, strength) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l), new THREE.MeshBasicMaterial({ map: soft, transparent: true, opacity: strength, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -40, toneMapped: false }));
    m.position.set(x, y, 0.012);
    m.renderOrder = 1;
    all.add(m);
  };
  spot((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, (box.max.x - box.min.x) * 1.12, (box.max.y - box.min.y) * 1.08, 0.62);
  for (const w of wheels) spot(w.x, w.y, Math.max(0.3, w.r * 1.5), w.r * 2.1, 0.75);
  return all;
}

export function exportGLB(scene, animations = []) {
  return new GLTFExporter().parseAsync(scene, { binary: true, animations, onlyVisible: false, maxTextureSize: 4096 });
}

/** The chosen triangles as a geometry of their own, keeping materials and every attribute. */
export function subset(geometry, index, tris) {
  const map = new Map(), order = [], idx = [];
  const groups = geometry.groups;
  const groupOf = (t) => {
    if (!groups.length) return 0;
    const at = t * 3;
    const g = groups.find((q) => at >= q.start && at < q.start + q.count);
    return g ? g.materialIndex || 0 : 0;
  };
  const sorted = groups.length ? tris.map((t) => [groupOf(t), t]).sort((a, b) => a[0] - b[0] || a[1] - b[1]) : tris.map((t) => [0, t]);
  const out = new THREE.BufferGeometry();
  let cur = -1, start = 0;
  for (const [g, t] of sorted) {
    if (groups.length && g !== cur) {
      if (cur >= 0) out.addGroup(start, idx.length - start, cur);
      cur = g; start = idx.length;
    }
    for (let k = 0; k < 3; k++) {
      const v = index[t * 3 + k];
      let n = map.get(v);
      if (n === undefined) { n = order.length; map.set(v, n); order.push(v); }
      idx.push(n);
    }
  }
  if (groups.length) out.addGroup(start, idx.length - start, cur);
  for (const [name, a] of Object.entries(geometry.attributes)) {
    const size = a.itemSize;
    const arr = a.isInterleavedBufferAttribute ? new Float32Array(order.length * size) : new a.array.constructor(order.length * size);
    const raw = a.isInterleavedBufferAttribute ? null : a.array;
    order.forEach((v, i) => {
      for (let c = 0; c < size; c++) arr[i * size + c] = raw ? raw[v * size + c] : a.getComponent(v, c);
    });
    out.setAttribute(name, new THREE.BufferAttribute(arr, size, raw ? a.normalized : false));
  }
  out.setIndex(idx);
  return out;
}

/** A simple car, to try the app without a download. */
export function sampleCar() {
  const g = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ name: 'Paint', color: 0xc8261b, roughness: 0.35, metalness: 0.2 });
  const glass = new THREE.MeshStandardMaterial({ name: 'Glass', color: 0x16202a, roughness: 0.1 });
  const rubber = new THREE.MeshStandardMaterial({ name: 'Rubber', color: 0x1a1a1a, roughness: 0.9 });
  const rim = new THREE.MeshStandardMaterial({ name: 'Rim', color: 0xc9ced3, roughness: 0.3, metalness: 0.8 });
  const lamp = new THREE.MeshStandardMaterial({ name: 'Lamp', color: 0xfff3c8, emissive: 0xfff3c8, emissiveIntensity: 0.6 });
  const tail = new THREE.MeshStandardMaterial({ name: 'Tail Lamp', color: 0x7a0c08, emissive: 0xa01008, emissiveIntensity: 0.6 });
  const add = (geo, mat, name, x, y, z) => {
    const m = new THREE.Mesh(geo, mat); m.name = name; m.position.set(x, y, z); g.add(m); return m;
  };
  // Side profile, front towards +Z, extruded across the car.
  const shell = new THREE.Shape();
  shell.moveTo(-2.05, 0.32);
  const arch = (cx) => { shell.lineTo(cx - 0.42, 0.32); shell.absarc(cx, 0.33, 0.42, Math.PI, 0, true); };
  arch(-1.3); arch(1.3);
  shell.lineTo(2.1, 0.32); shell.lineTo(2.12, 0.6); shell.lineTo(1.95, 0.76); shell.lineTo(0.95, 0.92);
  shell.lineTo(-1.55, 0.96); shell.lineTo(-2.1, 0.9); shell.closePath();
  const extrude = (shape, w, b) => {
    const e = new THREE.ExtrudeGeometry(shape, { depth: w - 2 * b, bevelThickness: b, bevelSize: b * 0.6, bevelSegments: 3, curveSegments: 20 });
    e.translate(0, 0, -(w - 2 * b) / 2);
    e.rotateY(-Math.PI / 2);
    return e;
  };
  add(extrude(shell, 1.78, 0.06), paint, 'Body', 0, 0, 0);
  const cab = new THREE.Shape();
  cab.moveTo(-1.5, 0.93); cab.lineTo(0.85, 0.9); cab.lineTo(0.2, 1.33); cab.lineTo(-0.85, 1.36); cab.closePath();
  add(extrude(cab, 1.44, 0.08), glass, 'Windows', 0, 0, 0);
  add(new THREE.BoxGeometry(1.2, 0.05, 1.0), paint, 'Roof', 0, 1.39, -0.33);
  for (const x of [-0.62, 0.62]) {
    add(new THREE.BoxGeometry(0.34, 0.1, 0.05), lamp, 'Headlight', x, 0.63, 2.15);
    add(new THREE.BoxGeometry(0.4, 0.09, 0.05), tail, 'Taillight', x, 0.78, -2.14);
  }
  const tyre = new THREE.CylinderGeometry(0.33, 0.33, 0.22, 40).rotateZ(Math.PI / 2);
  const hub = new THREE.CylinderGeometry(0.22, 0.22, 0.235, 6).rotateZ(Math.PI / 2);
  for (const [n, x, z] of [['FL', 0.8, 1.3], ['FR', -0.8, 1.3], ['RL', 0.8, -1.3], ['RR', -0.8, -1.3]]) {
    add(tyre, rubber, `Tire_${n}`, x, 0.33, z);
    add(hub, rim, `Rim_${n}`, x, 0.33, z);
  }
  return g;
}
