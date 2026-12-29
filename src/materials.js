import * as THREE from 'three';

const MAPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap', 'specularMap', 'lightMap', 'displacementMap'];
const done = new WeakMap();

const usable = (t) => {
  const i = t?.image;
  if (!i) return false;
  if (i.data) return i.data.length > 0 && i.width > 0;
  if ('naturalWidth' in i) return i.complete && i.naturalWidth > 0;
  return (i.width || 0) > 0;
};

let paper = null;
/** How see-through a texture really is: the share of clear, half clear and solid spots. */
function alphaOf(t) {
  const i = t.image;
  if (i.data) return null;
  paper ||= new OffscreenCanvas(512, 512).getContext('2d', { willReadFrequently: true });
  paper.clearRect(0, 0, 512, 512);
  paper.imageSmoothingEnabled = false; // real spots, not mixtures of them
  try { paper.drawImage(i, 0, 0, 512, 512); } catch { return null; }
  const d = paper.getImageData(0, 0, 512, 512).data;
  let clear = 0, half = 0;
  for (let k = 3; k < d.length; k += 4) { if (d[k] < 16) clear++; else if (d[k] < 240) half++; }
  return { clear: clear / 262144, half: half / 262144, solid: 1 - (clear + half) / 262144 };
}

/**
 * Many downloads mark everything as see-through, also solid paint. Such parts are drawn in the wrong order,
 * so you look into the car. Only what is really see-through stays that way.
 */
function settleAlpha(m) {
  if (!m.transparent || m.opacity < 0.99 || m.alphaMap || m.transmission > 0) return;
  const a = m.map ? alphaOf(m.map) : { clear: 0, half: 0, solid: 1 };
  if (!a) return;
  if (a.clear + a.half < 0.001) m.transparent = false;
  else if (a.half < 0.15 * (a.half + a.solid)) { m.transparent = false; m.alphaTest = 0.5; } // stickers and grilles: there or not there
  else if (a.solid < 0.5) return; // glass
  m.depthWrite = true;
  m.needsUpdate = true;
}

/** Drops textures that never arrived, and turns old-style materials into the kind Blender understands. */
export function cleanMaterial(m) {
  if (Array.isArray(m)) return m.map(cleanMaterial);
  if (!m) return new THREE.MeshStandardMaterial({ color: 0xb8bcbe });
  if (done.has(m)) return done.get(m);
  let out = m;
  for (const k of MAPS) if (m[k] && !usable(m[k])) { m[k] = null; m.needsUpdate = true; }
  if (m.isMeshPhongMaterial || m.isMeshLambertMaterial) {
    out = new THREE.MeshStandardMaterial({
      name: m.name, color: m.color, map: m.map, normalMap: m.normalMap, emissive: m.emissive, emissiveMap: m.emissiveMap,
      emissiveIntensity: m.emissiveIntensity, opacity: m.opacity, transparent: m.transparent, alphaTest: m.alphaTest, side: m.side,
      vertexColors: m.vertexColors, metalness: 0,
      roughness: m.shininess === undefined ? 0.85 : Math.min(0.95, Math.max(0.12, Math.sqrt(2 / (Math.max(0, m.shininess) + 2)))),
    });
  }
  settleAlpha(out);
  for (const k of MAPS) if (out[k]) out[k].anisotropy = 8; // keeps the road sharp into the distance
  done.set(m, out);
  return out;
}
