import { build } from 'esbuild';
import assert from 'node:assert';
await build({ entryPoints: ['src/physics.js'], bundle: true, format: 'esm', outfile: '/tmp/phys.mjs' });
const { Vehicle, STEP } = await import(`/tmp/phys.mjs`);
const car = { wheels: [[-.8, 1.3], [.8, 1.3], [-.8, -1.3], [.8, -1.3]].map(([x, y]) => ({ x, y, r: .33, steer: y > 0 })) };
const bike = { bike: true, wheels: [{ x: 0, y: .65, r: .34, steer: true }, { x: 0, y: -.65, r: .33 }] };
const I = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const run = (v, inp, s, f) => { for (let t = 0; t < s; t += STEP) { v.step({ ...I, ...inp }, STEP); f?.(v, t); } return v; };
const deg = (a) => +(a * 57.3).toFixed(1);
const reach = (v, kmh) => { for (let t = 0; t < 40; t += STEP) { if (v.speed * 3.6 >= kmh) return t; v.step({ ...I, throttle: 1 }, STEP); } return Infinity; };
const slide = (v) => Math.atan2(v.slip, Math.abs(v.speed));
{ // Slow turning rolls round the rear axle: the rear wheels must not move sideways.
  const v = run(new Vehicle(car), { throttle: .12, steer: 1 }, 5); let worst = 0;
  run(v, { throttle: .1, steer: 1 }, 2, (q) => { worst = Math.max(worst, Math.abs(-q.slip - 1.3 * q.r)); });
  console.log(`slow turn at ${(v.speed * 3.6).toFixed(0)} km/h, circle ${(2 * v.speed / Math.abs(v.r)).toFixed(1)} m, rear wheels sideways ${worst.toFixed(2)} m/s, wheels left ${deg(v.wheels[0].turn)} right ${deg(v.wheels[1].turn)}`);
  assert(worst < .15 && v.yaw < 0 && Math.abs(v.wheels[1].turn) > Math.abs(v.wheels[0].turn));
}
for (const st of ['normal', 'sport', 'drift']) {
  const t100 = reach(new Vehicle(car, st), 100);
  const b = new Vehicle(car, st); reach(b, 100); const y0 = b.y; run(b, { brake: 1 }, 8, (q) => { if (q.speed > .3) q.stopAt = q.y; });
  const c = new Vehicle(car, st); reach(c, 80); let peak = 0, r1 = 0; run(c, { throttle: .35, steer: 1 }, 3, (q) => { r1 = Math.max(r1, Math.abs(q.r)); peak = Math.max(peak, Math.abs(slide(q))); });
  const g = Math.abs(c.r * c.speed) / 9.81, r2 = Math.abs(c.r);
  const h = new Vehicle(car, st); reach(h, 60); const yaw0 = h.yaw; let hs = 0; run(h, { steer: 1, handbrake: true }, 1.1, (q) => { hs = Math.max(hs, Math.abs(slide(q))); }); const spun = h.yaw - yaw0;
  run(h, { throttle: .3 }, 2.5); const after = Math.abs(slide(h));
  console.log(`${st}: 0-100 ${t100.toFixed(1)} s, stops in ${(b.stopAt - y0).toFixed(0)} m | full lock from 80: ${g.toFixed(2)} g, slide ${deg(peak)}°, turning overshoot ${(r1 / r2).toFixed(2)} | handbrake turns ${deg(-spun)}° with ${deg(hs)}° slide, ${deg(after)}° left 2.5 s after`);
  assert(c.yaw < 0 && after < .1); if (st === 'normal') assert(peak < .16 && r1 / r2 < 1.35);
  run(h, {}, 60); assert(Math.abs(h.speed) < .05 && Math.abs(h.r) < .01, 'comes to rest');
}
{ // Holding a drift
  const v = new Vehicle(car, 'drift'); reach(v, 60); run(v, { steer: 1, handbrake: true, throttle: .5 }, .5); const log = [];
  run(v, { throttle: .9, steer: .5 }, 4, (q, t) => { if (Math.round(t / STEP) % 60 === 0) log.push(deg(slide(q))); });
  console.log('held drift, slide angle every half second:', log.join(' '), `speed ${(v.speed * 3.6).toFixed(0)}`); assert(Math.max(...log.map(Math.abs)) < 75);
}
{ // Lane change, then hands off: it must settle.
  const v = new Vehicle(car, 'normal'); reach(v, 90); run(v, { throttle: .3, steer: .5 }, .5); run(v, { throttle: .3, steer: -.5 }, .5); run(v, { throttle: .3 }, 1.5);
  console.log('lane change settles to', deg(v.r), 'deg/s, roll', deg(v.bRoll)); assert(Math.abs(v.r) < .03);
}
const j = new Vehicle(car, 'sport', 'hills'); let air = 0, top = 0, dip = 0;
run(j, { throttle: 1 }, 9, (q) => { air = Math.max(air, q.airTime); top = Math.max(top, q.z); dip = Math.min(dip, q.heave); assert(Math.abs(q.pitch) < 1.2); });
console.log('jump: air', air.toFixed(2), 's, top', top.toFixed(2), 'm, landing squat', dip.toFixed(3)); assert(air > .3 && !j.air && dip < -.04);
const b = new Vehicle(bike); run(b, { throttle: .6 }, 4); let lean = 0; run(b, { throttle: .3, steer: .6 }, 3, (q) => { lean = Math.max(lean, q.lean); }); console.log('bike lean right', deg(lean), 'left after', deg(run(b, { throttle: .3, steer: -.6 }, 2).lean)); assert(lean > .2 && b.lean < -.2);
const back = run(new Vehicle(car), { brake: 1, steer: 1 }, 3); console.log('reverse', (back.speed * 3.6).toFixed(0), 'km/h, turned', deg(back.yaw)); assert(back.speed < -2 && back.yaw > .2);
let r = new Vehicle(car, 'normal', 'hills'), seed = 3; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
for (const st of ['normal', 'sport', 'drift']) { r = new Vehicle(car, st, 'hills'); for (let i = 0; i < 200; i++) run(r, { throttle: rnd(), brake: rnd() > .8 ? rnd() : 0, steer: rnd() * 2 - 1, handbrake: rnd() > .85 }, .5, (q) => assert(Number.isFinite(q.z) && Math.hypot(q.vx, q.vy) < 100 && Math.abs(q.r) < 6 && Math.abs(q.pitch) < 1.4 && Math.abs(q.roll) < 1.4 && Math.abs(q.bRoll) < .4)); }
console.log('300 s of random driving stays stable');
