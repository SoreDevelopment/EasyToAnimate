import qrcode from 'qrcode-generator';
import { CARS, KINDS, findCar, carInName, tune } from './realcars.js';
import { smooth, middle } from './smooth.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { loadModel, sampleCar, Car } from './car.js';
import { fromPick } from './detect.js';
import { STYLES, MAPS } from './physics.js';
import { Drive, CAMERAS, applyRow, at } from './drive.js';
import { World } from './world.js';
import { Place } from './scene.js';
import { read } from './input.js';
import { takeFiles, animatedGLB } from './export.js';
import { Output, WebMOutputFormat, BufferTarget, CanvasSource } from 'mediabunny';

const $ = (id) => document.getElementById(id);
const host = window.host;

// Scene ---------------------------------------------------------------------
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
const SKY = 0xcfd8dd;
scene.background = new THREE.Color(SKY);
scene.fog = new THREE.Fog(SKY, 90, 420);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;
const sun = new THREE.DirectionalLight(0xfff4e2, 2.6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 60 });
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.02;
scene.add(sun, sun.target);

// Everything in here uses Blender axes: Z up, the car looks along +Y.
const zup = new THREE.Group();
zup.rotation.x = -Math.PI / 2;
scene.add(zup);
const world = new World();
zup.add(world.group);

const orbitCam = new THREE.PerspectiveCamera(40, 1, 0.08, 9000);
const orbit = new OrbitControls(orbitCam, canvas);
orbit.enableDamping = true;
orbit.maxPolarAngle = Math.PI * 0.495;
const driveCam = new THREE.PerspectiveCamera(50, 1, 0.08, 9000);
driveCam.rotation.order = 'ZYX';
zup.add(driveCam);

const marks = new THREE.Group();
zup.add(marks);
const arrowShape = new THREE.Shape();
arrowShape.moveTo(-0.25, 0); arrowShape.lineTo(0.25, 0); arrowShape.lineTo(0.25, 0.8); arrowShape.lineTo(0.6, 0.8); arrowShape.lineTo(0, 1.6); arrowShape.lineTo(-0.6, 0.8); arrowShape.lineTo(-0.25, 0.8);
const spot = new THREE.Mesh(new THREE.ShapeGeometry(arrowShape), new THREE.MeshBasicMaterial({ color: 0xffd21f, side: THREE.DoubleSide, depthTest: false, transparent: true }));
spot.renderOrder = 6;
spot.visible = false;
zup.add(spot);

// State ---------------------------------------------------------------------
let car = null, drive = null, take = null;
let place = null, start = null, chosen = false; // the imported scene, and where the car starts in it
let step = 'start', fixing = false, lookAround = false, playing = true, playAt = 0, controllerSeen = null;

function setStep(s) {
  clearInterval(historyTimer);
  $('historyTab').setAttribute('aria-pressed', false);
  $('communityTab').setAttribute('aria-pressed', false);
  $('settingsTab').setAttribute('aria-pressed', false);
  $('shared').replaceChildren(); // stops the videos
  step = s;
  $('toast').className = '';
  document.body.dataset.step = s;
  document.querySelectorAll('#steps li').forEach((l) => l.classList.toggle('on', l.dataset.for === (s === 'place' ? 'drive' : s)));
  marks.visible = s === 'setup';
  orbit.enabled = s === 'setup' || s === 'review' || s === 'place';
  orbit.mouseButtons = s === 'place' ? { LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE }
    : { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
  orbit.zoomToCursor = s === 'place';
  spot.visible = s === 'place';
  if (s !== 'setup') { $('tags').replaceChildren(); setFixing(false); }
  document.activeElement?.blur();
}

let toastTimer;
function toast(text, bad = false, ms = 6000) {
  $('toast').textContent = text;
  $('toast').className = `show${bad ? ' bad' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').className = ''; }, ms);
}
async function busy(text, work) {
  $('busy').firstElementChild.textContent = text;
  $('busy').classList.add('show');
  await new Promise((r) => setTimeout(r, 40));
  try { return await work(); } catch (e) {
    console.error(e);
    toast(plain(e), true, 12000);
    return undefined;
  } finally { $('busy').classList.remove('show'); }
}

// Step 1: bring in a car ------------------------------------------------------
async function openFile(path, scenePath = null) {
  await busy('Opening the car…', async () => {
    const got = await host.readModel(path);
    if (!got) return;
    const { object, missing } = await loadModel(got.main, got.files).catch((e) => {
      console.error(e);
      throw new Error(/^This app/.test(e.message) ? e.message : 'This file could not be read. It may be damaged or only partly downloaded.');
    });
    useCar(new Car(object, got.name, got.fromBlender));
    chosen = true;
    if (car.dropped) toast('The floor and backdrop that came with this file were left out, so only the car drives.');
    else if (missing.length) toast(`Some textures were not with the file: ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? '…' : ''}`);
    if (scenePath) await openScene(scenePath);
  });
}

// A scene to drive in ----------------------------------------------------------
async function openScene(path) {
  await busy('Opening the scene…', async () => {
    const got = await host.readModel(path, 'scene');
    if (!got) return;
    const { object, metres } = await loadModel(got.main, got.files).catch((e) => {
      console.error(e);
      throw new Error(/^This app/.test(e.message) ? e.message : 'This scene could not be read. It may be damaged or only partly downloaded.');
    });
    const together = got.fromBlender && car?.fromBlender;
    const next = new Place(object, got.name, { fromBlender: got.fromBlender, scale: together ? car.scale : metres });
    next.wantSmooth = likes.smooth && !got.fromBlender; // a scene in Blender would no longer fit what the car drove on
    if (world.place === place) world.set('flat');
    place?.dispose();
    place = next;
    $('map').querySelector('[value=scene]')?.remove();
    $('map').append(new Option(place.name.slice(0, 28), 'scene'));
    $('map').value = 'scene';
    start = null;
    if (!chosen) { toast('The scene is ready. Now bring in a car to drive in it.'); return; }
  });
  if (place && !start && chosen) await pickStart();
}

/** Where a car that came from Blender stands in its own scene. */
function ownSpot() {
  const m = car.align.clone().invert(), p = new THREE.Vector3().setFromMatrixPosition(m), f = new THREE.Vector3().setFromMatrixColumn(m, 1);
  const x = p.x * place.scale, y = p.y * place.scale, z = p.z * place.scale;
  return { x, y, z: place.height(x, y, z + 0.5) ?? z, yaw: Math.atan2(-f.x, f.y) };
}

// Taking the bumps out of the road ---------------------------------------------
const cm = (m) => `${(m * 100).toFixed(m < 0.1 ? 1 : 0)} cm`;
async function smoothRoad(on) {
  await busy(on ? 'Checking the road for bumps…' : 'Putting the bumps back…', async () => {
    if (!on) { place.smoothed?.undo(); place.smoothed = null; place.wantSmooth = false; return; }
    place.wantSmooth = true;
    place.smoothed?.undo();
    place.smoothed = null;
    const t = $('busy').firstElementChild;
    place.smoothed = await smooth(place, start, (p) => { t.textContent = `Checking the road for bumps… ${Math.round(p * 100)}%`; });
    if (place.smoothed && !start.picked && !place.roads.length && !(place.fromBlender && car.fromBlender)) start = middle(place, place.smoothed.grid, start);
  });
  start.z = place.height(start.x, start.y, start.z + 0.3) ?? start.z;
  showBumps();
}
function showBumps() {
  const s = place.smoothed;
  $('smooth').setAttribute('aria-pressed', !!s);
  $('smooth').textContent = s ? 'Put the bumps back' : 'Smooth the road';
  $('bumps').textContent = s
    ? s.moved ? `${Math.round(s.area).toLocaleString('en')} m² of ground checked and smoothed. ${s.lumps ? `${s.lumps.toLocaleString('en')} ${s.lumps === 1 ? 'bump or hole' : 'bumps and holes'} of up to ${cm(s.tallest)} taken out.` : 'Only small unevenness was there.'} Slopes, kerbs and walls stay.${place.fromBlender ? ' The scene in Blender itself keeps its bumps.' : ''}`
      : `${Math.round(s.area).toLocaleString('en')} m² of ground checked. The road is already smooth.`
    : place.wantSmooth ? 'No connected ground was found here. Click the road, then press Smooth the road.' : '';
}

async function pickStart() {
  world.set('scene', place);
  if (!start) start = place.fromBlender && car.fromBlender ? ownSpot() : place.firstSpot();
  if (place.wantSmooth && !place.smoothed) await smoothRoad(true); else showBumps();
  setStep('place');
  $('sceneScale').value = +place.scale.toPrecision(4);
  const far = Math.min(110, Math.max(16, place.size * 0.3));
  orbit.target.set(start.x, start.z, -start.y);
  const back = start.yaw + 0.5;
  orbitCam.position.set(start.x + Math.sin(back) * far, start.z + far * 1.05, -(start.y - Math.cos(back) * far));
  showStart();
}

function showStart() {
  const L = car.bounds.max.y, r = car.nodes.root;
  r.position.set(start.x, start.y, start.z);
  r.rotation.set(0, 0, start.yaw);
  spot.scale.setScalar(Math.max(1, L * 0.7));
  spot.position.set(start.x - Math.sin(start.yaw) * L * 1.15, start.y + Math.cos(start.yaw) * L * 1.15, start.z + 0.05);
  spot.rotation.z = start.yaw;
}

let aiming = null;
function under(e) {
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1), orbitCam);
  const back = zup.matrixWorld.clone().invert();
  return place.pick(ray.ray.origin.clone().applyMatrix4(back), ray.ray.direction.clone().transformDirection(back));
}
canvas.addEventListener('pointerdown', (e) => {
  if (step !== 'place' || e.button !== 0) return;
  const p = under(e);
  if (!p) return;
  aiming = p;
  start = { x: p.x, y: p.y, z: p.z, yaw: start.yaw, picked: true };
  showStart();
});
addEventListener('pointermove', (e) => {
  if (!aiming) return;
  const p = under(e);
  if (!p || Math.hypot(p.x - aiming.x, p.y - aiming.y) < 1) return;
  start.yaw = Math.atan2(-(p.x - aiming.x), p.y - aiming.y);
  showStart();
});
addEventListener('pointerup', () => { aiming = null; });

function useCar(next) {
  if (car?.group) zup.remove(car.group);
  car = next;
  take = null;
  const named = carInName(car.name);
  $('real').value = named?.name || '';
  setReal(named);
  $('name').value = '';
  rebuild();
  setStep('setup');
  world.set('flat');
  frameCar();
}

function rebuild() {
  if (car.group) zup.remove(car.group);
  car.build();
  zup.add(car.group);
  showMarks();
  const n = car.wheels.length;
  $('found').textContent = n ? `${n} wheels found` : 'No wheels found';
  $('foundHint').textContent = !n
    ? 'Press Fix wheels, then click each wheel. You can also drive it as it is.'
    : car.frontSure ? 'The rings should sit on the wheels, and the arrow should point out of the front.'
      : 'Check the arrow: it should point out of the front. If not, swap front and back.';
  $('length').value = car.shownLength.toFixed(1);
}

function frameCar() {
  const b = car.bounds, L = Math.max(b.max.y - b.min.y, b.max.x - b.min.x, b.max.z * 1.8) * 1.1;
  orbit.target.set(0, b.max.z * 0.35, 0);
  orbitCam.position.set(-L * 1.05, b.max.z * 0.6 + L * 0.42, -L * 1.25);
}

function showMarks() {
  marks.clear();
  const tags = [];
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xffd21f, depthTest: false, transparent: true });
  for (const w of car.wheelInfo) {
    const side = w.x < 0 ? -1 : 1;
    const t = car.wheels[w.src].thick * car.scale;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(w.r * 1.04, w.r * 0.05, 8, 48), ringMat);
    ring.rotation.y = Math.PI / 2;
    ring.position.set(w.x + (car.spec.bike ? 0 : side * t * 0.5), w.y, w.z);
    ring.renderOrder = 5;
    marks.add(ring);
    tags.push([w.label, new THREE.Vector3(w.x, w.y, w.z + w.r * 1.35), false]);
  }
  const L = car.bounds.max.y, s = Math.max(0.35, L * 0.22);
  const arrow = new THREE.Mesh(spot.geometry, new THREE.MeshBasicMaterial({ color: 0xffd21f, side: THREE.DoubleSide }));
  arrow.scale.setScalar(s);
  arrow.position.set(0, L + s * 0.35, 0.02);
  marks.add(arrow);
  tags.push(['Front', new THREE.Vector3(0, L + s * 1.3, 0), true]);
  $('tags').replaceChildren(...tags.map(([text, p, front]) => {
    const e = document.createElement('span');
    e.textContent = text; e.className = front ? 'front' : ''; e.at = p;
    return e;
  }));
}

function placeTags() {
  const v = new THREE.Vector3();
  for (const e of $('tags').children) {
    v.copy(e.at).applyMatrix4(zup.matrixWorld).project(orbitCam);
    e.style.left = `${(v.x * 0.5 + 0.5) * innerWidth}px`;
    e.style.top = `${(-v.y * 0.5 + 0.5) * innerHeight}px`;
    e.style.display = v.z < 1 ? '' : 'none';
  }
}

function setFixing(on) {
  fixing = on;
  $('fix').setAttribute('aria-pressed', on);
  $('fix').textContent = on ? 'Done fixing' : 'Fix wheels';
  if (on) $('foundHint').textContent = 'Click a wheel to add it. Click a wheel with a ring to remove it.';
}

let downAt = null;
canvas.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', (e) => {
  if (!fixing || !downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5) return;
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1), orbitCam);
  const hit = ray.intersectObjects(car.meshes, false)[0];
  if (!hit) return;
  const inRig = car.group.worldToLocal(hit.point.clone());
  const near = car.wheelInfo.find((w) => Math.hypot(w.y - inRig.y, w.z - inRig.z) < w.r * 1.02
    && Math.abs(w.x - inRig.x) < Math.max(w.r * 0.8, car.wheels[w.src].thick * car.scale));
  if (near) car.wheels.splice(near.src, 1);
  else {
    // Find the same triangle on the original part.
    const key = hit.object.userData.key;
    const part = car.parts.find((p) => p.id === key);
    const p = hit.point.clone().applyMatrix4(zup.matrixWorld.clone().invert()).applyMatrix4(new THREE.Matrix4().multiplyMatrices(car.align, car.upright.clone().invert()).invert());
    const wheel = part && fromPick(part, nearestTriangle(part, p), car.parts);
    if (!wheel) { toast('That piece is not round enough to be a wheel. Click on the tyre.', true); return; }
    car.wheels.push(wheel);
  }
  rebuild();
  setFixing(true);
});

function nearestTriangle(part, p) {
  const t = new THREE.Triangle(), q = new THREE.Vector3();
  let best = Infinity, at = 0;
  for (let i = 0; i < part.index.length; i += 3) {
    t.a.fromArray(part.pos, part.index[i] * 3); t.b.fromArray(part.pos, part.index[i + 1] * 3); t.c.fromArray(part.pos, part.index[i + 2] * 3);
    t.closestPointToPoint(p, q);
    const d = q.distanceToSquared(p);
    if (d < best) { best = d; at = i / 3; }
  }
  return at;
}

// Step 3: drive ---------------------------------------------------------------
async function startDrive() {
  if (!car) return;
  const map = $('map').value;
  if (map === 'scene' && !start) { pickStart(); return; }
  // The start was moved to another road: that one has to be smooth too.
  if (map === 'scene' && place.smoothed && !place.smoothed.covers(start)) await smoothRoad(true);
  world.set(map, map === 'scene' ? place : null);
  drive = new Drive(car, $('style').value, map, map === 'scene' ? place : null, start, real && tune(real));
  drive.cameraMode = likes.camera;
  setStep('drive');
  showHelp(!!controllerSeen);
  cameraLabel();
}
const cameraLabel = () => { $('camera').textContent = `Camera: ${CAMERAS[drive.cameraMode]}`; };
const nextCamera = () => { drive.cameraMode = (drive.cameraMode + 1) % CAMERAS.length; cameraLabel(); };

function showHelp(withPad) {
  const rows = withPad
    ? [['RT', 'Throttle'], ['LT', 'Brake and reverse'], ['Left stick', 'Steer'], ['A', 'Handbrake'], ['Y', 'Camera'], ['X', 'Start over'], ['B', 'Finish']]
    : [['W', 'Throttle'], ['S', 'Brake and reverse'], ['A and D', 'Steer'], ['Space', 'Handbrake'], ['C', 'Camera'], ['R', 'Start over'], ['Esc', 'Finish']];
  $('help').replaceChildren(...rows.flatMap(([k, t]) => {
    const b = document.createElement('b'), s = document.createElement('span');
    b.textContent = k; s.textContent = t;
    return [b, s];
  }));
}

function finishDrive() {
  if (drive.frames.length < 20) {
    toast('Nothing is recorded yet. Press the throttle and drive a little first.');
    return;
  }
  take = drive.take();
  playAt = 0; playing = true; lookAround = false;
  $('look').setAttribute('aria-pressed', false);
  $('play').textContent = '❚❚';
  $('name').value ||= `${car.name} drive`.slice(0, 40);
  $('withSceneBox').hidden = !take.place || (take.place.fromBlender && !user);
  $('withScene').checked = !!take.place && !take.place.fromBlender; // a scene of your own goes online only if you say so
  setStep('review');
}

const clock = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

// Step 4: hand over -----------------------------------------------------------
const takeName = () => $('name').value.trim() || `${car.name} drive`;
const spaced = (c) => `${c.slice(0, 4)}-${c.slice(4)}`;
const tell = (text) => { $('busy').firstElementChild.textContent = text; };
async function pieces() {
  const cam = $('withCam').checked, withScene = $('withScene').checked;
  const files = await takeFiles(car, take, takeName(), cam, withScene);
  const own = car.useOriginals || take.place?.fromBlender; // needs the open Blender scene
  const away = own && user ? await takeFiles(car, take, takeName(), cam, withScene, true) : null;
  // The same drive keeps its code, also after a change of name or options.
  return { name: takeName(), seconds: (take.frames.length - 1) / take.rate, id: take.id, files, away };
}
async function getCode() {
  await busy(user ? 'Making your code and putting the drive online…' : 'Making your code…', async () => {
    const made = await host.makeCode(await pieces());
    take.id = made.id;
    await showCode(made);
  });
}

// Accounts ------------------------------------------------------------------------
let user = null, joining = false, afterSignIn = null;
function showUser(u) {
  user = u;
  $('account').textContent = u ? u.name : 'Sign in';
}
function openAccount(join = false, why = '', then = null) {
  afterSignIn = then;
  $('accountWhy').textContent = why;
  setJoining(join);
  if (!$('accountBox').open) $('accountBox').showModal();
}
function setJoining(on) {
  joining = on;
  $('accountTitle').textContent = on ? 'Create an account' : 'Sign in';
  $('accountGo').textContent = on ? 'Create account' : 'Sign in';
  $('accountSwitch').textContent = on ? 'I already have an account' : 'I am new here: create an account';
  $('nameField').hidden = !on;
  $('forgot').hidden = on;
  $('stepField').hidden = true;
  $('step').value = '';
  $('accountError').textContent = '';
}
const plain = (e) => String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
function signedIn(u, text) {
  $('password').value = '';
  showUser(u);
  $('accountBox').close();
  const go = () => { if (afterSignIn) afterSignIn(); else { toast(text || `Signed in as ${u.name}.`); refresh(); } };
  if (u.codes) showCodes(u.codes, go); else go();
}
async function submitAccount(e) {
  e.preventDefault();
  $('accountError').textContent = '';
  $('accountGo').disabled = true;
  try {
    const u = joining ? await host.signUp($('userName').value, $('email').value, $('password').value) : await host.signIn($('email').value, $('password').value, $('step').value);
    if (u.need) {
      const first = $('stepField').hidden;
      $('stepField').hidden = false;
      $('accountError').textContent = first ? '' : u.error || 'Type the code first.';
      $('step').value = '';
      $('step').focus();
      return;
    }
    signedIn(u);
  } catch (err) { $('accountError').textContent = plain(err); } finally { $('accountGo').disabled = false; }
}

/** One dialog for every question about the account. work(values) may ask for the second step, or return the next question. */
let asking = null;
function ask({ title, text = '', extra = null, fields = [], go = 'Save', danger = false, other = null, work }) {
  asking = work;
  $('askTitle').textContent = title;
  $('askText').textContent = text;
  $('askExtra').replaceChildren(...(extra || []));
  $('askFields').replaceChildren(...fields.map((f) => field(...f)));
  $('askError').textContent = '';
  $('askGo').textContent = go;
  $('askGo').className = danger ? 'main danger' : 'main';
  $('askOther').hidden = !other;
  if (other) { [$('askOther').textContent, $('askOther').onclick] = other; }
  if (!$('askBox').open) $('askBox').showModal();
  $('askFields').querySelector('input')?.focus();
}
function field(name, label, type = 'text', value = '') {
  const l = document.createElement('label'), i = document.createElement('input');
  l.className = 'field'; l.textContent = `${label} `;
  Object.assign(i, { name, type, value, autocomplete: 'off', spellcheck: false, maxLength: 254 });
  l.append(i);
  return l;
}
const PASSWORD = ['password', 'Your password', 'password'], STEP = ['step', 'Code from your authenticator app, or a backup code'];
$('askForm').onsubmit = async (e) => {
  e.preventDefault();
  const v = Object.fromEntries([...$('askFields').querySelectorAll('input')].map((i) => [i.name, i.value])), work = asking;
  $('askError').textContent = '';
  $('askGo').disabled = true;
  try {
    const r = await work(v);
    if (asking !== work) return; // the next question is showing already
    if (r?.need) {
      const first = !('step' in v);
      if (first) $('askFields').append(field(...STEP));
      const i = $('askFields').querySelector('[name=step]');
      $('askError').textContent = first ? '' : r.error || 'Type the code first.';
      i.value = ''; i.focus();
      return;
    }
    closeAsk();
  } catch (err) { if (asking === work) $('askError').textContent = plain(err); } finally { $('askGo').disabled = false; }
};
function closeAsk() { asking = null; $('askBox').close(); $('askFields').replaceChildren(); $('askExtra').replaceChildren(); }
$('askCancel').onclick = closeAsk;
$('askBox').oncancel = (e) => { e.preventDefault(); closeAsk(); };

let codesThen = null;
function showCodes(list, then = null) {
  codesThen = then;
  $('codesList').replaceChildren(...list.map((c) => { const li = document.createElement('li'); li.textContent = c; return li; }));
  $('codesCopy').textContent = 'Copy';
  $('codesBox').showModal();
}
const codesText = () => `EasyToAnimate backup codes for ${user?.email || ''}\r\nEach one works once.\r\n\r\n${[...$('codesList').children].map((l) => l.textContent).join('\r\n')}\r\n`;
$('codesSave').onclick = async () => { try { const p = await host.saveText('EasyToAnimate backup codes', codesText()); if (p) $('codesSave').textContent = 'Saved'; } catch (e) { toast(plain(e), true); } };
$('codesCopy').onclick = async () => { await host.copy(codesText()); $('codesCopy').textContent = 'Copied'; };
$('codesDone').onclick = () => $('codesBox').close();
$('codesBox').onclose = () => { $('codesList').replaceChildren(); $('codesSave').textContent = 'Save as a file'; const t = codesThen; codesThen = null; t?.(); };

// Getting back in
function forgot() {
  const email = $('email').value;
  $('accountBox').close();
  ask({
    title: 'Forgot your password?', text: 'You can set a new one. Type the email of your account first.', fields: [['email', 'Email', 'email', email]], go: 'Continue',
    async work(v) { const { mail } = await host.forgot(v.email); newPassword(v.email, mail); },
  });
}
function newPassword(email, mail) {
  ask({
    title: 'Set a new password', go: 'Set password',
    text: mail ? `If ${email} has an account, a code is on its way there. Look in the spam folder too. A backup code works as well.` : 'Type one of your backup codes. This server can\'t send emails yet, so without a backup code, ask whoever runs it for a way back in.',
    fields: [['code', mail ? 'Code from the email, or a backup code' : 'Backup code'], ['password', 'New password, at least 8 characters', 'password']],
    async work(v) {
      const u = await host.reset(email, v.code, v.password, v.step);
      if (u.need) return u;
      signedIn(u, 'Your new password is set, and you are signed in. Other devices are signed out.');
      return null;
    },
  });
}

// Settings ------------------------------------------------------------------------------
let likes = { mph: false, style: 'normal', camera: 0, smooth: true };
async function openSettings() {
  if (step === 'settings') { closeSheet(); return; }
  if (!SHEETS.includes(step)) cameFrom = step;
  setStep('settings');
  $('settingsTab').setAttribute('aria-pressed', true);
  await showAccount();
}
function showLikes() {
  $('likeMph').value = likes.mph ? '1' : '';
  $('likeStyle').value = likes.style;
  $('likeCamera').value = likes.camera;
  $('likeSmooth').checked = likes.smooth;
  $('version').textContent = `EasyToAnimate ${likes.version}`;
  $('speed').lastChild.textContent = likes.mph ? ' mph' : ' km/h';
}
async function like(more) { likes = await host.likes(more); showLikes(); showReal(); }
const row = (title, text, ...buttons) => {
  const li = document.createElement('li'), who = document.createElement('div'), b = document.createElement('b'), s = document.createElement('span'), box = document.createElement('div');
  b.textContent = title; s.textContent = text; who.append(b, s); box.className = 'do';
  box.append(...buttons.filter(Boolean).map(([label, run, danger]) => { const e = document.createElement('button'); e.textContent = label; e.ariaLabel = `${label}: ${title}`; e.onclick = run; if (danger) e.className = 'danger'; return e; }));
  li.append(who, box);
  return li;
};
async function showAccount() {
  if (!online) return;
  $('settingsNote').textContent = '';
  if (!user) { $('accountRows').replaceChildren(row('You are not signed in', 'With an account, your codes work on any computer and you can publish drives.', ['Sign in', () => openAccount()])); return; }
  let a;
  try { a = await host.settings(); } catch (e) {
    $('accountRows').replaceChildren(row(user.name, user.email, ['Sign out', signOut]));
    $('settingsNote').textContent = plain(e);
    showUser(await host.account());
    return;
  }
  const done = (text) => { toast(text); showAccount(); };
  /** Asks, makes the change, and says so. */
  const change = (what, q, text, then) => ask({ ...q, async work(v) {
    const r = await host.change(what, v);
    if (r.need) return r;
    showUser(await host.account());
    if (then) return then(r, v);
    done(text);
    return null;
  } });
  const emailCode = (to) => change('emailCode', { title: 'Confirm your email', text: `We sent a code to ${to}. Look in the spam folder too.`, fields: [['code', 'Code from the email']], go: 'Confirm' }, 'Your email is confirmed.');
  const twoStep = () => change('twoStep', { title: 'Turn on two-step sign-in', text: 'After your password, you will also type a code from an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or Aegis.', fields: [PASSWORD], go: 'Continue' }, '', (r) => {
    const q = qrcode(0, 'M'); q.addData(r.uri); q.make();
    const pic = document.createElement('div'), p = document.createElement('p'), key = document.createElement('code');
    pic.innerHTML = q.createSvgTag({ cellSize: 4, margin: 12, scalable: true }); pic.role = 'img'; pic.ariaLabel = 'QR code for your authenticator app';
    p.className = 'small'; p.textContent = 'Can\'t scan it? Type this key in the app instead:'; key.textContent = r.secret.match(/.{4}/g).join(' ');
    change('twoStepOn', { title: 'Scan this with your authenticator app', extra: [pic, p, key], fields: [['step', 'The 6 digits it shows now']], go: 'Turn on' }, '', ({ codes }) => { closeAsk(); showCodes(codes, () => done('Two-step sign-in is on. Other devices are signed out.')); });
  });
  const newCodes = () => change('codes', { title: 'Make new backup codes', text: a.codes ? 'The codes you have now stop working.' : 'With a backup code you can set a new password when you forget yours.', fields: [PASSWORD], go: 'Make codes' }, '', ({ codes }) => { closeAsk(); showCodes(codes, showAccount); });
  const mb = (n) => (n / 1048576).toFixed(n < 1e7 && n ? 1 : 0);
  $('accountRows').replaceChildren(
    row('Name', a.name, ['Change', () => change('name', { title: 'Change your name', text: 'Others see it on the drives you publish.', fields: [['name', 'Name', 'text', a.name]] }, 'Your name is changed.')]),
    row('Email', a.mail ? `${a.email}, ${a.confirmed ? 'confirmed' : 'not confirmed yet'}` : a.email,
      a.mail && !a.confirmed && ['Confirm', async () => { try { emailCode((await host.change('confirm')).sent); } catch (e) { toast(plain(e), true); } }],
      ['Change', () => change('email', { title: 'Change your email', fields: [['email', 'New email', 'email'], PASSWORD] }, 'Your email is changed.', (r) => { if (r.sent) emailCode(r.sent); else done('Your email is changed.'); })]),
    row('Password', 'Changing it signs out your other devices.', ['Change', () => change('password', { title: 'Change your password', fields: [PASSWORD, ['fresh', 'New password, at least 8 characters', 'password']] }, 'Your password is changed. Other devices are signed out.')]),
    row('Two-step sign-in', a.two_step ? 'On. Signing in also needs a code from your authenticator app.' : 'Off. Turn it on, so that your password alone is not enough to get in.',
      a.two_step ? ['Turn off', () => change('twoStepOff', { title: 'Turn off two-step sign-in', text: 'Your password alone will be enough to sign in.', fields: [PASSWORD, STEP], go: 'Turn off' }, 'Two-step sign-in is off.')] : ['Turn on', twoStep]),
    row('Backup codes', a.codes ? `${a.codes} left. They get you back in without your password or phone.` : a.mail ? 'None yet. They get you back in without your password or phone.' : 'None yet. Without them, you can\'t get back in if you forget your password.', [a.codes ? 'Make new ones' : 'Make codes', newCodes]),
    row('Other devices', a.others ? `${a.others} signed in` : 'None are signed in', a.others && ['Sign them out', async () => { try { await host.change('others'); done('Your other devices are signed out.'); } catch (e) { toast(plain(e), true); } }]),
    row('Online space', `${mb(a.used)} of ${mb(a.space)} MB used by ${a.drives} ${a.drives === 1 ? 'drive' : 'drives'}`),
    row('Sign out', 'On this computer.', ['Sign out', signOut]),
    row('Delete account', 'Removes your account and everything you put online. Drives on this computer stay.', ['Delete', () => change('delete', { title: 'Delete your account?', text: `This removes your account and ${a.drives} online ${a.drives === 1 ? 'drive' : 'drives'} for good, and their codes stop working. It can't be undone.`, fields: [PASSWORD], go: 'Delete for good', danger: true }, 'Your account is deleted.'), true]),
  );
}
async function signOut() { await host.signOut(); showUser(null); refresh(); }
const refresh = () => { if (step === 'settings') showAccount(); if (step === 'history') listDrives(); if (step === 'community') listShared(true); };

// Publishing ------------------------------------------------------------------------
function openPublish() {
  if (!user) { openAccount(true, 'You need an account to publish a drive.', openPublish); return; }
  $('publishTitle').textContent = `Publish “${takeName()}”`;
  $('publishBox').showModal();
}
async function publish() {
  const how = document.querySelector('[name=how]:checked').value;
  $('publishBox').close();
  await busy('Making the video…', async () => {
    const film = await makeFilm();
    tell('Putting it online…');
    const made = await host.publish({ ...await pieces(), how, ...film });
    take.id = made.id;
    if (how === 'free') await showCode(made);
    else toast(`“${made.name}” is in the showcase. You can take it down in History.`, false, 9000);
  });
}

/** Films the drive as you see it, as fast as this computer can. */
let film = null;
async function makeFilm() {
  const fps = 24, seconds = Math.min(20, (take.frames.length - 1) / take.rate), count = Math.max(2, Math.floor(seconds * fps));
  const paper = new OffscreenCanvas(640, 360), ink = paper.getContext('2d');
  const output = new Output({ format: new WebMOutputFormat(), target: new BufferTarget() });
  const source = new CanvasSource(paper, { codec: 'vp8', bitrate: 1.6e6, keyFrameInterval: 2 });
  output.addVideoTrack(source, { frameRate: fps });
  await output.start();
  const was = { playAt, playing, lookAround };
  let poster;
  film = { w: 640, h: 360 };
  try {
    renderer.setPixelRatio(1);
    playing = false; lookAround = false;
    for (let i = 0; i < count; i++) {
      playAt = i / fps;
      tick(0);
      ink.drawImage(canvas, 0, 0, 640, 360);
      await source.add(i / fps, 1 / fps);
      if (i === Math.floor(count / 2)) poster = await paper.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
      if (i % 24 === 0) { tell(`Making the video… ${Math.round((i / count) * 100)}%`); await new Promise((r) => setTimeout(r)); }
    }
    await output.finalize();
  } finally {
    film = null;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    ({ playAt, playing, lookAround } = was);
  }
  return { video: new Uint8Array(output.target.buffer), poster: new Uint8Array(await poster.arrayBuffer()) };
}

// Community ----------------------------------------------------------------------------
let kind = 'all', oldest = null;
async function listShared(again) {
  if (again) { oldest = null; $('shared').replaceChildren(); $('noShared').textContent = 'Loading…'; $('moreShared').hidden = true; }
  const asked = kind;
  try {
    const list = await host.community(asked, oldest);
    if (asked !== kind) return;
    $('noShared').textContent = $('shared').children.length || list.length ? '' : 'Nothing here yet. Record a drive and press Publish to be the first.';
    $('moreShared').hidden = list.length < 24;
    oldest = list.at(-1)?.published_at;
    $('shared').append(...list.map(card));
  } catch (e) { $('noShared').textContent = plain(e); }
}
function card(d) {
  const li = document.createElement('li');
  const el = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; e.textContent = text; return e; };
  const v = document.createElement('video');
  Object.assign(v, { src: d.video, poster: d.poster, preload: 'none', muted: true, loop: true, tabIndex: 0, ariaLabel: `Play ${d.name}` });
  const turn = () => (v.paused ? v.play().catch(() => {}) : v.pause());
  v.onclick = turn;
  v.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); turn(); } };
  const get = el('div', 'get', '');
  if (d.code) {
    const copy = el('button', '', 'Copy code');
    copy.onclick = async () => { await host.copy(spaced(d.code)); copy.textContent = 'Copied'; };
    get.append(el('span', 'key', spaced(d.code)), copy);
  } else get.append(el('span', 'by', 'Showcase, to watch only'));
  li.append(v, el('b', '', d.name), el('div', 'by', `${d.mine ? 'You' : d.maker}, ${Math.round(d.seconds)} s`), get);
  return li;
}
const day = (t) => {
  const d = new Date(t), days = Math.round((new Date(t).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5);
  const word = { '-1': 'yesterday', 0: 'today', 1: 'tomorrow' }[days] || d.toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
  return `${word} at ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
};
async function showCode(h) {
  $('codeTitle').textContent = h.name;
  $('code').textContent = spaced(h.code);
  const where = h.only || !user ? 'on this computer' : 'on any computer with the plugin';
  $('codeUntil').textContent = h.expires === null ? `Works ${where}, for everyone, and never expires.` : `Works ${where} until ${day(h.expires)}. After that, turn it on again in History.`;
  $('codeOnly').textContent = h.only ? `It is not online: ${h.only}` : online && !user ? 'Sign in before you get a code to use it on other computers too.' : '';
  $('codeCopy').textContent = 'Copy code';
  const s = await host.blenderState();
  const [text, label, work] = !s.addon || s.old
    ? [s.old ? 'The plugin in Blender is an older one that does not take codes.' : 'Blender needs the plugin first.', s.old ? 'Update the Blender plugin' : 'Add the Blender plugin', addPlugin]
    : s.open ? ['', '', null] : ['Blender is not open.', 'Open Blender', () => host.openBlender()];
  $('codeHelp').hidden = !work;
  $('codeHelp').firstElementChild.textContent = text;
  $('codeHelp').lastElementChild.textContent = label;
  $('codeHelp').lastElementChild.onclick = () => { $('codeBox').close(); busy(label === 'Open Blender' ? 'Opening Blender…' : 'Adding the plugin to Blender…', work); };
  if (!$('codeBox').open) $('codeBox').showModal();
}

// History -----------------------------------------------------------------------
let cameFrom = 'start', historyTimer = null;
const SHEETS = ['history', 'community', 'settings'];
async function openHistory() {
  if (step === 'history') { closeSheet(); return; }
  if (!SHEETS.includes(step)) cameFrom = step;
  await listDrives();
  setStep('history');
  $('historyTab').setAttribute('aria-pressed', true);
  historyTimer = setInterval(listDrives, 30000);
}
async function openCommunity() {
  if (step === 'community') { closeSheet(); return; }
  if (!SHEETS.includes(step)) cameFrom = step;
  setStep('community');
  $('communityTab').setAttribute('aria-pressed', true);
  await listShared(true);
}
function closeSheet() {
  setStep(cameFrom);
  if (cameFrom === 'setup') rebuild();
}
function timeLeft(ms) {
  const m = Math.ceil(ms / 60000), h = Math.floor(m / 60);
  return h ? `Works for ${h} h ${m % 60} min` : `Works for ${m} min`;
}
async function listDrives() {
  const { drives: list, problem } = await host.history();
  $('historyHint').textContent = problem || (user ? 'A code works for 24 hours on any computer with the plugin, and you can turn it on again here at any time.'
    : `A code works for 24 hours on this computer, and you can turn it on again here at any time.${online ? ' Sign in to use your codes on other computers too.' : ''}`);
  const held = document.activeElement?.closest?.('#drives button')?.dataset.key;
  $('noDrives').hidden = !!list.length;
  $('drives').replaceChildren(...list.map((h) => {
    const on = !!h.code && (h.expires === null || h.expires > Date.now()), out = h.visibility !== 'private';
    const li = document.createElement('li');
    li.className = on ? '' : h.code ? 'ended' : 'ended none';
    const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; e.textContent = text; return e; };
    const who = el('div', 'who', '');
    const made = day(h.made);
    who.append(el('b', '', h.name), el('span', '', `${made[0].toUpperCase()}${made.slice(1)}${h.seconds ? `, ${Math.round(h.seconds)} s long` : ''}`));
    const act = (key, text, fn, main) => {
      const b = el('button', main ? 'main' : '', text);
      b.dataset.key = `${key} ${h.id}`;
      b.onclick = () => busy('One moment…', async () => { await fn(); await listDrives(); });
      if (key === 'delete' && h.live) {
        const go = b.onclick; // what is online does not go to the Recycle Bin
        b.onclick = () => { b.textContent = 'Delete for good?'; b.onclick = go; };
      }
      return b;
    };
    const buttons = el('div', 'do', '');
    if (on) {
      const copy = act('copy', 'Copy code', () => {}, false);
      copy.onclick = async () => { await host.copy(spaced(h.code)); copy.textContent = 'Copied'; };
      buttons.append(copy);
    } else if (h.visibility !== 'showcase') {
      buttons.append(act('on', h.code ? 'Turn on again' : 'Make a code', async () => showCode({ ...h, ...await host.renew(h), only: h.live ? '' : user && 'This drive was made before you signed in.' }), true));
    }
    if (out && h.live) buttons.append(act('down', 'Unpublish', () => host.unpublish(h)));
    buttons.append(act('delete', 'Delete', async () => { await host.forget(h); toast(h.live ? `“${h.name}” is deleted.` : `“${h.name}” is in the Recycle Bin.`); }));
    li.append(who, el('div', 'key', h.code ? spaced(h.code) : 'No code'), el('div', 'left', h.visibility === 'free' ? 'Free for everyone, never expires' : [on ? timeLeft(h.expires - Date.now()) : h.code ? 'Expired' : '', out ? 'In the showcase' : ''].filter(Boolean).join('. ')), buttons);
    return li;
  }));
  if (held) [...$('drives').querySelectorAll('button')].find((b) => b.dataset.key === held)?.focus();
}
async function saveGLB() {
  await busy('Making the file…', async () => {
    const path = await host.saveFile(`${takeName()}.glb`, await animatedGLB(car, take, takeName()));
    if (path) toast(`Saved to ${path}`);
  });
}

// Loop ------------------------------------------------------------------------
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  if (film) { last = now; return; }
  tick(Math.max(0, (now - last) / 1000));
  last = now;
}
function tick(dt) {
  const inp = read(dt);
  if (inp.pad !== controllerSeen) {
    controllerSeen = inp.pad;
    $('pad').className = inp.pad ? '' : 'off';
    $('pad').lastElementChild.textContent = inp.pad ? 'Controller ready' : 'Press any button on your controller';
    if (step === 'drive') showHelp(!!inp.pad);
  }
  let cam = orbitCam, row = null, channels = null;
  if (inp.confirm && document.activeElement === document.body) {
    if (step === 'setup') setupGo(); else if (step === 'place') startDrive();
  }
  if (step === 'drive') {
    if (inp.camera) nextCamera();
    if (inp.restart) drive.reset();
    row = drive.advance(dt, inp);
    channels = drive.channels;
    cam = driveCam;
    $('speed').firstElementChild.textContent = Math.round(Math.abs(drive.v.speed) * (likes.mph ? 2.23694 : 3.6));
    $('rec').classList.toggle('on', drive.recording);
    $('rec').children[1].textContent = clock(drive.seconds);
    if (inp.finish) finishDrive();
  } else if (step === 'review') {
    const total = (take.frames.length - 1) / take.rate;
    if (playing) playAt = (playAt + dt) % total;
    row = at(take, playAt);
    channels = take.channels;
    if (!lookAround) cam = driveCam;
    $('scrub').value = (playAt / total) * 1000;
    $('time').textContent = `${clock(playAt)} of ${clock(total)}`;
  }
  let cx = 0, cy = 0, cz = 0;
  if (step === 'place') [cx, cy, cz] = [start.x, start.y, start.z];
  const reach = world.place ? Math.max(200, world.place.size) : 0;
  scene.fog.near = reach ? reach * 0.6 : 90; scene.fog.far = reach ? reach * 2.4 : 420;
  if (row) {
    applyRow(car, channels, row, driveCam);
    [cx, cy, cz] = [row[0], row[1], row[2]];
    if (step === 'review' && lookAround) {
      const want = new THREE.Vector3(cx, cz + 0.6, -cy), move = want.sub(orbit.target);
      orbit.target.add(move); orbitCam.position.add(move);
    }
  }
  world.follow(cx, cy);
  sun.target.position.set(cx, cz, -cy);
  sun.position.set(cx - 9, cz + 18, -cy + 7);
  if (orbit.enabled) orbit.update();
  const w = film?.w || innerWidth, h = film?.h || innerHeight;
  if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) renderer.setSize(w, h, false);
  // Keep the car clear of the start card and the bottom bars.
  if (cam === orbitCam) {
    const up = step === 'setup' || step === 'place' || step === 'review' ? 75 : 0;
    if (step === 'start') cam.setViewOffset(w, h, -w * 0.17, 0, w, h); else cam.setViewOffset(w, h, 0, up, w, h);
  }
  if (cam.aspect !== w / h) { cam.aspect = w / h; cam.updateProjectionMatrix(); }
  if (step === 'start' && car) car.group.rotation.z += dt * 0.25;
  renderer.render(scene, cam);
  if (step === 'setup') placeTags();
}

// Wiring ------------------------------------------------------------------------
for (const [sel, src] of [['style', STYLES], ['likeStyle', STYLES], ['map', MAPS]]) {
  for (const [k, v] of Object.entries(src)) $(sel).append(new Option(v.label, k));
}
// The real car: its speed, brakes and suspension -------------------------------
let real = null;
for (const c of CARS) $('realList').append(new Option(c.name));
for (const [k, v] of Object.entries(KINDS)) $('ownKind').append(new Option(v.label, k));
function setReal(c, typed = '') {
  real = c && { ...c };
  $('realEdit').hidden = !real && !typed;
  $('realEdit').setAttribute('aria-expanded', false);
  $('realOwn').hidden = true;
  if (real) fillOwn(); else if (typed) { real = { name: typed, own: true, guess: true, kind: 'family', hp: 150, kg: 1400, t100: 9, top: 200, brake: null, drive: 'f' }; fillOwn(); openOwn(true); }
  showReal();
}
function fillOwn() { $('ownKind').value = real.kind; $('ownTop').value = real.top; $('ownT100').value = real.t100; $('ownKg').value = real.kg; }
function openOwn(on) { $('realOwn').hidden = !on; $('realEdit').setAttribute('aria-expanded', on); }
function showReal() {
  if (!real) { $('realFacts').textContent = 'Its real speed, acceleration, braking and suspension are used.'; return; }
  const t = tune(real), deg = (r) => (r * 180 * 9.81 / Math.PI).toFixed(1);
  const lead = real.own ? `${real.name} is not in the list, so fill in its figures. ` : real.guess ? `${real.name}, partly estimated: ` : `${real.name}: `;
  $('realFacts').textContent = `${lead}${likes.mph ? `${Math.round(real.top / 1.609344)} mph` : `${real.top} km/h`}, 0 to 100 km/h in ${real.t100} s, ${real.kg.toLocaleString('en')} kg, stops from 100 in ${real.brake || `about ${KINDS[real.kind].brake}`} m. Suspension is an estimate for a ${KINDS[real.kind].label.toLowerCase().replace(/^(suv|formula)/, (x) => (x === 'suv' ? 'SUV' : 'Formula'))}: springs ${t.hz} Hz, ${deg(t.roll)}° lean and ${deg(t.dive)}° dive at 1 g.`;
}
$('real').oninput = () => { const v = $('real').value; const c = CARS.find((x) => x.name === v); if (c) setReal(c); };
$('real').onchange = () => {
  const v = $('real').value.trim(), c = findCar(v);
  if (real && v === real.name) return;
  if (c) $('real').value = c.name;
  setReal(c, v);
};
$('real').onkeydown = (e) => { if (e.key === 'Enter') $('real').blur(); };
$('realEdit').onclick = () => openOwn($('realOwn').hidden);
for (const id of ['ownKind', 'ownTop', 'ownT100', 'ownKg']) $(id).onchange = () => {
  const num = (e, was) => { const v = parseFloat($(e).value); return v >= +$(e).min && v <= +$(e).max ? v : was; };
  if (id === 'ownKind') Object.assign(real, { kind: $('ownKind').value, brake: null });
  Object.assign(real, { top: num('ownTop', real.top), t100: num('ownT100', real.t100), kg: num('ownKg', real.kg), guess: true });
  // Power follows from weight and sprint, so that own figures always fit together.
  if (id !== 'ownKind') real.hp = Math.max(real.kg * 0.65 / real.t100, real.own ? 0 : real.hp);
  fillOwn(); showReal();
};
$('smooth').onclick = async () => { const on = !place.smoothed; await smoothRoad(on); pickStart(); };
$('open').onclick = () => openFile(null);
$('sample').onclick = () => useCar(new Car(sampleCar(), 'Sample car', false)) || (chosen = true);
$('flip').onclick = () => { car.flip(); car.frontSure = true; rebuild(); };
$('turn').onclick = () => { car.turn(); car.frontSure = true; rebuild(); };
$('tip').onclick = () => { car.tip(); rebuild(); frameCar(); };
$('fix').onclick = () => { setFixing(!fixing); if (!fixing) rebuild(); };
$('length').onchange = () => { const v = parseFloat($('length').value); if (v >= 0.5 && v <= 30) { car.length = v; rebuild(); frameCar(); } };
// With a scene, the start is always shown before driving.
const setupGo = () => ($('map').value === 'scene' ? pickStart() : startDrive());
$('go').onclick = setupGo;
$('scene').onclick = () => openScene(null);
$('otherScene').onclick = () => openScene(null);
$('placeGo').onclick = startDrive;
$('placeBack').onclick = () => backToSetup();
$('sceneScale').onchange = () => {
  const v = parseFloat($('sceneScale').value);
  if (!(v > 0)) return;
  const k = v / place.scale;
  if (place.smoothed) { place.smoothed.undo(); place.smoothed = null; } // what counts as a bump depends on the size
  place.setScale(v);
  start = { ...start, x: start.x * k, y: start.y * k, z: start.z * k };
  pickStart();
};
$('finish').onclick = finishDrive;
$('restart').onclick = () => { drive.reset(); $('restart').blur(); };
$('camera').onclick = () => { nextCamera(); $('camera').blur(); };
$('play').onclick = () => { playing = !playing; $('play').textContent = playing ? '❚❚' : '▶'; $('play').ariaLabel = playing ? 'Pause' : 'Play'; };
$('scrub').oninput = () => { playing = false; $('play').textContent = '▶'; playAt = ($('scrub').value / 1000) * (take.frames.length - 1) / take.rate; };
$('look').onclick = () => {
  lookAround = !lookAround;
  $('look').setAttribute('aria-pressed', lookAround);
  if (lookAround) {
    driveCam.getWorldPosition(orbitCam.position);
    const row = at(take, playAt);
    orbit.target.set(row[0], row[2] + 0.6, -row[1]);
  }
};
$('again').onclick = startDrive;
$('send').onclick = getCode;
$('historyTab').onclick = openHistory;
$('historyBack').onclick = closeSheet;
$('communityTab').onclick = openCommunity;
$('communityBack').onclick = closeSheet;
$('moreShared').onclick = () => listShared(false);
for (const b of $('kinds').children) b.onclick = () => { kind = b.dataset.kind; for (const o of $('kinds').children) o.setAttribute('aria-pressed', o === b); listShared(true); };
$('publish').onclick = openPublish;
$('publishGo').onclick = publish;
$('publishCancel').onclick = () => $('publishBox').close();
$('account').onclick = () => (user ? step !== 'settings' && openSettings() : openAccount());
$('settingsTab').onclick = openSettings;
$('settingsBack').onclick = closeSheet;
$('forgot').onclick = forgot;
CAMERAS.forEach((c, i) => $('likeCamera').append(new Option(c, i)));
$('likeMph').onchange = () => like({ mph: !!$('likeMph').value });
$('likeStyle').onchange = () => { $('style').value = $('likeStyle').value; like({ style: $('likeStyle').value }); };
$('likeCamera').onchange = () => like({ camera: Number($('likeCamera').value) });
$('likeSmooth').onchange = () => like({ smooth: $('likeSmooth').checked });
$('accountForm').onsubmit = submitAccount;
$('accountSwitch').onclick = () => setJoining(!joining);
$('accountCancel').onclick = () => $('accountBox').close();
$('codeDone').onclick = () => $('codeBox').close();
$('codeCopy').onclick = async () => { await host.copy($('code').textContent); $('codeCopy').textContent = 'Copied'; };
$('glb').onclick = saveGLB;
$('steps').onclick = (e) => {
  const s = e.target.dataset?.for;
  if (s === 'start') setStep('start');
  if (s === 'setup' && car) backToSetup();
};
function backToSetup() { car.group.rotation.z = 0; rebuild(); setStep('setup'); world.set('flat'); frameCar(); }

let drags = 0;
addEventListener('dragenter', (e) => { e.preventDefault(); drags++; $('drop').firstElementChild.textContent = chosen && step !== 'start' ? 'Drop a scene here' : 'Drop the car here'; $('drop').classList.add('show'); });
addEventListener('dragleave', () => { if (--drags <= 0) { drags = 0; $('drop').classList.remove('show'); } });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault(); drags = 0; $('drop').classList.remove('show');
  const f = e.dataTransfer.files[0];
  if (!f) return;
  // Once there is a car, a dropped file is the place to drive in. The first page always takes a car.
  if (chosen && step !== 'start') openScene(host.pathOf(f)); else openFile(host.pathOf(f));
});

async function addonState() {
  const s = await host.blenderState();
  $('addonText').textContent = s.old ? 'The Blender plugin has an update. Install it, then restart Blender.' : s.addon ? 'The Blender plugin is installed. In Blender, press N and open the Drive tab.'
    : s.blender ? 'Add the plugin to Blender to bring your drives in with a code, or to send a car from Blender here.'
      : 'Blender was not found on this computer yet. You can point to it when you get your first code.';
  $('addon').hidden = !s.blender;
  $('addon').textContent = s.old ? 'Update the Blender plugin' : s.addon ? 'Install it again' : 'Add the Blender plugin';
}
async function addPlugin() {
  await host.installAddon();
  await addonState();
  toast('Done. Restart Blender, press N in the 3D view and open the Drive tab.', false, 10000);
}
$('addon').onclick = async () => {
  if (await busy('Adding the plugin to Blender…', async () => { await addPlugin(); return true; })) return;
  $('byHand').hidden = false;
};
$('showPlugin').onclick = () => host.showPlugin();
host.onOpen(async ({ car: c, scene: sc }) => { if (c) await openFile(c, sc); else if (sc) await openScene(sc); });

car = new Car(sampleCar(), 'Sample car', false).build();
zup.add(car.group);
orbitCam.position.set(-4.6, 2.1, -5.2);
orbit.target.set(0, 0.55, 0);
orbit.update();
setStep('start');
orbitCam.lookAt(orbit.target);
$('pad').lastElementChild.textContent = 'Press any button on your controller';
addonState();
requestAnimationFrame(frame);
// The backup, for whoever runs the server.
$('ownerOpen').onclick = () => { $('ownerError').textContent = $('ownerDone').textContent = ''; $('ownerBox').showModal(); };
$('ownerClose').onclick = () => { $('ownerKey').value = ''; $('ownerBox').close(); };
async function serverCopy(put) {
  const all = [$('ownerBackup'), $('ownerRestore'), $('ownerClose')];
  $('ownerError').textContent = ''; $('ownerDone').textContent = 'Working…';
  all.forEach((b) => { b.disabled = true; });
  progress = (p) => { $('ownerDone').textContent = `${put ? 'Putting it back' : 'Downloading'}… ${p}%`; };
  try {
    const r = await host.backup($('ownerKey').value.trim(), put);
    $('ownerDone').textContent = !r ? '' : put ? `Done. Accounts on the server now: ${r.users}. Drives: ${r.drives}.` : `Done. The backup is in ${r.folder}, ${(r.size / 1048576).toFixed(1)} MB in all.`;
  } catch (e) { $('ownerDone').textContent = ''; $('ownerError').textContent = plain(e); } finally { progress = null; all.forEach((b) => { b.disabled = false; }); }
}
$('ownerWay').onclick = async () => {
  $('ownerError').textContent = $('ownerDone').textContent = '';
  try {
    const r = await host.wayIn($('ownerKey').value.trim(), $('ownerMail').value);
    $('ownerDone').textContent = `Code for ${r.name}: ${r.code}. It works once, for 24 hours. They press Sign in, Forgot your password, and type it there. Give it only to them, and only when you are sure who asks. It also turns off their two-step sign-in.`;
  } catch (e) { $('ownerError').textContent = plain(e); }
};
$('ownerBackup').onclick = () => serverCopy(false);
$('ownerRestore').onclick = () => serverCopy(true);
let progress = null;
host.onProgress((p) => { if (progress) progress(p); else if ($('busy').classList.contains('show')) $('busy').firstElementChild.textContent = `Putting it online… ${p}%`; });

let online = false;
host.likes().then((l) => { likes = l; if (!(l.style in STYLES)) likes.style = 'normal'; if (!CAMERAS[l.camera]) likes.camera = 0; $('style').value = likes.style; showLikes(); });
host.hasOnline().then(async (yes) => { online = yes; document.body.classList.toggle('has-online', yes); if (yes) showUser(await host.account()); });
host.ready();

// Used by the automatic tests.
window.__app = { get car() { return car; }, get drive() { return drive; }, get take() { return take; }, get step() { return step; }, get place() { return place; }, get start() { return start; }, get real() { return real; }, tune, openFile, openScene, takeFiles, animatedGLB };
