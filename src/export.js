import * as THREE from 'three';
import { at } from './drive.js';
import { exportGLB, TO_YUP } from './car.js';
import { groundMesh } from './world.js';

/** Everything Blender needs to rebuild the drive. away: for another computer, which does not have the open Blender scene. */
export async function takeFiles(car, take, name, withCamera, withScene = true, away = false) {
  const tracks = {};
  take.channels.forEach((c, i) => {
    if (!withCamera && c.startsWith('cam.')) return;
    tracks[c] = take.frames.map((f) => +f[i].toFixed(6));
  });
  const files = {};
  const json = {
    app: 'EasyToAnimate', version: 1, name, rate: take.rate, frames: take.frames.length,
    useOriginals: car.useOriginals && !away, align: car.align.toArray(),
    nodes: car.nodeList, attach: car.attach, tracks, height: car.bounds.max.z,
  };
  if (!json.useOriginals) { files['car.glb'] = new Uint8Array(await car.staticGLB()); json.model = 'car.glb'; }
  const place = take.place;
  if (place) {
    // The drive uses the scene's own places, so in Blender it lands on the same road.
    json.placement = new THREE.Matrix4().makeScale(1 / place.scale, 1 / place.scale, 1 / place.scale).toArray();
    json.sceneFromBlender = place.fromBlender;
    if ((away || !place.fromBlender) && withScene) {
      place.file ||= new Uint8Array(await exportGLB(place.object));
      files['scene.glb'] = place.file;
      json.scene = 'scene.glb';
    }
  }
  const ground = groundMesh(take);
  if (ground) {
    const s = new THREE.Scene();
    ground.applyMatrix4(TO_YUP);
    s.add(ground);
    files['ground.glb'] = new Uint8Array(await exportGLB(s));
    json.ground = 'ground.glb';
  }
  files['drive.json'] = new TextEncoder().encode(JSON.stringify(json));
  return files;
}

/** One GLB with the car and its animation inside, for other programs. */
export async function animatedGLB(car, take, name, fps = 30) {
  const scene = new THREE.Scene();
  const holder = new THREE.Group();
  holder.name = name;
  holder.rotation.x = -Math.PI / 2;
  scene.add(holder);
  const copies = {};
  for (const n of car.nodeList) {
    const g = new THREE.Group();
    g.name = `${n.name}`.replace(/\s+/g, '_');
    g.position.set(...n.loc);
    g.quaternion.setFromEuler(new THREE.Euler(...n.rot, 'ZYX'));
    (n.parent ? copies[n.parent] : holder).add(g);
    copies[n.id] = g;
  }
  for (const m of car.meshes) {
    const c = new THREE.Mesh(m.geometry, m.material);
    c.name = m.name; c.matrixAutoUpdate = false; c.matrix.copy(m.matrix);
    copies[car.nodeIdOf(m.parent)].add(c);
  }
  const seconds = (take.frames.length - 1) / take.rate;
  const count = Math.max(2, Math.round(seconds * fps) + 1);
  const times = Array.from({ length: count }, (_, i) => i / fps);
  const rows = times.map((t) => at(take, t));
  const clipTracks = [];
  for (const n of car.nodeList) {
    const idx = (k) => take.channels.indexOf(`${n.id}.${k}`);
    const l = ['lx', 'ly', 'lz'].map(idx), r = ['rx', 'ry', 'rz'].map(idx);
    if (l.some((i) => i >= 0)) {
      clipTracks.push(new THREE.VectorKeyframeTrack(`${copies[n.id].uuid}.position`, times, rows.flatMap((f) => l.map((i, a) => n.loc[a] + (i >= 0 ? f[i] : 0)))));
    }
    if (r.some((i) => i >= 0)) {
      const q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'ZYX'), last = new THREE.Quaternion();
      clipTracks.push(new THREE.QuaternionKeyframeTrack(`${copies[n.id].uuid}.quaternion`, times, rows.flatMap((f) => {
        e.set(...r.map((i) => (i >= 0 ? f[i] : 0)), 'ZYX');
        q.setFromEuler(e);
        if (q.dot(last) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
        last.copy(q);
        return q.toArray();
      })));
    }
  }
  return new Uint8Array(await exportGLB(scene, [new THREE.AnimationClip(name, -1, clipTracks)]));
}
