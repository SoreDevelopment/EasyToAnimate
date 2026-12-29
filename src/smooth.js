// Takes the bumps out of the ground of a scene. Hills, slopes, kerbs, walls and barriers stay.
// 1. Walk over the ground from the start, like the car would, and note its height on a fine grid.
// 2. At every spot, find the plane most of the ground around it agrees on. Bumps and holes do not agree.
// 3. Long steps (kerbs, pavements, barriers) are meant to be there. Small lumps are not.
// 4. Move the scene's own points onto the smooth ground, so what you see is what you drive on, also in Blender.
import * as THREE from 'three';

const REACH = 2.6; // metres around a spot that decide where the ground should be
const STEP = 0.42; // steepest ground that still counts as ground (height per metre)
const LUMP = 0.35; // the tallest thing that is still a bump

const pause = () => new Promise((r) => setTimeout(r));

export async function survey(place, start, tell = () => {}) {
  const b = place.solid.boundingBox, k = place.scale;
  const x0 = b.min.x * k, y0 = b.min.y * k, w = (b.max.x - b.min.x) * k, h = (b.max.y - b.min.y) * k;
  const cell = Math.max(0.25, Math.sqrt((w * h) / 2.2e6)); // big scenes get a coarser grid
  const nx = Math.ceil(w / cell) + 1, ny = Math.ceil(h / cell) + 1, H = new Float32Array(nx * ny).fill(NaN);
  const at = (x, y) => Math.round((y - y0) / cell) * nx + Math.round((x - x0) / cell);
  const list = [];
  const s = at(start.x, start.y);
  if (s < 0 || s >= H.length) return null;
  H[s] = place.height(x0 + (s % nx) * cell, y0 + Math.floor(s / nx) * cell, start.z) ?? start.z;
  list.push(s);
  const near = [1, -1, nx, -nx], max = STEP * cell;
  for (let i = 0; i < list.length; i++) {
    const c = list[i], cx = c % nx, cy = (c / nx) | 0;
    for (const d of near) {
      const n = c + d, x = n % nx, y = (n / nx) | 0;
      if (n < 0 || n >= H.length || Math.abs(x - cx) + Math.abs(y - cy) !== 1 || !Number.isNaN(H[n])) continue;
      const z = place.height(x0 + x * cell, y0 + y * cell, H[c]);
      if (z === null || Math.abs(z - H[c]) > max) continue;
      H[n] = z;
      list.push(n);
    }
    if (i % 60000 === 0) { tell(0.35 * Math.min(1, i / (H.length * 0.4))); await pause(); }
  }
  return { cell, nx, ny, x0, y0, H, list };
}

/** Lumps the walk went round: small closed gaps in the ground that are not much higher or lower. */
function fillLumps(g, place) {
  const { H, nx, ny, cell } = g, seen = new Uint8Array(H.length), extra = [];
  const most = Math.ceil(7 / (cell * cell));
  for (const c of g.list) for (const d of [1, -1, nx, -nx]) {
    const f = c + d;
    if (f < 0 || f >= H.length || seen[f] || !Number.isNaN(H[f])) continue;
    const hole = [f];
    let sum = 0, n = 0, open = false;
    seen[f] = 1;
    for (let i = 0; i < hole.length; i++) {
      const q = hole[i], x = q % nx, y = (q / nx) | 0;
      if (x < 1 || y < 1 || x > nx - 2 || y > ny - 2 || hole.length > most) { open = true; break; }
      for (const e of [1, -1, nx, -nx]) {
        const m = q + e;
        if (!Number.isNaN(H[m])) { sum += H[m]; n++; } else if (!seen[m]) { seen[m] = 1; hole.push(m); }
      }
    }
    if (open) continue;
    const level = sum / n;
    const tops = hole.map((q) => place.height(g.x0 + (q % nx) * cell, g.y0 + ((q / nx) | 0) * cell, level + LUMP));
    if (tops.some((z) => z === null || Math.abs(z - level) > LUMP + 0.1)) continue; // a post, a car, a drop: not a bump
    hole.forEach((q, i) => extra.push([q, tops[i]]));
  }
  for (const [q, z] of extra) { H[q] = z; g.list.push(q); }
}

/** The smooth height of every spot on the grid. */
async function planes(g, from, tell, a, z) {
  const { nx, ny, cell, list } = g, S = new Float32Array(from.length).fill(NaN);
  const r = Math.max(2, Math.round(REACH / cell)), hop = r > 6 ? 2 : 1, off = [];
  for (let y = -r; y <= r; y += hop) for (let x = -r; x <= r; x += hop) {
    const d = Math.hypot(x, y) / (r + 0.5);
    if (d < 1) off.push([x, y, (1 - d * d) ** 2]);
  }
  const hs = new Float64Array(off.length), xs = new Float64Array(off.length), ys = new Float64Array(off.length), ws = new Float64Array(off.length);
  for (let i = 0; i < list.length; i++) {
    const c = list[i], cx = c % nx, cy = (c / nx) | 0;
    let n = 0;
    for (const [dx, dy, w] of off) {
      const x = cx + dx, y = cy + dy;
      if (x < 0 || y < 0 || x >= nx || y >= ny) continue;
      const v = from[y * nx + x];
      if (v !== v) continue;
      hs[n] = v - from[c]; xs[n] = dx * cell; ys[n] = dy * cell; ws[n++] = w;
    }
    let p = 0, q = 0, o = 0;
    for (let turn = 0, tol = 0.12; turn < 4; turn++, tol = Math.max(0.035, tol * 0.6)) {
      let W = 0, X = 0, Y = 0, Z = 0, XX = 0, XY = 0, YY = 0, XZ = 0, YZ = 0;
      for (let j = 0; j < n; j++) {
        let w = ws[j];
        if (turn) { const e = (hs[j] - o - p * xs[j] - q * ys[j]) / tol; w /= (1 + e * e) ** 2; }
        W += w; X += w * xs[j]; Y += w * ys[j]; Z += w * hs[j]; XX += w * xs[j] * xs[j]; XY += w * xs[j] * ys[j]; YY += w * ys[j] * ys[j]; XZ += w * xs[j] * hs[j]; YZ += w * ys[j] * hs[j];
      }
      const mx = X / W, my = Y / W, mz = Z / W, xx = XX / W - mx * mx, xy = XY / W - mx * my, yy = YY / W - my * my, xz = XZ / W - mx * mz, yz = YZ / W - my * mz;
      const det = xx * yy - xy * xy;
      if (det > 1e-6) { p = (xz * yy - yz * xy) / det; q = (yz * xx - xz * xy) / det; } else { p = 0; q = 0; }
      o = mz - p * mx - q * my;
    }
    S[c] = from[c] + o;
    if (i % 20000 === 0) { tell(a + (z - a) * (i / list.length)); await pause(); }
  }
  return S;
}

/** Steps that go on for metres are kerbs and the like: leave them, and the ground right next to them. */
function keepEdges(g, S) {
  const { H, nx, cell, list } = g, seen = new Uint8Array(H.length), keep = new Uint8Array(H.length);
  let lumps = 0, tallest = 0;
  for (const c of list) {
    if (seen[c] || Math.abs(H[c] - S[c]) < 0.045) continue;
    const blob = [c];
    seen[c] = 1;
    let ax = 1e9, bx = -1, ay = 1e9, by = -1, top = 0;
    for (let i = 0; i < blob.length; i++) {
      const q = blob[i], x = q % nx, y = (q / nx) | 0;
      ax = Math.min(ax, x); bx = Math.max(bx, x); ay = Math.min(ay, y); by = Math.max(by, y); top = Math.max(top, Math.abs(H[q] - S[q]));
      for (const e of [1, -1, nx, -nx, nx + 1, nx - 1, 1 - nx, -nx - 1]) {
        const m = q + e;
        if (m >= 0 && m < H.length && !seen[m] && Math.abs(H[m] - S[m]) >= 0.045) { seen[m] = 1; blob.push(m); }
      }
    }
    const long = Math.hypot(bx - ax, by - ay) * cell;
    if (long > 4.5 || top > LUMP) for (const q of blob) keep[q] = 1;
    else { lumps++; tallest = Math.max(tallest, top); }
  }
  return { keep, lumps, tallest };
}

/**
 * Smooths the scene's ground around the start. Returns what it did, with undo().
 * scan: the scene is made from photos, so its points may sit exactly on the smooth ground.
 */
export async function smooth(place, start, tell = () => {}) {
  const g = await survey(place, start, tell);
  if (!g || g.list.length * g.cell * g.cell < 40) return null;
  const { H, nx, ny, cell, x0, y0, list } = g;
  fillLumps(g, place);
  let S = await planes(g, H, tell, 0.35, 0.65);
  const { keep, lumps, tallest } = keepEdges(g, S);
  // A second round on the clean ground takes out the long waves.
  const clean = H.slice();
  for (const c of list) if (!keep[c]) clean[c] = S[c];
  S = await planes(g, clean, tell, 0.65, 0.9);
  // How much of the change to use: none at the rim and at kerbs, all of it from 0.75 m on.
  const far = new Float32Array(H.length), edge = Math.max(2, Math.round(0.75 / cell));
  let ring = [];
  for (const c of list) if (keep[c] || [1, -1, nx, -nx].some((d) => !(H[c + d] === H[c + d]))) ring.push(c); else far[c] = 1e9;
  for (let d = 1; d <= edge; d++) {
    const next = [];
    for (const c of ring) for (const e of [1, -1, nx, -nx]) if (far[c + e] > d) { far[c + e] = d; next.push(c + e); }
    ring = next;
  }
  const change = new Float32Array(H.length).fill(NaN);
  let before = 0, after = 0, biggest = 0, m = 0;
  for (const c of list) {
    const use = keep[c] ? 0 : Math.min(1, far[c] / edge);
    change[c] = (S[c] - H[c]) * use;
    if (use < 1) continue;
    before += (S[c] - H[c]) ** 2; m++; biggest = Math.max(biggest, Math.abs(S[c] - H[c]));
  }
  const look = (F, x, y) => { // between the four spots around, or nothing when one is missing
    const fx = (x - x0) / cell, fy = (y - y0) / cell, i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j;
    if (i < 0 || j < 0 || i >= nx - 1 || j >= ny - 1) return NaN;
    const c = j * nx + i;
    return (F[c] * (1 - u) + F[c + 1] * u) * (1 - v) + (F[c + nx] * (1 - u) + F[c + nx + 1] * u) * v;
  };
  const undo = [], p = new THREE.Vector3(), nrm = new THREE.Vector3(), mat = new THREE.Matrix4(), inv = new THREE.Matrix4(), turnN = new THREE.Matrix3();
  let moved = 0;
  const meshes = [];
  place.object.traverse((o) => { if (o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh && o.geometry?.attributes?.position) meshes.push(o); });
  for (const o of meshes) {
    const own = o.geometry, pos = own.attributes.position;
    mat.makeScale(place.scale, place.scale, place.scale).multiply(place.turned.matrix).multiply(place.within(o));
    inv.copy(mat).invert(); turnN.getNormalMatrix(inv.clone().invert());
    const back = new THREE.Matrix3().getNormalMatrix(inv);
    let here = 0;
    const N = own.attributes.normal, out = floats(pos), outN = N && floats(N);
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i).applyMatrix4(mat);
      const d = look(change, p.x, p.y);
      if (!(d === d)) continue;
      const ground = look(H, p.x, p.y);
      if (Math.abs(p.z - ground) > 0.16) continue; // something above or below the ground
      const cx = Math.round((p.x - x0) / cell), cy = Math.round((p.y - y0) / cell), use = keep[cy * nx + cx] ? 0 : Math.min(1, far[cy * nx + cx] / edge);
      const z = place.scan && use === 1 ? look(S, p.x, p.y) : p.z + d;
      if (Math.abs(z - p.z) < 0.0015) continue;
      p.z = z;
      p.applyMatrix4(inv).toArray(out.array, i * 3);
      if (outN && place.scan && use === 1) { // the light follows the new surface
        const x = x0 + cx * cell, y = y0 + cy * cell;
        nrm.set(look(S, x - cell, y) - look(S, x + cell, y), look(S, x, y - cell) - look(S, x, y + cell), 2 * cell);
        if (nrm.x === nrm.x && nrm.y === nrm.y) nrm.applyMatrix3(back).normalize().toArray(outN.array, i * 3);
      }
      here++;
    }
    if (!here) continue;
    moved += here;
    // A shape of its own, since the same one can stand in several places.
    const next = new THREE.BufferGeometry();
    next.name = own.name; next.userData = own.userData; next.morphAttributes = own.morphAttributes; next.morphTargetsRelative = own.morphTargetsRelative;
    own.groups.forEach((x) => next.addGroup(x.start, x.count, x.materialIndex));
    for (const [name, attr] of Object.entries(own.attributes)) next.setAttribute(name, attr);
    next.setIndex(own.index);
    next.setAttribute('position', out);
    if (outN) next.setAttribute('normal', outN);
    next.computeBoundingBox(); next.computeBoundingSphere();
    o.geometry = next;
    undo.push(() => { o.geometry = own; next.dispose(); });
  }
  if (moved) place.changed();
  tell(1);
  return {
    lumps, tallest, moved, rough: Math.sqrt(before / Math.max(1, m)), biggest, area: list.length * cell * cell, grid: { ...g, S, keep, far, edge },
    covers: ({ x, y }) => { const c = Math.round((y - y0) / cell) * nx + Math.round((x - x0) / cell); return H[c] === H[c]; },
    undo() { undo.reverse().forEach((f) => f()); place.changed(); },
  };
}

/** The spot with the most road around it, not too far from where we are. */
export function middle(place, g, from) {
  const { H, nx, ny, cell, x0, y0, list, keep } = g, room = new Float32Array(H.length), most = Math.ceil(6 / cell);
  let ring = [];
  for (const c of list) if (keep[c] || [1, -1, nx, -nx].some((d) => !(H[c + d] === H[c + d]))) ring.push(c); else room[c] = 1e9;
  for (let d = 1; ring.length; d++) {
    const next = [];
    for (const c of ring) for (const e of [1, -1, nx, -nx]) if (room[c + e] > d) { room[c + e] = d; next.push(c + e); }
    ring = next;
  }
  const mx = x0 + nx * cell / 2, my = y0 + ny * cell / 2;
  let best = -1e9, at = null;
  for (const c of list) {
    const x = x0 + (c % nx) * cell, y = y0 + ((c / nx) | 0) * cell;
    const score = Math.min(room[c], most) * cell - Math.hypot(x - mx, y - my) * 0.03;
    if (score > best) { best = score; at = { x, y, z: H[c] }; }
  }
  if (!at) return from;
  at.z = place.height(at.x, at.y, at.z + 0.2) ?? at.z;
  return { ...at, yaw: place.openWay(at) };
}

/** Compressed or interleaved numbers do not take small changes, so work on plain ones. */
function floats(a) {
  const out = new Float32Array(a.count * 3);
  for (let i = 0; i < a.count; i++) { out[i * 3] = a.getX(i); out[i * 3 + 1] = a.getY(i); out[i * 3 + 2] = a.getZ(i); }
  return new THREE.BufferAttribute(out, 3);
}
