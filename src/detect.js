// Finds the wheels of a car model. Works on plain arrays in rig axes
// (Z up) but with the model's own forward direction still unknown.
//
// part: { id, name, pos: Float32Array (world, Z up), index: Uint32Array }

export function boxOf(pos, verts) {
  const b = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  const n = verts ? verts.length : pos.length / 3;
  for (let i = 0; i < n; i++) {
    const v = verts ? verts[i] : i;
    for (let a = 0; a < 3; a++) {
      const p = pos[v * 3 + a];
      if (p < b.min[a]) b.min[a] = p;
      if (p > b.max[a]) b.max[a] = p;
    }
  }
  return finish(b);
}
export function finish(b) {
  b.size = b.max.map((m, a) => m - b.min[a]);
  b.center = b.max.map((m, a) => (m + b.min[a]) / 2);
  return b;
}
export function union(boxes) {
  const b = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (const o of boxes) for (let a = 0; a < 3; a++) {
    b.min[a] = Math.min(b.min[a], o.min[a]);
    b.max[a] = Math.max(b.max[a], o.max[a]);
  }
  return finish(b);
}

/** Splits a part into its loose pieces (vertices at the same place count as joined). */
export function islands(part) {
  if (part.islands) return part.islands;
  const { pos, index } = part;
  const nv = pos.length / 3;
  const parent = new Uint32Array(nv);
  for (let i = 0; i < nv; i++) parent[i] = i;
  const find = (i) => {
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  };
  const join = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[b] = a; };
  const box = part.box;
  const q = 1e5 / Math.max(1e-9, ...box.size);
  const seen = new Map();
  for (let i = 0; i < nv; i++) {
    const k = `${Math.round((pos[i * 3] - box.min[0]) * q)},${Math.round((pos[i * 3 + 1] - box.min[1]) * q)},${Math.round((pos[i * 3 + 2] - box.min[2]) * q)}`;
    const o = seen.get(k);
    if (o === undefined) seen.set(k, i); else join(o, i);
  }
  for (let t = 0; t < index.length; t += 3) { join(index[t], index[t + 1]); join(index[t], index[t + 2]); }
  const groups = new Map();
  part.triIsland = new Uint32Array(index.length / 3);
  for (let t = 0; t < index.length; t += 3) {
    const r = find(index[t]);
    let g = groups.get(r);
    if (!g) groups.set(r, (g = { id: groups.size, verts: new Set() }));
    g.verts.add(index[t]); g.verts.add(index[t + 1]); g.verts.add(index[t + 2]);
    part.triIsland[t / 3] = g.id;
  }
  part.islands = [...groups.values()].map((g) => {
    const verts = Uint32Array.from(g.verts);
    return { id: g.id, verts, box: boxOf(pos, verts), part };
  });
  return part.islands;
}

/** Is this piece a disc standing upright? Returns its axle axis (0 = X, 1 = Y), centre, radius. */
export function asDisc(pos, verts, box) {
  let best = null;
  const n = verts ? verts.length : pos.length / 3;
  if (n < 12) return null;
  for (const axis of [0, 1]) {
    const o = axis === 0 ? 1 : 0;
    const d1 = box.size[o], d2 = box.size[2], thick = box.size[axis];
    const dia = Math.max(d1, d2);
    if (dia <= 0 || Math.min(d1, d2) / dia < 0.92 || thick > dia * 0.8) continue;
    let max = 0;
    for (let i = 0; i < n; i++) {
      const v = verts ? verts[i] : i;
      const r = Math.hypot(pos[v * 3 + o] - box.center[o], pos[v * 3 + 2] - box.center[2]);
      if (r > max) max = r;
    }
    if (max > (dia / 2) * 1.12) continue; // a box's corners stick out, a wheel's do not
    if (!best || thick < best.thick) best = { axis, center: box.center.slice(), radius: dia / 2, thick };
  }
  return best;
}

const inside = (box, w) => {
  const o = w.axis === 0 ? 1 : 0;
  const r = w.radius * 1.04;
  return Math.abs(box.center[w.axis] - w.center[w.axis]) + box.size[w.axis] / 2 <= (w.thick / 2) * 1.25 + w.radius * 0.12
    && Math.abs(box.center[o] - w.center[o]) + box.size[o] / 2 <= r
    && Math.abs(box.center[2] - w.center[2]) + box.size[2] / 2 <= r;
};

const NOT_WHEEL = /steer|spare|volant|lenkrad|arch|fender|caliper|well\b/i;
const FRONT = /front|(^|[^a-z])f[lr]?([^a-z0-9]|$)|(^|[^a-z])[lr]f([^a-z0-9]|$)|bonnet|hood/i;
const REAR = /rear|(^|[^a-z])back([^a-z]|$)|(^|[^a-z])[rb][lr]([^a-z0-9]|$)|(^|[^a-z])[lr]r([^a-z0-9]|$)|trunk|exhaust|spoiler|muffler|licen[cs]e/i;
const HEADLIGHT = /head.?(light|lamp)|front.?(light|lamp)/i;
const TAILLIGHT = /(tail|rear|brake|stop).?(light|lamp)/i;
export const STEER_PART = /steer|handle ?bar|lever|fork|front.?fender|fender.?front|triple.?(tree|clamp)/i;
export const STEERING_WHEEL = /steering.?wheel|wheel.?steer|volant|lenkrad/i;

export function prepare(parts) {
  for (const p of parts) p.box ||= boxOf(p.pos);
  return parts;
}

const SCENERY = /floor|ground|shadow|backdrop|back.?ground|studio|sky.?(box|dome)|cyclorama|^back$|^plane|turntable|podium|platform/i;

/**
 * Finds what came with the car but is not the car: a floor, a painted shadow, a backdrop.
 * Returns [{ part, islands }], where islands is null when the whole part goes.
 * names(part, island) gives the material names, which help with sheets that are car-sized.
 */
export function scenery(parts, names) {
  prepare(parts);
  const whole = union(parts.map((p) => p.box));
  const atoms = [];
  for (const p of parts) {
    // Only a part as wide as everything together can hide a backdrop inside it.
    const wide = [0, 1].every((a) => p.box.size[a] > whole.size[a] * 0.75);
    const list = wide ? islands(p) : [];
    if (list.length > 1) for (const i of list) atoms.push({ part: p, island: i.id, box: i.box, n: i.verts.length, name: names(p, i) });
    else atoms.push({ part: p, island: null, box: p.box, n: p.pos.length / 3, name: `${p.own || p.name} ${names(p, null)}` });
  }
  let left = atoms.slice().sort((a, b) => b.box.size[0] * b.box.size[1] - a.box.size[0] * a.box.size[1]);
  const out = [];
  for (const a of left.slice(0, 40)) {
    const rest = left.filter((o) => o !== a);
    if (!rest.length) break;
    const r = union(rest.map((o) => o.box)), s = a.box.size, w = Math.max(s[0], s[1]);
    const flat = s[2] < w * 0.012;
    const low = a.box.center[2] < r.min[2] + r.size[2] * 0.06;
    const covers = s[0] > r.size[0] * 0.7 && s[1] > r.size[1] * 0.7;
    // Without a backdrop, what is left is much smaller both ways. No car part does that.
    // And a backdrop is simple: when most of the detail is in this piece, it is the car itself.
    const surrounds = s[0] > r.size[0] * 1.6 && s[1] > r.size[1] * 1.6 && rest.reduce((n, o) => n + o.n, 0) > a.n * 0.5;
    const named = a.name.split('|').some((n) => SCENERY.test(n.trim()));
    if ((flat && low && (covers || named)) || surrounds || (named && covers && s[2] < r.size[2] * 0.15)) {
      out.push(a);
      left = rest;
    }
  }
  const byPart = new Map();
  for (const a of out) {
    if (!byPart.has(a.part)) byPart.set(a.part, []);
    byPart.get(a.part).push(a.island);
  }
  return [...byPart].map(([part, ids]) => ({ part, islands: ids[0] === null ? null : ids }));
}

/** labels: [{ name, center }], named things and where they are, to tell front from back. */
export function detect(allParts, labels) {
  const parts = prepare(allParts);
  const car = union(parts.map((p) => p.box));
  const len = Math.max(car.size[0], car.size[1]);
  const plausible = (d) => d && d.radius * 2 > len * 0.07 && d.radius * 2 < len * 0.5
    && d.center[2] - d.radius < car.min[2] + d.radius * 0.45;

  let discs = [];
  for (const p of parts) {
    if (NOT_WHEEL.test(p.own || p.name)) continue;
    const d = asDisc(p.pos, null, p.box);
    if (plausible(d)) discs.push(d);
  }
  let wheels = cluster(discs);
  if (!sensible(wheels)) {
    for (const p of parts) {
      if (NOT_WHEEL.test(p.own || p.name)) continue;
      const list = islands(p);
      if (list.length < 2) continue;
      for (const i of list) {
        const d = asDisc(p.pos, i.verts, i.box);
        if (plausible(d)) discs.push(d);
      }
    }
    wheels = cluster(discs);
  }
  return { car, wheels, ...facing(labels, wheels, car) };
}

const sensible = (w) => w.length === 2 || (w.length >= 4 && w.length % 2 === 0) || w.length === 3;

function cluster(discs) {
  if (!discs.length) return [];
  // Every wheel shares one axle direction: take the one with most discs.
  const votes = [0, 0];
  for (const d of discs) votes[d.axis] += d.radius;
  const axis = votes[0] >= votes[1] ? 0 : 1;
  const sorted = discs.filter((d) => d.axis === axis).sort((a, b) => b.radius - a.radius);
  const biggest = sorted[0].radius;
  const out = [];
  for (const d of sorted) {
    if (d.radius < biggest * 0.6) continue;
    const o = axis === 0 ? 1 : 0;
    const near = out.find((w) => Math.hypot(w.center[o] - d.center[o], w.center[2] - d.center[2]) < w.radius
      && Math.abs(w.center[axis] - d.center[axis]) < Math.max(w.thick, d.thick, w.radius * 0.5) * 0.7);
    if (near) {
      const lo = Math.min(near.center[axis] - near.thick / 2, d.center[axis] - d.thick / 2);
      const hi = Math.max(near.center[axis] + near.thick / 2, d.center[axis] + d.thick / 2);
      if (hi - lo < near.radius * 1.6) { near.center[axis] = (lo + hi) / 2; near.thick = hi - lo; }
    } else out.push({ ...d, center: d.center.slice() });
  }
  return out;
}

/** Which way is the front? forward is [x, y] on the ground. */
function facing(labels, wheels, car) {
  const along = wheels.length ? (wheels[0].axis === 0 ? 1 : 0) : (car.size[0] > car.size[1] ? 0 : 1);
  let score = 0;
  for (const { name, center } of labels) {
    const side = (center[along] - car.center[along]) / car.size[along];
    if (Math.abs(side) < 0.1) continue;
    const h = HEADLIGHT.test(name), t = TAILLIGHT.test(name);
    if (h !== t) { score += Math.sign(side) * (h ? 4 : -4); continue; }
    const f = FRONT.test(name), r = REAR.test(name);
    if (f !== r) score += Math.sign(side) * (f ? 1 : -1);
  }
  const sure = Math.abs(score) >= 1;
  if (!sure && wheels.length >= 4) {
    // Cars with two wheel sizes have the big ones at the back.
    const at = (sign) => Math.max(...wheels.filter((w) => Math.sign(w.center[along] - car.center[along]) === sign).map((w) => w.radius), 0);
    const plus = at(1), minus = at(-1);
    if (plus && minus && Math.abs(plus - minus) > plus * 0.03) score = plus > minus ? -0.5 : 0.5;
  }
  const forward = [0, 0];
  forward[along] = score ? Math.sign(score) : -1; // Blender and glTF cars usually look towards -Y
  return { forward, sure };
}

/**
 * Which parts, or loose pieces of parts, belong to each wheel. spin is false for what sits
 * in the wheel without turning, such as a brake caliper.
 */
export function assign(parts, wheels) {
  const found = wheels.map(() => []); // { part, island, box, n }
  for (const p of prepare(parts)) {
    const w = wheels.findIndex((d) => inside(p.box, d));
    if (w >= 0) { found[w].push({ part: p, island: null, box: p.box, n: p.pos.length / 3 }); continue; }
    const near = wheels.some((d) => [0, 1, 2].every((a) => Math.abs(p.box.center[a] - d.center[a]) < p.box.size[a] / 2 + d.radius));
    if (!near) continue;
    const all = islands(p);
    if (all.length < 2) continue;
    wheels.forEach((d, i) => {
      const mine = all.filter((s) => inside(s.box, d));
      if (mine.some((s) => s.box.size[2] > d.radius * 0.7)) for (const s of mine) found[i].push({ part: p, island: s.id, box: s.box, n: s.verts.length });
    });
  }
  const out = new Map();
  found.forEach((list, i) => {
    const d = wheels[i], o = 1 - d.axis;
    const off = (a) => [a.box.center[o] - d.center[o], a.box.center[2] - d.center[2]];
    for (const a of list) {
      const [x, z] = off(a), big = Math.max(...a.box.size);
      let spin = true;
      if (/caliper/i.test(a.part.own || a.part.name)) spin = false;
      else if (Math.hypot(x, z) > d.radius * 0.25 && big > d.radius * 0.25) {
        // Spokes and bolts come in rings that balance around the axle. A caliper has no counterpart.
        const ring = list.filter((b) => Math.abs(b.n - a.n) <= a.n * 0.02 + 1).map(off);
        const mean = ring.reduce((m, q) => [m[0] + q[0] / ring.length, m[1] + q[1] / ring.length], [0, 0]);
        spin = Math.hypot(...mean) < d.radius * 0.15;
      }
      const key = `${a.part.id}/${i}/${spin}`;
      if (!out.has(key)) out.set(key, { part: a.part, wheel: i, spin, islands: a.island === null ? null : [] });
      if (a.island !== null) out.get(key).islands.push(a.island);
    }
  });
  return [...out.values()];
}

/** A wheel from something the person clicked on. */
export function fromPick(part, tri, parts) {
  const isl = islands(part)[part.triIsland[tri]];
  let hit = asDisc(part.pos, isl.verts, isl.box) || asDisc(part.pos, null, part.box);
  if (!hit) {
    // Not round on its own (a spoke, a bolt): accept it only when it is close to round.
    const s = isl.box.size;
    const axis = s[0] < s[1] ? 0 : 1, o = 1 - axis, big = Math.max(s[o], s[2]);
    if (Math.min(s[o], s[2]) / big < 0.75 || s[axis] > big) return null;
    hit = { axis, center: isl.box.center.slice(), radius: big / 2, thick: s[axis] };
  }
  // A click on the rim means the whole wheel: grow to the tyre around it.
  const o = 1 - hit.axis;
  let best = hit;
  for (const p of parts) {
    if (!p.box || [0, 1, 2].some((k) => p.box.min[k] > hit.center[k] + hit.radius || p.box.max[k] < hit.center[k] - hit.radius)) continue;
    for (const [verts, box] of [[null, p.box], ...islands(p).map((i) => [i.verts, i.box])]) {
      if (Math.hypot(box.center[o] - hit.center[o], box.center[2] - hit.center[2]) > hit.radius * 0.2) continue;
      if (Math.abs(box.center[hit.axis] - hit.center[hit.axis]) > hit.radius || Math.max(box.size[o], box.size[2]) > hit.radius * 5) continue;
      const d = asDisc(p.pos, verts, box);
      if (d && d.axis === hit.axis && d.radius > best.radius) best = d;
    }
  }
  return best;
}
