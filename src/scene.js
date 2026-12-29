// A place the person brought in: a road, a track, a city. You drive on its surfaces.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { TO_ZUP } from './car.js';
import { cleanMaterial } from './materials.js';

const SOFT = /grass|leaf|leaves|foliage|bush|flower|plant|ivy|decal|sky|cloud|fog|smoke|light.?beam|glow/i; // things a car goes through
const ROAD = /road|street|asphalt|tarmac|highway|track|lane|circuit|drive.?way|runway|carriageway/i;

/** A place made from photos: a few big textures over a great many triangles. Its light and shadows are in the pictures already. */
function isScan(object) {
  const mats = new Set();
  let triangles = 0;
  object.traverse((o) => {
    if (!o.isMesh) return;
    [].concat(o.material).forEach((m) => mats.add(m));
    triangles += (o.geometry.index || o.geometry.attributes.position).count / 3;
  });
  const list = [...mats];
  return list.every((m) => m.map && !m.normalMap) && triangles / list.length > 60000 && list.length <= 16;
}
/** Lights a scan evenly, so it looks like its photos and not like crumpled paper. The car's shadow still falls on it. */
function asPhotographed(m) {
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      normal = normalize(mix(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz), 0.85));`)
      .replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb *= 0.78;');
  };
  m.customProgramCacheKey = () => 'scan';
  m.roughness = 1; m.metalness = 0;
  m.needsUpdate = true;
}

export class Place {
  /** scale: metres per unit of the scene. */
  constructor(object, name, { fromBlender = false, scale = 1 } = {}) {
    Object.assign(this, { name, fromBlender, scale });
    object.updateMatrixWorld(true);
    this.object = object;
    const extras = [];
    object.traverse((o) => { if (o.isLight || o.isCamera) extras.push(o); });
    extras.forEach((o) => o.removeFromParent());
    object.traverse((o) => {
      if (!o.isMesh) return;
      o.material = cleanMaterial(o.material);
      o.receiveShadow = true;
      o.castShadow = true;
    });
    this.scan = isScan(object);
    if (this.scan) object.traverse((o) => { if (o.isMesh) { o.castShadow = false; [].concat(o.material).forEach(asPhotographed); } });
    this.group = new THREE.Group(); // Blender axes, metres
    this.turned = new THREE.Group();
    this.turned.matrixAutoUpdate = false;
    this.turned.matrix.copy(TO_ZUP);
    this.turned.add(object);
    this.group.add(this.turned);
    this.collect();
    this.setScale(scale);
  }

  /** Where a part sits in the scene's own file, whatever the scene hangs from now. */
  within(o) {
    const m = new THREE.Matrix4();
    for (let q = o; q && q !== this.turned; q = q.parent) { if (q.matrixAutoUpdate) q.updateMatrix(); m.premultiply(q.matrix); }
    return m;
  }

  /** After the shapes changed: what is solid, and the file sent to Blender. */
  changed() { this.file = null; this.collect(); }

  /** Every solid triangle, in the scene's own units with Z up. */
  collect() {
    const list = [], roads = [];
    let count = 0;
    this.object.traverse((o) => {
      if (!o.isMesh || o.isInstancedMesh || !o.geometry?.attributes?.position?.count) return;
      const mats = [].concat(o.material);
      const label = `${o.name} ${mats.map((m) => m.name).join(' ')}`;
      if (SOFT.test(label) || mats.every((m) => m.alphaTest > 0 || (m.transparent && m.opacity < 0.3))) return;
      list.push(o);
      count += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count);
    });
    if (!list.length) throw new Error('There is nothing to drive on in this scene.');
    const pos = new Float32Array(count * 3), v = new THREE.Vector3(), m = new THREE.Matrix4();
    let at = 0;
    for (const o of list) {
      m.multiplyMatrices(TO_ZUP, this.within(o));
      const p = o.geometry.attributes.position, idx = o.geometry.index;
      const n = idx ? idx.count : p.count, mats = [].concat(o.material), first = at;
      for (let i = 0; i < n; i++) { v.fromBufferAttribute(p, idx ? idx.getX(i) : i).applyMatrix4(m).toArray(pos, at); at += 3; }
      const spans = Array.isArray(o.material) ? o.geometry.groups.map((g) => [g.start, g.count, mats[g.materialIndex]?.name]) : [[0, n, mats[0].name]];
      for (const [s, c, name] of spans) if (ROAD.test(name || '') || ROAD.test(o.name)) roads.push([first / 3 + s, c]);
    }
    this.solid = new THREE.BufferGeometry();
    this.solid.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.bvh = new MeshBVH(this.solid, { indirect: true });
    this.solid.computeBoundingBox();
    this.roads = roads;
  }

  setScale(k) {
    this.scale = k;
    this.group.scale.setScalar(k);
    this.group.updateMatrixWorld(true);
    const b = this.solid.boundingBox;
    this.size = Math.max(b.max.x - b.min.x, b.max.y - b.min.y) * k;
    this.last = 0;
  }

  ray(x, y, z, dx, dy, dz, far) {
    const k = this.scale;
    this._ray ||= new THREE.Ray();
    this._ray.origin.set(x / k, y / k, z / k);
    this._ray.direction.set(dx, dy, dz);
    const hit = this.bvh.raycastFirst(this._ray, THREE.DoubleSide, 0, far / k);
    return hit ? { distance: hit.distance * k, normal: hit.face.normal } : null;
  }

  /** Ground under a point. from: look down from this height, so bridges and roofs above are ignored. */
  height(x, y, from = this.solid.boundingBox.max.z * this.scale + 1) {
    const hit = this.ray(x, y, from + 0.55, 0, 0, -1, 1e6);
    return hit ? from + 0.55 - hit.distance : null;
  }

  /** The direction with the most room, which in a street is along the street. */
  openWay({ x, y, z }) {
    let best = [0, 0];
    for (let i = 0; i < 24; i++) {
      const yaw = (i / 24) * Math.PI * 2, dx = -Math.sin(yaw), dy = Math.cos(yaw);
      const wall = this.ray(x, y, z + 0.8, dx, dy, 0, 200)?.distance ?? 200;
      let room = 0, last = z;
      for (let d = 1; d < wall; d += 1) { // up to a kerb, a drop or a wall
        const h = this.height(x + dx * d, y + dy * d, last);
        if (h === null || Math.abs(h - last) > 0.11) break;
        last = h; room = d;
      }
      if (room > best[0]) best = [room, yaw];
    }
    return best[1];
  }

  /** A sensible first spot: the middle of something called a road, or the middle of the scene. */
  firstSpot() {
    const pos = this.solid.attributes.position.array, b = this.solid.boundingBox, k = this.scale;
    const cx = (b.min.x + b.max.x) / 2, cy = (b.min.y + b.max.y) / 2;
    let best = null;
    const a = new THREE.Vector3(), c = new THREE.Vector3(), d = new THREE.Vector3(), n = new THREE.Vector3();
    for (const [s, count] of this.roads) {
      const jump = Math.max(1, Math.floor(count / 3 / 3000)) * 3;
      for (let i = s; i < s + count; i += jump) {
        a.fromArray(pos, i * 3); c.fromArray(pos, i * 3 + 3); d.fromArray(pos, i * 3 + 6);
        n.copy(c).sub(a).cross(d.clone().sub(a));
        const area = n.length();
        if (area < 1e-9 || Math.abs(n.z / area) < 0.9) continue;
        const mx = (a.x + c.x + d.x) / 3, my = (a.y + c.y + d.y) / 3, mz = (a.z + c.z + d.z) / 3;
        const score = Math.hypot(mx - cx, my - cy);
        if (best && score >= best.score) continue;
        // Skip undersides, and road that lies beneath something else.
        const top = this.height(mx * k, my * k, mz * k + 0.5);
        if (top === null || Math.abs(top - mz * k) > 0.12) continue;
        best = { score, x: mx * k, y: my * k, z: top };
      }
    }
    if (best) return { x: best.x, y: best.y, z: best.z, yaw: this.openWay(best) };
    for (let r = 0; r <= 0.5; r += 0.05) for (let q = 0; q < 8; q++) {
      const x = (cx + Math.cos(q * 0.785) * r * (b.max.x - b.min.x)) * k, y = (cy + Math.sin(q * 0.785) * r * (b.max.y - b.min.y)) * k;
      const z = this.height(x, y);
      if (z !== null && z < (b.min.z + (b.max.z - b.min.z) * 0.5) * k + 0.5) return { x, y, z, yaw: this.openWay({ x, y, z }) };
    }
    return { x: cx * k, y: cy * k, z: this.height(cx * k, cy * k) ?? b.min.z * k, yaw: 0 };
  }

  /** Where a pointer ray (in metres, Blender axes) meets the scene. */
  pick(origin, direction) {
    const r = this.ray(origin.x, origin.y, origin.z, direction.x, direction.y, direction.z, 1e6);
    return r && origin.clone().addScaledVector(direction, r.distance);
  }

  dispose() { this.solid.dispose(); }
}
