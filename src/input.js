// Xbox controller (standard gamepad layout) and keyboard.
const keys = new Set();
let edges = [];
const HANDLED = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'];
const typing = (e) => /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'range';
window.addEventListener('keydown', (e) => {
  if (typing(e)) return;
  if (HANDLED.includes(e.code) && document.body.dataset.step === 'drive') e.preventDefault();
  if (!e.repeat) edges.push(e.code);
  keys.add(e.code);
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

const curve = (v, dead = 0.12, pow = 1.5) => {
  const a = Math.abs(v);
  return a < dead ? 0 : Math.sign(v) * Math.pow((a - dead) / (1 - dead), pow);
};
let kbSteer = 0;
let before = [];

export function pad() {
  const list = [...(navigator.getGamepads?.() || [])].filter((p) => p && p.connected);
  return list.find((p) => p.mapping === 'standard') || list[0] || null;
}

/** Reads the controls once per frame. */
export function read(dt) {
  const down = (...c) => c.some((k) => keys.has(k));
  const target = (down('KeyD', 'ArrowRight') ? 1 : 0) - (down('KeyA', 'ArrowLeft') ? 1 : 0);
  kbSteer += Math.max(-1, Math.min(1, (target - kbSteer) * 40)) * Math.min(Math.abs(target - kbSteer), dt * 4);
  const inp = {
    throttle: down('KeyW', 'ArrowUp') ? 1 : 0,
    brake: down('KeyS', 'ArrowDown') ? 1 : 0,
    steer: kbSteer,
    handbrake: down('Space'),
    lookX: 0, lookY: 0,
    finish: edges.includes('Escape'), camera: edges.includes('KeyC'),
    restart: edges.includes('KeyR'), confirm: edges.includes('Enter'),
    pad: null,
  };
  edges = [];
  const p = pad();
  if (p) {
    const b = (i) => p.buttons[i]?.value || 0;
    const hit = (i) => !!p.buttons[i]?.pressed && !before[i];
    inp.pad = p.id.replace(/\s*\(.*$/, '') || 'Controller';
    inp.throttle = Math.max(inp.throttle, b(7) < 0.04 ? 0 : b(7));
    inp.brake = Math.max(inp.brake, b(6) < 0.04 ? 0 : b(6));
    const s = curve(p.axes[0] || 0);
    if (Math.abs(s) > Math.abs(inp.steer)) inp.steer = s;
    inp.handbrake ||= !!p.buttons[0]?.pressed;
    inp.lookX = curve(p.axes[2] || 0, 0.15, 1);
    inp.lookY = curve(p.axes[3] || 0, 0.15, 1);
    inp.finish ||= hit(1);
    inp.restart ||= hit(2) || hit(8);
    inp.camera ||= hit(3);
    inp.confirm ||= hit(9);
    before = p.buttons.map((x) => x.pressed);
  } else before = [];
  return inp;
}
