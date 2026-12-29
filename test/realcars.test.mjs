// Every real car has to reach its own figures in the simulation.
import { build } from 'esbuild';
import assert from 'node:assert';
for (const f of ['physics', 'realcars']) await build({ entryPoints: [`src/${f}.js`], bundle: true, format: 'esm', outfile: `/tmp/${f}.mjs` });
const { Vehicle, STEP } = await import('/tmp/physics.mjs'); const { CARS, tune, findCar, carInName } = await import('/tmp/realcars.mjs');
const spec = { wheels: [[-.8, 1.3], [.8, 1.3], [-.8, -1.3], [.8, -1.3]].map(([x, y]) => ({ x, y, r: .33, steer: y > 0 })) };
const I = { throttle: 0, brake: 0, steer: 0, handbrake: false }; let bad = 0; const show = /SF90 \(F1|^McLaren F1|Golf GTI|Trabant|Land Cruiser|Supra \(A80|Model S/;
for (const c of CARS) for (const style of ['normal', 'drift']) {
  const v = new Vehicle(spec, style, 'flat', null, null, tune(c)); let t = 0, t100 = null, m = null, dive = 0, roll = 0;
  while (t < 200) { v.step({ ...I, throttle: 1 }, STEP); t += STEP; if (t100 === null && v.speed >= 27.78) t100 = t; if (c.top < 100 && t > 100) break; }
  const top = v.speed * 3.6;
  const b = new Vehicle(spec, style, 'flat', null, null, tune(c)); while (b.speed < Math.min(27.78, c.top / 3.6 * .97)) b.step({ ...I, throttle: 1 }, STEP); const y = b.y, v0 = b.speed; while (b.speed > .2) { b.step({ ...I, brake: 1 }, STEP); dive = Math.min(dive, b.bPitch); } m = (b.y - y) * (27.78 / v0) ** 2;
  const g = new Vehicle(spec, style, 'flat', null, null, tune(c)); while (g.speed < 20) g.step({ ...I, throttle: 1 }, STEP); let lat = 0; for (let i = 0; i < 240; i++) { g.step({ ...I, throttle: .3, steer: 1 }, STEP); assert(Number.isFinite(g.x + g.r)); lat = Math.max(lat, Math.abs(g.aRight)); roll = Math.max(roll, Math.abs(g.bRoll)); }
  const off = [t100 && c.top > 105 ? t100 / c.t100 - 1 : 0, top / c.top - 1, c.brake ? m / c.brake - 1 : 0];
  if (off.some((o, i) => Math.abs(o) > [.06, .04, .1][i])) { bad++; console.log('OFF', style, c.name, off.map((o) => `${(o * 100).toFixed(0)}%`)); }
  if (style === 'normal' && show.test(c.name)) console.log(`${c.name}: 0-100 ${t100?.toFixed(1)} (${c.t100}), top ${top.toFixed(0)} (${c.top}), stops ${m.toFixed(0)} m (${c.brake ?? '-'}), corners ${(lat / 9.81).toFixed(2)} g, leans ${(roll * 57.3).toFixed(1)}°, dives ${(-dive * 57.3).toFixed(1)}°`);
}
for (const [q, want] of [['ferrari f1', 'Ferrari SF90 (F1 2019)'], ['mclaren f1', 'McLaren F1'], ['supra', 'Toyota Supra (A80)'], ['bmw m3', 'BMW M3 Competition (G80)'], ['gtr', 'Nissan GT-R (R35)'], ['mustang', 'Ford Mustang GT'], ['golf gti', 'Volkswagen Golf GTI'], ['R34', 'Nissan Skyline GT-R (R34)'], ['zzz', undefined]]) assert.equal(findCar(q)?.name, want, q);
assert.equal(carInName('ferrari_f1_2019').name, 'Ferrari SF90 (F1 2019)'); assert.equal(carInName('mclaren-f1').name, 'McLaren F1'); assert.equal(carInName('Sample car'), null); assert.equal(carInName('ToyCar'), null);
console.log(CARS.length, 'cars,', bad, 'off'); assert.equal(bad, 0);
