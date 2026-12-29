// Vehicle simulation. Metres, seconds, radians. Z is up, the car looks along +Y
// and +X is its right side (the same axes Blender uses).
const G = 9.81;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);

// front, rear: tyre grip. help: how much the car steers itself into a slide.
// calm: how fast it may turn. angle: the slide (radians) it is held at. loose: rear grip that is left under full power.
export const STYLES = {
  normal: { label: 'Normal', accel: 5.2, top: 50, front: 1.0, rear: 1.12, hand: 0.5, help: 0.55, calm: 1.05, loose: 1, angle: 0.18 },
  sport: { label: 'Sport', accel: 9, top: 80, front: 1.35, rear: 1.5, hand: 0.5, help: 0.5, calm: 1.15, loose: 0.93, angle: 0.3 },
  drift: { label: 'Drift', accel: 9.5, top: 55, front: 1.15, rear: 1.12, hand: 0.4, help: 0.8, calm: 1.6, loose: 0.62, angle: 0.65 },
};

export const MAPS = {
  flat: { label: 'Flat lot', height: null },
  hills: { label: 'Hills and jumps', height: hillsHeight },
};

const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
// Ramps: rise along +Y to a lip, then a sheer drop.
export const RAMPS = [
  { x: 0, y: 45, w: 7, len: 11, h: 1.5 },
  { x: -38, y: 70, w: 8, len: 16, h: 2.8 },
  { x: 42, y: 30, w: 7, len: 9, h: 1.0 },
];
export function hillsHeight(x, y) {
  const r = Math.hypot(x, y);
  // Level around the start and around the ramps, rolling further out.
  const roll = smooth((r - 95) / 70);
  let h = roll * (3.2 * Math.sin(x * 0.035) * Math.cos(y * 0.031) + 1.4 * Math.sin(y * 0.06 + 1) + 2.2);
  for (const p of RAMPS) {
    if (Math.abs(x - p.x) < p.w / 2 && y > p.y && y < p.y + p.len) {
      const t = (y - p.y) / p.len;
      h = Math.max(h, p.h * t * (0.45 + 0.55 * t));
    }
  }
  return h;
}

/** A real car's figures (from realcars.js) in a driving style: the style only changes how the rear holds on. */
function realStyle(car, style) {
  const s = STYLES[style], drift = style === 'drift';
  const spin = car.drive === 'f' ? 1 : car.drive === 'a' ? (1 + car.loose) / 2 : car.loose; // a pushed rear lets go, a pulled one does not
  return { ...s, real: car, front: car.grip, rear: car.grip * (s.rear / s.front), loose: drift ? s.loose : style === 'sport' ? spin : (1 + spin) / 2 };
}

/** spec: { wheels:[{x,y,r,steer}], bike, steerGear } */
export class Vehicle {
  /** place: { height(x, y, from), ray(...) } from an imported scene. start: { x, y, z, yaw } */
  constructor(spec, style = 'normal', map = 'flat', place = null, start = null, real = null) {
    this.spec = spec;
    this.style = real ? realStyle(real, style) : STYLES[style];
    // How the body sits on its springs.
    this.ride = real || { hz: 1.9, damp: 0.38, dive: 0.0042, roll: 0.0062, travel: 0.13, cg: 0.53 };
    this.most = real ? 60 : 0; // the hardest push there can be, m/s²
    this.place = place;
    this.start = start || { x: 0, y: 0, yaw: 0 };
    this.height = place ? (x, y) => this.placeHeight(x, y) : MAPS[map].height || (() => 0);
    const ys = spec.wheels.map((w) => w.y);
    const xs = spec.wheels.map((w) => w.x);
    this.front = ys.length ? Math.max(...ys) : 1.3;
    this.rear = ys.length ? Math.min(...ys) : -1.3;
    if (this.front - this.rear < 0.3) { this.front = 1.3; this.rear = -1.3; }
    this.base = this.front - this.rear;
    this.half = xs.length ? Math.max(0.3, ...xs.map(Math.abs)) : 0.75;
    this.reset();
  }

  reset() {
    Object.assign(this, {
      x: this.start.x, y: this.start.y, z: this.start.z || 0, yaw: this.start.yaw, pitch: 0, roll: 0,
      vx: 0, vy: 0, vz: 0, r: 0, pitchRate: 0, air: false, airTime: 0,
      steer: 0, gas: 0, stop: 0, lean: 0, aLong: 0, aRight: 0,
      heave: 0, vHeave: 0, bPitch: 0, vPitch: 0, bRoll: 0, vRoll: 0,
      slip: 0, speed: 0,
    });
    this.z = this.height(this.x, this.y);
    this.wheels = this.spec.wheels.map((w) => ({ angle: 0, omega: 0, susp: 0, turn: 0, rear: w.y < (this.front + this.rear) / 2 }));
  }

  /** Off the edge of a scene the ground carries on level. */
  placeHeight(x, y) {
    const h = this.place.height(x, y, this.z);
    return h === null ? this.z : Math.max(h, this.z - 60);
  }

  ground(lx, ly) {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    return this.height(this.x + lx * c - ly * s, this.y + lx * s + ly * c);
  }

  /** Tyre and steering forces. vf: forward, vl: to the left, r: turning left. */
  tyres(vf, vl, inp, dt) {
    const S = this.style, L = this.base, a = this.front, b = -this.rear, R = S.real;
    const press = R ? 1 + R.down * vf * vf : 1; // wings push the tyres down
    const gF = S.front * press, gR = S.rear * press;
    let r = this.r;
    const total = Math.hypot(vf, vl);
    const slide = total > 2.5 ? Math.atan2(vl, Math.abs(vf)) : 0;

    // Steering: hands take time, and at speed the wheels only turn as far as the grip allows.
    const limit = Math.min(0.6, Math.atan((L * gF * G * 0.95) / Math.max(1, vf * vf)) + 0.045);
    const want = -inp.steer;
    const catching = want * slide > 0 && Math.abs(slide) > 0.08;
    let target = want * (catching ? Math.max(limit, 0.5) : limit);
    if (vf > 4 && Math.abs(slide) > 0.05) target += S.help * (slide - Math.sign(slide) * 0.05);
    target = clamp(target, -0.65, 0.65);
    const fast = 3.2 / (1 + total * 0.035);
    this.steer += clamp((target - this.steer) * ease(11, dt), -fast * dt, fast * dt);
    const delta = this.steer;

    this.gas += (inp.throttle - this.gas) * ease(inp.throttle > this.gas ? 5 : 9, dt);
    this.stop += (inp.brake - this.stop) * ease(16, dt);
    let drive = 0, brake = 0;
    if (vf < -0.5) brake += 15 * this.gas;
    else if (R) drive += Math.min(R.pull, R.power / Math.max(vf, 1)) * this.gas * clamp((R.top - vf) * 2 + 1, 0, 1);
    else drive += S.accel * this.gas * Math.max(0, 1 - (vf / S.top) ** 2);
    if (vf > 0.5) brake += (R ? R.brake * (1 + (press - 1) * 0.55) : 16) * this.stop;
    else if (this.stop > 0.02) drive -= 4 * this.stop * Math.max(0, 1 - (vf / 10) ** 2);
    if (inp.handbrake) { brake += 5.5; drive *= 0.3; }
    brake += 0.12 + (R ? R.drag : 0.0006) * vf * vf + 0.7 * Math.max(0, 1 - 6 * Math.max(this.gas, this.stop));

    const n = 4, h = dt / n;
    let side = 0;
    for (let i = 0; i < n; i++) {
      const sp = Math.hypot(vf, vl), dir = vf < 0 ? -1 : 1, ref = Math.max(Math.abs(vf), 0.6);
      const loadF = clamp((G * b) / L - (this.aLong * this.ride.cg * 0.8) / L, G * 0.15, G * 0.85);
      const loadR = G - loadF;
      const curve = (slip) => -Math.sin(1.4 * Math.atan(10.5 * slip));
      let gripR = gR * (inp.handbrake ? S.hand : 1);
      gripR *= 1 - (1 - S.loose) * this.gas * clamp(Math.abs(slide) * 6 + Math.abs(inp.steer) * 0.7, 0, 1);
      const fyF = curve(Math.atan2(vl + a * r, ref) - delta * dir) * gF * loadF;
      const fyR = curve(Math.atan2(vl - b * r, ref)) * gripR * loadR;
      side += (fyF + fyR) / n;
      // Fast: real forces. Slow: the car simply rolls round its rear axle.
      const w = smooth((sp - 1.5) / 3.5);
      const k2 = a * b * 1.1;
      const dynL = vl + (fyF * Math.cos(delta) + fyR - r * vf) * h;
      const dynR = r + ((a * fyF * Math.cos(delta) - b * fyR) / k2) * h;
      const kinR = (vf * Math.tan(delta)) / L;
      const slow = clamp(b * kinR - vl, -gR * G * h, gR * G * h);
      vf += (drive - fyF * Math.sin(delta) * w + r * vl * w - G * Math.sin(this.pitch)) * h;
      const cut = brake * h;
      vf = Math.abs(vf) <= cut && Math.abs(drive) < 0.3 ? 0 : vf - Math.sign(vf) * Math.min(cut, Math.abs(vf));
      vl = w * dynL + (1 - w) * (vl + slow);
      r = w * dynR + (1 - w) * (r + (kinR - r) * ease(14, h));
      // Stability control: ease off a spin the grip could not hold.
      const cap = (S.calm * (inp.handbrake ? 1.8 : 1) * gF * G) / Math.max(sp, 4);
      if (Math.abs(r) > cap) r += (Math.sign(r) * cap - r) * ease(7, h);
      if (vf > 1 && sp > 4) {
        const now = Math.atan2(vl, vf), over = Math.abs(now) - S.angle - (inp.handbrake ? 0.7 : 0);
        const path = (fyF + fyR) / sp + Math.sign(now) * over * 2.5;
        if (over > 0 && (path - r) * now > 0) r += (path - r) * ease(9, h);
      }
    }
    this.r = r;
    return { vf, vl, side };
  }

  /** Keeps the car out of buildings and barriers. */
  walls() {
    const len = this.spec.halfLength || this.base * 0.8, wid = this.spec.halfWidth || this.half + 0.1;
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    const feel = [[0, 1], [0, -1], [1, 0], [-1, 0], [0.72, 1], [-0.72, 1], [0.72, -1], [-0.72, -1]];
    for (const [fx, fy] of feel) {
      const lx = fx * wid, ly = fy * len, reach = Math.hypot(lx, ly);
      const dx = (lx * c - ly * s) / reach, dy = (lx * s + ly * c) / reach;
      const lift = 0.5 + (ly / 1) * Math.tan(this.pitch) * 0.5;
      const hit = this.place.ray(this.x, this.y, this.z + Math.max(0.35, lift), dx, dy, 0, reach);
      if (!hit) continue;
      let { x: nx, y: ny, z: nz } = hit.normal;
      if (Math.abs(nz) > 0.6) continue; // a slope to drive up, not a wall
      const n = Math.hypot(nx, ny); nx /= n; ny /= n;
      if (nx * dx + ny * dy > 0) { nx = -nx; ny = -ny; }
      const deep = (reach - hit.distance) * -(nx * dx + ny * dy);
      this.x += nx * deep; this.y += ny * deep;
      const into = this.vx * nx + this.vy * ny;
      if (into >= 0) continue;
      this.vx -= nx * into * 1.18; this.vy -= ny * into * 1.18;
      this.vx *= 0.995; this.vy *= 0.995; // scraping
      // A knock away from the middle turns the car.
      const arm = (dx * reach) * ny - (dy * reach) * nx;
      this.r += clamp((arm * -into * 0.25) / (len * len), -1.2, 1.2);
      this.vPitch += fx === 0 ? into * 0.03 * fy : 0;
    }
  }

  step(inp, dt) {
    const S = this.style;
    const fx = -Math.sin(this.yaw), fy = Math.cos(this.yaw);
    let vf = this.vx * fx + this.vy * fy;
    let vl = -this.vx * fy + this.vy * fx;
    const vf0 = vf;
    let side = 0;
    // The forces already account for the turning of the car, so turn the car with them.
    if (!this.air) ({ vf, vl, side } = this.tyres(vf, vl, inp, dt));
    else this.r *= 1 - 0.4 * dt;
    this.yaw += this.r * dt;
    if (this.air) {
      this.x += this.vx * dt;
      this.y += this.vy * dt;
    } else {
      const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
      this.vx = -vf * s - vl * c;
      this.vy = vf * c - vl * s;
      this.x += this.vx * dt;
      this.y += this.vy * dt;
    }
    if (this.place) this.walls();
    const speed = Math.abs(vf);
    const vr = -vl;

    // Follow the ground, or fly when it falls away faster than gravity.
    const hf = this.ground(0, this.front), hb = this.ground(0, this.rear);
    const mid = (this.front + this.rear) / 2;
    const hl = this.ground(-this.half, mid), hr = this.ground(this.half, mid);
    const t = -this.rear / this.base;
    const g = hb + (hf - hb) * t;
    const slope = Math.atan2(hf - hb, this.base);
    const bank = this.spec.bike ? 0 : -Math.atan2(hr - hl, 2 * this.half);
    this.vz -= G * dt;
    const zNext = this.z + this.vz * dt;
    if (zNext > g + 0.015) {
      this.air = true;
      this.airTime += dt;
      this.z = zNext;
      const nose = Math.atan2(this.vz, Math.max(4, speed)) * 0.6;
      this.pitch += (nose - this.pitch) * ease(1.6, dt);
      this.roll += (0 - this.roll) * ease(1.2, dt);
    } else {
      const rise = clamp((g - this.z) / dt, -12, 12);
      if (this.air) {
        const hit = clamp(this.vz - vf * Math.tan(slope), -9, 0);
        this.vHeave += hit * 0.55;
        this.air = false;
        this.airTime = 0;
        this.vz = vf * Math.tan(slope);
      } else {
        this.vz += (rise - this.vz) * ease(40, dt);
      }
      // A kerb lifts the wheels at once and the body a moment later.
      const bump = g - this.z - vf * Math.tan(this.pitch) * dt;
      if (Math.abs(bump) > 0.012) this.heave = clamp(this.heave - bump * 0.8, -this.ride.travel, this.ride.travel * 0.62);
      this.z = g;
      this.pitch += (slope - this.pitch) * ease(22, dt);
      this.roll += (bank - this.roll) * ease(22, dt);
    }

    // Body movement on its springs.
    const D = this.ride;
    const aLong = this.air ? 0 : clamp((vf - vf0) / dt, -(this.most || 17), this.most || 14);
    const aRight = this.air ? 0 : clamp(Math.hypot(vf, vl) < 3 ? -this.r * vf : -side, -(this.most || 14), this.most || 14);
    this.aLong += (aLong - this.aLong) * ease(12, dt);
    this.aRight += (aRight - this.aRight) * ease(12, dt);
    const spring = (pos, vel, target, hz, damp) => {
      const w = 2 * Math.PI * hz;
      vel += (w * w * (target - pos) - 2 * damp * w * vel) * dt;
      return [pos + vel * dt, vel];
    };
    [this.heave, this.vHeave] = spring(this.heave, this.vHeave, this.air ? D.travel * 0.4 : 0, D.hz, D.damp);
    if (this.heave < -D.travel) { this.heave = -D.travel; this.vHeave = Math.max(0, this.vHeave); }
    [this.bPitch, this.vPitch] = spring(this.bPitch, this.vPitch, this.aLong * D.dive, D.hz * 0.8, D.damp + 0.04);
    [this.bRoll, this.vRoll] = spring(this.bRoll, this.vRoll, this.spec.bike ? 0 : -this.aRight * D.roll, D.hz * 0.77, D.damp + 0.04);
    if (this.spec.bike) {
      const lean = clamp(Math.atan(this.aRight / G), -0.9, 0.9);
      this.lean += (lean - this.lean) * ease(6, dt);
    }

    // Wheels.
    const burn = inp.throttle > 0.5 && !this.air && (inp.handbrake || (Math.abs(vr) > 1.5 && S.loose < 0.9));
    this.spec.wheels.forEach((w, i) => {
      const st = this.wheels[i];
      // Outer wheels travel further, and the inner front wheel turns in more.
      let omega = (vf + this.r * w.x) / w.r;
      st.turn = 0;
      if (w.steer) {
        const t = Math.tan(this.steer);
        st.turn = Math.atan2(this.base * t, this.base + w.x * t);
      }
      if (st.rear && burn) omega = Math.max(omega, 0) + (14 * inp.throttle) / w.r;
      else if (st.rear && inp.handbrake) omega = 0;
      else if (this.air) omega = st.omega + (st.rear ? inp.throttle * 30 * dt : 0);
      st.omega += (omega - st.omega) * ease(this.air ? 60 : 18, dt);
      st.angle -= st.omega * dt;
      let susp = -0.07;
      if (!this.air) {
        const plane = this.z + w.y * Math.tan(this.pitch) - w.x * Math.tan(this.roll);
        susp = clamp(this.ground(w.x, w.y) - plane, -0.1, 0.12);
      }
      st.susp += (susp - st.susp) * ease(30, dt);
    });
    this.slip = vr;
    this.speed = vf;
  }

  /** The value of every animated channel, by rig part. */
  pose() {
    const out = {
      root: { lx: this.x, ly: this.y, lz: this.z, rx: this.pitch, ry: this.roll, rz: this.yaw },
      body: { lz: this.heave, rx: this.bPitch, ry: this.bRoll },
    };
    if (this.spec.bike) {
      out.lean = { ry: this.lean };
      out.steer = { rz: this.steer * 0.9 };
    }
    if (this.spec.hasSteeringWheel) out.swheel = { rz: this.steer * 7 };
    this.spec.wheels.forEach((w, i) => {
      const st = this.wheels[i];
      let lz = st.susp;
      // A bike's wheels hang from its body, so take the body's movement back out.
      if (this.spec.bike) lz -= this.heave + Math.sin(this.bPitch) * w.y;
      out[`susp${i}`] = { lz, rz: w.steer && !this.spec.bike ? st.turn : 0 };
      out[`wheel${i}`] = { rx: st.angle };
    });
    return out;
  }
}

export const STEP = 1 / 120;
export const SAMPLE_RATE = 60;
