// Runs a drive and records it. A "frame" is one flat row of numbers, one per channel.
import { Vehicle, STEP, SAMPLE_RATE, MAPS } from './physics.js';

const CAM = ['cam.lx', 'cam.ly', 'cam.lz', 'cam.rx', 'cam.ry', 'cam.rz', 'cam.fov'];
export const CAMERAS = ['Chase', 'Close', 'Low', 'Driver'];

export class Drive {
  constructor(car, style, map, place = null, start = null, real = null) {
    this.car = car;
    this.map = map;
    this.v = new Vehicle(car.spec, style, map, place, start, real);
    this.place = place;
    this.height = (x, y) => (place ? place.height(x, y, this.v.z + 1) ?? this.v.z : MAPS[map].height ? MAPS[map].height(x, y) : 0);
    this.size = Math.max(1.6, car.bounds.max.y - car.bounds.min.y);
    this.top = car.bounds.max.z;
    this.cameraMode = 0;
    this.reset();
  }

  reset() {
    this.v.reset();
    this.frames = [];
    this.recording = false;
    this.acc = 0; this.tick = 0;
    this.lookX = 0; this.lookY = 0;
    this.cam = { yaw: this.v.yaw, vyaw: 0, z: null, pull: 0, rz: this.v.yaw, fov: 46, room: 1 };
    this.channels = null;
    this.prev = this.cur = this.sample();
  }

  sample() {
    const pose = this.v.pose();
    const names = [], row = [];
    for (const [node, ch] of Object.entries(pose)) for (const [k, val] of Object.entries(ch)) { names.push(`${node}.${k}`); row.push(val); }
    row.push(...this.camera());
    this.channels ||= [...names, ...CAM];
    return Float64Array.from(row);
  }

  camera() {
    const v = this.v, dt = 1 / SAMPLE_RATE;
    const mode = CAMERAS[this.cameraMode];
    const turn = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    const c = this.cam;
    const sp = Math.hypot(v.vx, v.vy);
    const L = this.size;

    // Stay behind the car. In a slide, lean a little towards where it is really going.
    let aim = v.yaw;
    if (v.speed > 3) aim += turn(Math.atan2(-v.vx, v.vy) - v.yaw) * 0.4;
    // A soft spring: it swings after the car in a turn and settles without wobbling.
    const k = 4.2;
    c.vyaw += (k * k * turn(aim - c.yaw) - 2 * k * (c.vyaw - v.r * 0.55)) * dt;
    c.yaw += c.vyaw * dt;
    // The road's height, without the bumps. Braking and speeding up change the distance a little.
    c.z = c.z === null ? v.z : c.z + (v.z - c.z) * (1 - Math.exp(-6 * dt));
    c.pull += (Math.max(-6, Math.min(9, v.aLong)) - c.pull) * (1 - Math.exp(-2.5 * dt));

    const look = this.lookX * 2.8;
    let px, py, pz, tx, ty, tz, fov;
    if (mode === 'Driver') {
      const yaw = v.yaw - look, cs = Math.cos(v.yaw), sn = Math.sin(v.yaw), y0 = L * 0.03;
      px = v.x - y0 * sn; py = v.y + y0 * cs; pz = v.z + this.top * 0.86 + v.heave * 0.5;
      tx = px - Math.sin(yaw) * 10; ty = py + Math.cos(yaw) * 10; tz = pz + 10 * Math.tan(v.pitch - this.lookY * 0.4) - 0.5;
      fov = 68;
    } else {
      const [far, high, wide] = { Chase: [1.28, 0.3, 46], Close: [0.98, 0.24, 54], Low: [1.05, 0.06, 56] }[mode];
      const yaw = c.yaw - look;
      let dist = L * far + 0.5 + c.pull * 0.045 * L / 4.5;
      if (this.place) { // come closer rather than go behind a wall
        const hit = this.place.ray(v.x, v.y, v.z + this.top + 0.35, Math.sin(yaw), -Math.cos(yaw), 0, dist + 0.4);
        const room = hit ? Math.max(0.35, (hit.distance - 0.4) / dist) : 1;
        c.room += (room - c.room) * (1 - Math.exp(-(room < c.room ? 14 : 2) * dt));
        dist *= c.room;
      }
      px = v.x + Math.sin(yaw) * dist;
      py = v.y - Math.cos(yaw) * dist;
      pz = Math.max(c.z + this.top * 0.75 + high * L * 0.55 + this.lookY * L * 0.45, this.height(px, py) + 0.25);
      // Look past the car, into the turn, so the road ahead has room in the picture.
      const ahead = L * 0.45 * Math.cos(look) * Math.min(1, sp / 8 + 0.3) * (v.speed < -1 ? -0.5 : 1);
      tx = v.x - Math.sin(v.yaw) * ahead * 0.6 - Math.sin(c.yaw) * ahead * 0.4;
      ty = v.y + Math.cos(v.yaw) * ahead * 0.6 + Math.cos(c.yaw) * ahead * 0.4;
      tz = c.z + (v.z - c.z) * 0.5 + this.top * 0.62;
      fov = wide + Math.min(12, sp * 0.26);
    }
    c.fov += (fov - c.fov) * (1 - Math.exp(-3 * dt));
    const dx = tx - px, dy = ty - py, dz = tz - pz;
    const rx = Math.atan2(dz, Math.hypot(dx, dy)) + Math.PI / 2;
    c.rz += turn(Math.atan2(dy, dx) - Math.PI / 2 - c.rz);
    return [px, py, pz, rx, 0, c.rz, c.fov];
  }

  advance(dt, inp) {
    this.lookX += (inp.lookX - this.lookX) * (1 - Math.exp(-8 * dt));
    this.lookY += (inp.lookY - this.lookY) * (1 - Math.exp(-8 * dt));
    if (!this.recording && (inp.throttle > 0.05 || inp.brake > 0.05)) {
      this.recording = true;
      this.frames = [this.cur];
    }
    this.acc += Math.min(dt, 0.1);
    const every = Math.round(1 / STEP / SAMPLE_RATE);
    while (this.acc >= STEP) {
      this.acc -= STEP;
      this.v.step(inp, STEP);
      if (++this.tick % every === 0) {
        this.prev = this.cur;
        this.cur = this.sample();
        if (this.recording) this.frames.push(this.cur);
      }
    }
    const t = ((this.tick % every) * STEP + this.acc) * SAMPLE_RATE;
    return mix(this.prev, this.cur, Math.min(1, t));
  }

  get seconds() { return Math.max(0, this.frames.length - 1) / SAMPLE_RATE; }
  take() { return { channels: this.channels, frames: this.frames, rate: SAMPLE_RATE, map: this.map, place: this.place }; }
}

export function mix(a, b, t) {
  const o = new Float64Array(a.length);
  for (let i = 0; i < o.length; i++) o[i] = a[i] + (b[i] - a[i]) * t;
  return o;
}
export function at(take, seconds) {
  const f = Math.max(0, Math.min(take.frames.length - 1, seconds * take.rate));
  const i = Math.min(Math.floor(f), Math.max(0, take.frames.length - 2));
  return mix(take.frames[i], take.frames[Math.min(i + 1, take.frames.length - 1)], f - i);
}

/** Moves the rig (and, if given, a camera) to one recorded row. */
export function applyRow(car, channels, row, camera) {
  channels.forEach((c, i) => {
    const [node, k] = c.split('.');
    const o = node === 'cam' ? camera : car.nodes[node];
    if (!o) return;
    if (k === 'fov') { if (o.fov !== row[i]) { o.fov = row[i]; o.updateProjectionMatrix(); } return; }
    const rest = node === 'cam' ? 0 : car.nodeList.find((n) => n.id === node).loc['xyz'.indexOf(k[1])];
    if (k[0] === 'l') o.position[k[1]] = rest + row[i];
    else o.rotation[k[1]] = row[i];
  });
}
