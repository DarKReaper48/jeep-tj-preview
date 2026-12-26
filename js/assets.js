// Fetches the photographs, scanned rocks and plants that make up the scene (see scene/CREDITS.md).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/** Fetch and decode a picture without any colour conversion. */
async function picture(url, options = {}) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} could not be loaded (${r.status}).`);
  return createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none', ...options });
}

/** A picture as a texture of plain numbers (or of real colours, with `colour`), already on the graphics card. */
export async function loadTexture(renderer, url, { wrap = false, most = 16384, mip = false, colour = false } = {}) {
  let image = await picture(url);
  const limit = Math.min(most, renderer.capabilities.maxTextureSize);
  if (image.width > limit) {
    const small = await createImageBitmap(image, { resizeWidth: limit, resizeHeight: Math.round((image.height * limit) / image.width), resizeQuality: 'high' });
    image.close();
    image = small;
  }
  const t = new THREE.Texture(image);
  t.flipY = false;
  t.generateMipmaps = mip;
  t.minFilter = mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  if (wrap) t.wrapS = THREE.RepeatWrapping;
  if (mip) t.anisotropy = 4;
  if (colour) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  renderer.initTexture(t);
  image.close();
  return t;
}

/** Copy part of a picture into bytes. `take` picks, for each output channel, [picture, x, y, channel]. */
function mixChannels(size, take, out, offset) {
  const canvas = new OffscreenCanvas(size[0], size[1]), g = canvas.getContext('2d', { willReadFrequently: true });
  take.forEach(([image, x, y, from], to) => {
    if (!image) {
      for (let i = to; i < size[0] * size[1] * 4; i += 4) out[offset + i] = 255;
      return;
    }
    g.clearRect(0, 0, ...size);
    g.drawImage(image, x, y, ...size, 0, 0, ...size);
    const d = g.getImageData(0, 0, ...size).data;
    for (let i = 0; i < d.length; i += 4) out[offset + i + to] = d[i + from];
  });
}

function finish(tex, { colour = false, anisotropy = 4, wrap = THREE.RepeatWrapping } = {}) {
  tex.wrapS = tex.wrapT = wrap;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  if (colour) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Stacked ground surfaces as texture arrays: colour with height, and slopes. */
export async function loadGround({ lite, folder = 'scene/ground' }) {
  const tag = lite ? '512' : '1k';
  const [colour, relief] = await Promise.all([picture(`${folder}/${tag}-colour.webp`), picture(`${folder}/${tag}-relief.webp`)]);
  const n = colour.width, layers = colour.height / n, bytes = n * n * 4;
  const a = new Uint8Array(bytes * layers), b = new Uint8Array(bytes * layers);
  for (let k = 0; k < layers; k++) {
    const y = k * n;
    mixChannels([n, n], [[colour, 0, y, 0], [colour, 0, y, 1], [colour, 0, y, 2], [relief, 2 * n, y, 0]], a, k * bytes);
    mixChannels([n, n], [[relief, 0, y, 0], [relief, n, y, 0], [null], [null]], b, k * bytes);
    await new Promise((r) => setTimeout(r)); // let the page breathe
  }
  colour.close();
  relief.close();
  const make = (data, srgb) => finish(new THREE.DataArrayTexture(data, n, n, layers), { colour: srgb, anisotropy: lite ? 3 : 8 });
  return { colour: make(a, true), slope: make(b, false), layers };
}

/** Two grey pictures side by side as one texture, in its red and green channels. */
export async function loadPair(url) {
  const image = await picture(url), n = image.height, data = new Uint8Array(n * n * 4);
  mixChannels([n, n], [[image, 0, 0, 0], [image, n, 0, 0], [null], [null]], data, 0);
  image.close();
  const tex = finish(new THREE.DataTexture(data, n, n), { wrap: THREE.ClampToEdgeWrapping });
  return { tex, data, size: n };
}

/** The numbers in a grey picture, 0 to 255. */
export async function loadGrey(url) {
  const image = await picture(url), { width, height } = image, all = new Uint8Array(width * height * 4), data = new Uint8Array(width * height);
  mixChannels([width, height], [[image, 0, 0, 0]], all, 0);
  image.close();
  for (let i = 0; i < data.length; i++) data[i] = all[i * 4];
  return { width, height, data };
}

/** Shapes that may be missing: the page still works without them. */
const optional = (url) => loadShapes(url).catch((error) => {
  console.warn(error);
  return null;
});

/** Work out the third part of a normal map from the other two. */
function complete(n) {
  for (let i = 0; i < n.length; i += 4) {
    const x = n[i] / 127.5 - 1, y = n[i + 1] / 127.5 - 1;
    n[i + 2] = 127.5 * (1 + Math.sqrt(Math.max(0, 1 - x * x - y * y)));
  }
  return n;
}

/** Scanned rocks and logs: one shared picture, its normal map, and the shapes. */
export async function loadRocks({ lite }) {
  const tag = lite ? '512' : '1k';
  const [colour, normal, shapes] = await Promise.all([picture(`scene/rocks/${tag}-colour.webp`), picture(`scene/rocks/${tag}-normal.webp`), optional('scene/rocks/rocks.glb')]);
  const { width: w, height: h } = colour, a = new Uint8Array(w * h * 4), b = new Uint8Array(w * h * 4);
  mixChannels([w, h], [[colour, 0, 0, 0], [colour, 0, 0, 1], [colour, 0, 0, 2], [null]], a, 0);
  mixChannels([w, h], [[normal, 0, 0, 0], [normal, 0, h, 0], [null], [null]], b, 0);
  colour.close();
  normal.close();
  const make = (data, srgb) => finish(new THREE.DataTexture(data, w, h), { colour: srgb, anisotropy: lite ? 2 : 6 });
  return { colour: make(a, true), normal: make(complete(b), false), shapes };
}

/** Plants made of flat cards: colour with the cut-out in alpha, and the shapes. */
export async function loadPlants({ lite, folder = 'scene/plants', name = 'plants' }) {
  const tag = lite ? '512' : '1k';
  const [colour, cut, shapes] = await Promise.all([picture(`${folder}/${tag}-colour.webp`), picture(`${folder}/${tag}-cut.webp`), optional(`${folder}/${name}.glb`)]);
  const { width: w, height: h } = colour, a = new Uint8Array(w * h * 4);
  mixChannels([w, h], [[colour, 0, 0, 0], [colour, 0, 0, 1], [colour, 0, 0, 2], [cut, 0, 0, 0]], a, 0);
  colour.close();
  cut.close();
  return { colour: finish(new THREE.DataTexture(a, w, h), { colour: true, anisotropy: lite ? 2 : 4, wrap: THREE.ClampToEdgeWrapping }), shapes };
}

/** Young firs and pines: their boughs as cards, and `about` with the line of each trunk and where its bark is. */
export async function loadTrees({ lite }) {
  const [trees, about] = await Promise.all([loadPlants({ lite, folder: 'scene/trees', name: 'trees' }), fetch('scene/trees/trees.json').then((r) => r.json())]);
  for (const [name, { boundingBox: b }] of Object.entries(trees.shapes ?? {})) {
    // A seedling is all twigs. Its stem is a straight one.
    about[name] ??= { high: b.max.y, wide: b.max.x - b.min.x, rings: [[0, 0, 0, 1], [0, 0.85 * b.max.y, 0, 0.3]], bark: about[name.startsWith('fir') ? 'firA' : 'pineB'].bark };
  }
  return { ...trees, about };
}

/** The steel drum: three paint colours side by side with the roughness in alpha, and a normal map. */
export async function loadDrum() {
  const [colour, relief, shapes] = await Promise.all([picture('scene/drum/colour.webp'), picture('scene/drum/relief.webp'), optional('scene/drum/drum.glb')]);
  const n = colour.height, w = colour.width, a = new Uint8Array(w * n * 4), b = new Uint8Array(n * n * 4), rough = new Uint8Array(n * n * 4);
  mixChannels([w, n], [[colour, 0, 0, 0], [colour, 0, 0, 1], [colour, 0, 0, 2], [null]], a, 0);
  mixChannels([n, n], [[relief, 0, 0, 0], [relief, n, 0, 0], [null], [null]], b, 0);
  mixChannels([n, n], [[relief, 2 * n, 0, 0]], rough, 0);
  for (let y = 0; y < n; y++) for (let x = 0; x < w; x++) a[(y * w + x) * 4 + 3] = rough[(y * n + (x % n)) * 4];
  colour.close();
  relief.close();
  return { colour: finish(new THREE.DataTexture(a, w, n), { colour: true }), normal: finish(new THREE.DataTexture(complete(b), n, n)), shape: shapes?.drum ?? null };
}

const loadShapes = async (url) => readShapes(await new GLTFLoader().loadAsync(url));

/** Named meshes from an opened .glb, as plain geometries in metres. */
export function readShapes({ scene }) {
  const shapes = {};
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry, p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv, s = o.matrixWorld.elements[0];
    const position = new Float32Array(p.count * 3), normal = new Float32Array(p.count * 3), uv = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) {
      position.set([p.getX(i) * s, p.getY(i) * s, p.getZ(i) * s], i * 3);
      normal.set([n.getX(i), n.getY(i), n.getZ(i)], i * 3);
      uv.set([u.getX(i), u.getY(i)], i * 2);
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(position, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    out.setIndex(new THREE.BufferAttribute(Uint32Array.from(g.index.array), 1));
    out.computeBoundingBox();
    shapes[o.name] = out;
  });
  return shapes;
}
