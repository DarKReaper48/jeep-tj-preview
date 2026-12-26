// The hilltop itself: ground, rocks, logs, ramp, dry grass and bushes, the drums and cones, and dust.
// The surfaces are photographs and 3-D scans of real ones (see scene/CREDITS.md).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CoverView } from './coverview.js';
import { CreekView, WET } from './creekview.js';
import { ASIDE } from './lean.js';
import { KINDS } from './props.js';
import { BANK, LAND, NX, NZ, START, XS, ZS, edgeDistance, gravelly, noise3, rng } from './terrain.js';
import { Trees } from './trees.js';

const CELL = 17; // rocks and plants are drawn, or skipped, in blocks this many metres across
const REACH = 3.4; // how far from the middle of the trail its map measures, in metres
const EARTH = [0.4, 0.25, 0.135]; // colour of dry dirt, for dust in the air and on things

export const smooth = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const still = (mesh) => {
  mesh.matrixAutoUpdate = false;
  return mesh;
};

/** Tileable noise of four sizes in four channels, for the shaders and for deciding where things grow. */
export function noiseMap(size = 256) {
  const data = new Uint8Array(size * size * 4), r = rng(9);
  for (let c = 0; c < 4; c++) {
    const cells = [8, 16, 32, 96][c];
    const g = Float32Array.from({ length: cells * cells }, () => r());
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = (x / size) * cells, v = (y / size) * cells;
        const i = u | 0, j = v | 0, s = smooth(0, 1, u - i), t = smooth(0, 1, v - j);
        const at = (p, q) => g[((j + q) % cells) * cells + ((i + p) % cells)];
        data[(y * size + x) * 4 + c] = 255 * ((at(0, 0) * (1 - s) + at(1, 0) * s) * (1 - t) + (at(0, 1) * (1 - s) + at(1, 1) * s) * t);
      }
    }
  }
  const tex = new THREE.DataTexture(data, size, size);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  /** The same value the shader reads at these texture coordinates, near enough. */
  const at = (u, v, c) => data[((((v * size) | 0) & (size - 1)) * size + (((u * size) | 0) & (size - 1))) * 4 + c] / 255;
  return { tex, at };
}

/** Where the trail runs: distance from its middle (R), the gravel yard (G) and which way is outward (B, A). */
function trailMap(terrain) {
  const { x0: left, z0: back } = LAND, W = 1024, s = W / (LAND.x1 - left), H = Math.round((LAND.z1 - back) * s);
  const near = new Float32Array(W * H).fill(REACH), out = new Float32Array(W * H * 2);
  const P = terrain.loop.points;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz;
    const x0 = Math.max(0, ((a[0] - REACH - left) * s) | 0), x1 = Math.min(W - 1, ((a[0] + REACH - left) * s) | 0);
    const y0 = Math.max(0, ((a[1] - REACH - back) * s) | 0), y1 = Math.min(H - 1, ((a[1] + REACH - back) * s) | 0);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const px = (x + 0.5) / s + left - a[0], pz = (y + 0.5) / s + back - a[1];
        const t = Math.min(1, Math.max(0, (px * dx + pz * dz) / l2)), ex = px - t * dx, ez = pz - t * dz;
        const d = Math.hypot(ex, ez), k = y * W + x;
        if (d >= near[k]) continue;
        near[k] = d;
        out[k * 2] = ex / (d || 1);
        out[k * 2 + 1] = ez / (d || 1);
      }
    }
  }
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const wx = (x + 0.5) / s + left, wz = (y + 0.5) / s + back, k = y * W + x;
      data.set([(255 * near[k]) / REACH, 255 * gravelly(wx, wz), 127.5 + 127.5 * out[k * 2], 127.5 + 127.5 * out[k * 2 + 1]], k * 4);
    }
  }
  const tex = new THREE.DataTexture(data, W, H);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  /** Metres from the middle of the trail (at most REACH), and how much of a gravel yard this is. */
  const at = (x, z) => {
    const i = Math.floor((x - left) * s), j = Math.floor((z - back) * s);
    if (i < 0 || j < 0 || i >= W || j >= H) return [REACH, 0];
    return [near[j * W + i], data[(j * W + i) * 4 + 1] / 255];
  };
  return { tex, at };
}

/** GLSL: which photographed surfaces lie where, and how they join. Sets `diffuseColor` and `bend`. */
const GROUND = {
  pars: `
    ${WET.pars}
    uniform highp sampler2DArray uGround, uSlope;
    uniform sampler2D uTrail, uNoise;
    const float SIZE[6] = float[6](2.1, 4.0, 2.0, 2.0, 2.7, 2.0); // metres across each photograph
    // Six places, brought to the colours of the hills behind them.
    const vec3 TONE[6] = vec3[6](vec3(0.9, 1.0, 1.12), vec3(1.55, 1.66, 1.95), vec3(1.12, 1.04, 0.9), vec3(1.5, 1.38, 1.2), vec3(1.45, 1.5, 1.6), vec3(0.8, 0.93, 1.12));
    vec2 bend = vec2(0.0);
    /** One surface: colour with height in alpha, and how it slopes. */
    vec4 surface(int i, vec2 p, vec2 dx, vec2 dy, float swap, out vec2 slope) {
      float k = 1.0 / SIZE[i];
      vec4 c = textureGrad(uGround, vec3(p * k, i), dx * k, dy * k);
      slope = textureGrad(uSlope, vec3(p * k, i), dx * k, dy * k).rg - 0.5;
      #ifdef FINE
      if (uTaps > 6.5) {
        // A second copy, turned a quarter and a little larger, takes over in patches so nothing seems to repeat.
        k *= 0.87;
        vec3 q = vec3(vec2(-p.y, p.x) * k + 0.37, i);
        dx = vec2(-dx.y, dx.x) * k;
        dy = vec2(-dy.y, dy.x) * k;
        vec4 c2 = textureGrad(uGround, q, dx, dy);
        vec2 s2 = textureGrad(uSlope, q, dx, dy).rg - 0.5;
        float m = smoothstep(-0.1, 0.1, swap - 0.5 + (c2.a - c.a) * 0.3);
        c = mix(c, c2, m);
        slope = mix(slope, vec2(s2.y, -s2.x), m);
      }
      #endif
      return c;
    }`,
  colour: `
    vec2 p = vWorld.xz, dx = dFdx(p), dy = dFdy(p);
    vec3 up = inverseTransformDirection(normalize(vNormal), viewMatrix);
    vec4 t = texture2D(uTrail, (p - vec2(${LAND.x0.toFixed(1)}, ${LAND.z0.toFixed(1)})) / vec2(${(LAND.x1 - LAND.x0).toFixed(1)}, ${(LAND.z1 - LAND.z0).toFixed(1)}));
    vec4 nA = texture2D(uNoise, p * 0.021), nB = texture2D(uNoise, p * 0.11 + 0.3);
    float d = t.r * ${REACH.toFixed(1)}, yard = smoothstep(0.3, 0.7, t.g + (nB.g - 0.5) * 0.6);
    float trail = 1.0 - smoothstep(1.1, 2.3, d + (nB.r - 0.5) * 1.3);
    float off = d - 0.88, rut = exp(-off * off / 0.05) * trail * (1.0 - 0.85 * yard);
    float grassy = smoothstep(0.36, 0.62, nA.r * 0.45 + nA.g * 0.3 + nB.r * 0.25);
    float wild = (1.0 - trail) * (1.0 - yard);
    float w[6];
    w[0] = trail * (0.62 + 0.7 * rut) + 0.1 * yard;
    w[1] = wild * (1.0 - 0.8 * grassy) * 0.8 + yard * (0.35 + 0.6 * nB.g);
    w[2] = wild * grassy;
    w[3] = trail * (1.0 - rut) * (0.25 + 0.75 * nB.g) + yard * (0.4 + 0.6 * nB.r);
    w[4] = 1.5 * smoothstep(0.9, 0.74, up.y + (nB.g - 0.5) * 0.12);
    // The winch bank is packed earth, however steep.
    vec2 onBank = smoothstep(vec2(15.0, 12.0), vec2(13.0, 10.0), abs(p - vec2(${(BANK.x + 2).toFixed(1)}, ${BANK.z.toFixed(1)})));
    float packed = w[4] * onBank.x * onBank.y;
    w[4] -= 0.88 * packed;
    w[0] += 0.8 * packed;
    w[5] = wild * 1.2 * smoothstep(0.56, 0.72, nA.g * 0.6 + nB.r * 0.4);
    // Stones lie in the bed of the creek, and grass grows along it.
    vec2 creek = wetHere(p);
    float wet = creek.r;
    float bed = smoothstep(0.0, 0.45, creek.g), slab = smoothstep(0.5, 0.9, creek.g + 0.25 * (nB.g - 0.5));
    bed *= 1.0 - slab;
    w[1] += 2.4 * bed;
    w[3] += 1.1 * bed * nB.g;
    w[5] += 3.0 * slab;
    // The strongest few, less the next one down, so a surface always fades out before it is dropped.
    int a = 0, b = 0, c = 0;
    float wa = -1.0, wb = -1.0, wc = -1.0, wd = -1.0;
    for (int i = 0; i < 6; i++) {
      float v = w[i];
      if (v > wa) { wd = wc; wc = wb; c = b; wb = wa; b = a; wa = v; a = i; }
      else if (v > wb) { wd = wc; wc = wb; c = b; wb = v; b = i; }
      else if (v > wc) { wd = wc; wc = v; c = i; }
      else wd = max(wd, v);
    }
    vec2 sa, sb, sc = vec2(0.0);
    vec4 A = surface(a, p, dx, dy, nB.b, sa), B = surface(b, p, dx, dy, nB.b, sb), C = vec4(0.0);
    #ifdef FINE
      vec3 h = vec3(wa, wb, wc) - (uTaps > 6.5 ? wd : wc);
      if (uTaps > 6.5) C = surface(c, p, dx, dy, nB.b, sc);
    #else
      vec3 h = vec3(wa, wb, wc) - wc;
    #endif
    vec3 k = h + 0.45 * vec3(A.a, B.a, C.a);
    k = max(k - max(k.x, max(k.y, k.z)) + 0.16, 0.0) * clamp(h * 9.0, 0.0, 1.0);
    k /= k.x + k.y + k.z + 1e-5;
    vec3 earth = A.rgb * TONE[a] * k.x + B.rgb * TONE[b] * k.y + C.rgb * TONE[c] * k.z;
    bend = (sa * k.x + sb * k.y + sc * k.z) / 0.35 * mix(1.0, 0.45, rut);
    // Wheel tracks: pressed in, smooth and a little darker.
    bend += (t.ba * 2.0 - 1.0) * rut * off * 1.2;
    earth *= 1.0 - 0.14 * rut;
    earth *= (0.8 + 0.42 * nA.b * nA.a + 0.16 * nB.a) * mix(vec3(1.03, 1.0, 0.95), vec3(0.97, 1.0, 1.05), nA.g);
    earth = mix(earth, dot(earth, vec3(0.3, 0.6, 0.1)) * vec3(1.28, 1.08, 0.87), 0.7 * slab);
    // Water fills the gaps between the grains, which makes them darker and richer in colour.
    earth = min(earth, 0.8);
    earth = mix(earth, 0.3 * earth * earth / max(0.12, max(earth.r, earth.g)) + 0.24 * earth, smoothstep(0.0, 0.65, wet));
    diffuseColor.rgb = min(earth, 0.85);`,
  after: WET.after,
  normal: 'normal = normalize((viewMatrix * vec4(normalize(up - vec3(bend.x, 0.0, bend.y)), 0.0)).xyz);',
};

const FLEX = 0.45; // how far bushes follow the wind, compared with grass
const LEAN = 1.7; // the most a bush leans, in radians
/**
 * GLSL: plants lean with the wind, and lie down under the Jeep. `bend` holds the height above the root. Bushes also have
 * their own `lean`, toward +X and +Z, and how flat they lie (see thicket.js).
 */
const SWAY = `
  float tall = bend.w * 3.0;
  float gust = sin(uTime * 0.7 + transformed.x * 0.11 + transformed.z * 0.07) * 0.5 + 0.6;
  transformed.x += tall * tall * 0.05 * gust * sin(uTime * 2.1 + transformed.x * 0.9 + transformed.z * 0.5);
  transformed.z += tall * tall * 0.03 * gust * sin(uTime * 2.9 + transformed.x * 0.4 + transformed.z * 1.1);
  vec3 q = (uJeep * vec4(transformed, 1.0)).xyz;
  transformed.y -= 0.72 * tall * smoothstep(1.2, 0.85, abs(q.z)) * smoothstep(-1.35, -0.95, q.x) * smoothstep(3.9, 3.5, q.x) * step(-0.8, q.y) * step(q.y, 2.5);
  float far_ = length(lean.xy) * ${LEAN.toFixed(1)};
  if (far_ + lean.z > 0.001) {
    float high = tall / ${FLEX.toFixed(2)} * (1.0 - 0.72 * lean.z);
    transformed.xz += lean.xy * ${LEAN.toFixed(1)} / max(far_, 0.001) * sin(far_) * high;
    transformed.y -= high * (1.0 - cos(far_)) + 0.72 * lean.z * tall / ${FLEX.toFixed(2)};
  }
  transformed = aside(transformed);`;

export class Scenery {
  /** `rocks`, `plants`, `trees` and `drum` hold null for shapes that could not be loaded. */
  constructor(terrain, props, woods, outdoors, { ground, soft, rocks, plants, drum, trees }, { lite = false } = {}) {
    this.terrain = terrain;
    this.props = props;
    this.woods = woods;
    this.outdoors = outdoors;
    this.lite = lite;
    this.object = new THREE.Group();
    this.noise = noiseMap();
    this.trail = trailMap(terrain);
    this.pictures = [ground.colour, ground.slope, soft.colour, soft.slope, drum.colour, drum.normal, trees.colour, this.noise.tex, this.trail.tex];
    this.detail = 1; // share of the grass drawn; the app lowers it on slow machines
    this._ground(ground);
    this.covers = new CoverView(terrain, outdoors, soft, this.noise, { lite });
    this.object.add(this.covers.object);
    this.water = new CreekView(terrain, outdoors, this.noise, { lite });
    this.object.add(this.water.object);
    this._stone(rocks, ground);
    this._ramp(terrain.objects.find((o) => o.kind === 'ramp').ramp);
    this.trees = trees.shapes && new Trees(woods.list, outdoors, trees, { lite });
    if (this.trees) this.object.add(this.trees.object);
    if (plants.shapes) this._plants(plants);
    this._loose(drum);
    outdoors.uniforms.uSplat.value = this.noise.tex;
    this.dust = new Dust(outdoors, this.noise, { lite });
    this.sprays = {
      dust: this.dust,
      powder: new Dust(outdoors, this.noise, { lite, colour: [0.62, 0.62, 0.6] }),
      mud: new Dust(outdoors, this.noise, { lite, colour: [0.045, 0.031, 0.021], land: terrain }),
      snow: new Dust(outdoors, this.noise, { lite, colour: [0.66, 0.64, 0.58], land: terrain }),
      water: new Dust(outdoors, this.noise, { lite, colour: [0.42, 0.45, 0.46], land: terrain, most: lite ? 260 : 620 }),
      spray: new Dust(outdoors, this.noise, { lite, colour: [0.5, 0.52, 0.52], land: terrain, soft: true }),
      needles: new Dust(outdoors, this.noise, { lite, colour: [0.05, 0.075, 0.018], land: terrain }),
    };
    for (const s of Object.values(this.sprays)) this.object.add(s.object);
  }

  _place(mesh, { shadow = true, ...cast } = {}) {
    still(mesh);
    mesh.receiveShadow = true;
    mesh.castShadow = shadow;
    this.object.add(mesh);
    this.outdoors.cast(mesh.geometry, cast);
    return mesh;
  }

  _ground(ground) {
    const g = this.terrain.grid, position = new Float32Array(NX * NZ * 3), normal = new Int16Array(NX * NZ * 4);
    for (let j = 0; j < NZ; j++) {
      for (let i = 0; i < NX; i++) {
        const k = j * NX + i, i0 = Math.max(0, i - 1), i1 = Math.min(NX - 1, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(NZ - 1, j + 1);
        position.set([XS[i], g[k], ZS[j]], k * 3);
        const dx = (g[j * NX + i1] - g[j * NX + i0]) / (XS[i1] - XS[i0]), dz = (g[j1 * NX + i] - g[j0 * NX + i]) / (ZS[j1] - ZS[j0]);
        const l = 32767 / Math.hypot(dx, 1, dz);
        normal.set([-dx * l, l, -dz * l, 0], k * 4);
      }
    }
    const at = new THREE.BufferAttribute(position, 3), facing = new THREE.BufferAttribute(normal, 4, true);
    const material = new THREE.MeshLambertMaterial();
    this.outdoors.light(material, {
      ...GROUND,
      uniforms: { uGround: { value: ground.colour }, uSlope: { value: ground.slope }, uTrail: { value: this.trail.tex }, uNoise: { value: this.noise.tex } },
      key: 'ground',
    });
    if (!this.lite) material.defines.FINE = '';
    // In blocks, so what is behind the camera costs nothing.
    const n = 4, m = 7;
    for (let b = 0; b < n * m; b++) {
      const i0 = Math.round(((b % n) * (NX - 1)) / n), i1 = Math.round((((b % n) + 1) * (NX - 1)) / n);
      const j0 = Math.round((((b / n) | 0) * (NZ - 1)) / m), j1 = Math.round(((((b / n) | 0) + 1) * (NZ - 1)) / m);
      const index = [], box = new THREE.Box3(), v = new THREE.Vector3();
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const k = j * NX + i;
          box.expandByPoint(v.fromArray(position, k * 3));
          if (i < i1 && j < j1) index.push(k, k + NX, k + 1, k + 1, k + NX, k + NX + 1);
        }
      }
      const geo = new THREE.BufferGeometry().setAttribute('position', at).setAttribute('normal', facing);
      geo.setIndex(new THREE.BufferAttribute(Uint32Array.from(index), 1));
      geo.boundingBox = box;
      geo.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      const mesh = this._place(new THREE.Mesh(geo, material), { shadow: false });
      mesh.renderOrder = 0.5; // after everything that hides some of it: the ground costs the most to draw
    }
  }

  /** Boulders, rock steps, logs and loose stones, all from the same scanned set. */
  _stone(rocks, ground) {
    const T = this.terrain, r = rng(23), cells = new Map(), shapes = rocks.shapes;
    const add = (g, tint) => {
      const p = g.attributes.position, place = new Uint8Array(p.count * 4), uv = new Uint16Array(p.count * 2), normal = new Int8Array(p.count * 4);
      let x = 0, z = 0;
      for (let i = 0; i < p.count; i++) {
        x += p.getX(i) / p.count;
        z += p.getZ(i) / p.count;
        const low = p.getY(i) - T.ground(p.getX(i), p.getZ(i));
        place.set([Math.min(255, tint * 85), Math.min(255, Math.max(0, low * 255))], i * 4);
        uv.set([g.attributes.uv.getX(i) * 65535, g.attributes.uv.getY(i) * 65535], i * 2);
        normal.set([g.attributes.normal.getX(i) * 127, g.attributes.normal.getY(i) * 127, g.attributes.normal.getZ(i) * 127], i * 4);
      }
      const out = new THREE.BufferGeometry().setAttribute('position', p);
      out.setAttribute('normal', new THREE.BufferAttribute(normal, 4, true));
      out.setAttribute('uv', new THREE.BufferAttribute(uv, 2, true));
      out.setAttribute('place', new THREE.BufferAttribute(place, 4, true));
      out.setIndex(g.index ?? Array.from({ length: p.count }, (_, i) => i));
      const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(out);
    };
    for (const o of T.objects) {
      if (o.kind === 'rock') add(o.geometry, 1.25 + 0.4 * o.tint);
      else if (o.kind === 'log') add(o.geometry, 2.3);
    }
    if (shapes) {
      // Small stones that have rolled to the sides of the trail and lie about the yard. Too small to feel.
      const kinds = ['pebbleA', 'rockA', 'pebbleB', 'rockB', 'pebbleC', 'rockC', 'pebbleA', 'rockD', 'pebbleB'], P = T.loop.points;
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
      for (let n = 0, made = 0; n < 16000 && made < (this.lite ? 640 : 1550); n++) {
        const a = P[(r() * P.length) | 0], loose = r() < 0.3, spread = loose ? 9 : 2.3;
        const x = a[0] + (r() - 0.5) * 2 * spread, z = a[1] + (r() - 0.5) * 2 * spread, [d, yard] = this.trail.at(x, z);
        const track = Math.abs(d - 0.88) < 0.42 || yard > 0.4, size = (0.35 + 0.95 * r() * r()) * (track ? 0.4 : 1);
        if ((track && r() < 0.6) || T.coverAt(x, z) || T.heightAt(x, z) > T.ground(x, z) + 0.015) continue;
        if (T.onSlab(x, z)) { made++; continue; }
        const name = kinds[made % kinds.length], g = shapes[name].clone();
        g.scale(size, size * (0.8 + 0.4 * r()), size);
        g.applyMatrix4(m.makeRotationFromQuaternion(q.setFromEuler(e.set((r() - 0.5) * 0.5, r() * 6.28, (r() - 0.5) * 0.5))));
        g.translate(x, T.ground(x, z) - 0.02 * size, z);
        add(g, 1.2 + 0.6 * r());
        made++;
      }
    }
    const uniforms = { uNoise: { value: this.noise.tex }, uGround: { value: ground.colour } };
    const material = new THREE.MeshLambertMaterial(shapes ? { map: rocks.colour, normalMap: rocks.normal, normalScale: new THREE.Vector2(1.15, 1.15) } : {});
    this.outdoors.light(material, {
      vertexPars: 'attribute vec4 place; varying vec2 vPlace;',
      vertex: 'vPlace = place.xy * vec2(3.0, 1.0);',
      pars: `varying vec2 vPlace; uniform sampler2D uNoise; uniform highp sampler2DArray uGround; ${WET.pars}`,
      after: WET.after,
      colour: `
        vec3 facing = inverseTransformDirection(normalize(vNormal), viewMatrix);
        ${shapes ? 'vec3 c = texture2D(map, vMapUv).rgb;' : `
        vec3 way = abs(facing);
        vec3 c = texture(uGround, vec3((way.y > max(way.x, way.z) ? vWorld.xz : way.x > way.z ? vWorld.zy : vWorld.xy) * 0.4, 4.0)).rgb;`}
        c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, 0.74) * vPlace.x * vec3(1.05, 1.0, 0.93);
        // Dirt splashed up from the ground and dust that has settled on top.
        float n = texture2D(uNoise, vWorld.xz * 0.5 + vWorld.y * 0.31).b;
        float splash = 0.85 * smoothstep(0.34, 0.03, vPlace.y - 0.14 * n), dust = 0.35 * smoothstep(0.55, 0.95, facing.y) * smoothstep(0.35, 0.7, n);
        c = mix(c, vec3(${EARTH.join(', ')}) * (0.42 + 0.35 * n), splash);
        c = mix(c, vec3(${EARTH.join(', ')}) * (0.7 + 0.5 * n), dust);
        float wet = wetHere(vWorld.xz).r;
        diffuseColor.rgb = min(c, 0.8) * (1.0 - 0.5 * smoothstep(0.0, 0.65, wet));`,
      open: 'mix(0.42, 1.0, smoothstep(0.0, 0.4, vPlace.y))',
      uniforms,
      key: `stone ${Boolean(shapes)}`,
    });
    for (const list of cells.values()) this._place(new THREE.Mesh(mergeGeometries(list), material));
  }

  /** Plank deck on a steel frame, matching the solid wedge the tires feel. */
  _ramp({ x, z, length, width, angle, rise, y }) {
    const r = rng(3), run = length / Math.cos(angle), planks = [], frame = [], n = 24;
    const shade = (g, v) => {
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(v), 3));
      return g;
    };
    for (let i = 0; i < n; i++) {
      const s = (i + 0.5) / n, b = shade(new THREE.BoxGeometry(run / n - 0.014 - 0.006 * r(), 0.045, width + (r() - 0.5) * 0.03), 0.74 + 0.4 * r());
      b.rotateZ(-angle);
      b.translate(-length * s, rise * s - 0.026 + (r() - 0.5) * 0.006, 0);
      planks.push(b);
    }
    for (const side of [-1, 1]) {
      const at = side * (width / 2 - 0.04), bar = (w, h, d, turn, px, py) => frame.push(new THREE.BoxGeometry(w, h, d).rotateZ(turn).translate(px, py, at));
      bar(run, 0.12, 0.05, -angle, -length / 2, rise / 2 - 0.11);
      bar(length, 0.06, 0.05, 0, -length / 2, 0.03);
      for (const s of [0.35, 0.55, 0.75, 0.985]) bar(0.06, rise * s - 0.14, 0.05, 0, -length * s, (rise * s - 0.14) / 2);
      for (const [a, b] of [[0.35, 0.55], [0.55, 0.75], [0.75, 0.985]]) {
        const x0 = -length * a, x1 = -length * b, y1 = rise * b - 0.16;
        bar(Math.hypot(x1 - x0, y1), 0.04, 0.035, Math.atan2(y1, x1 - x0) + Math.PI, (x0 + x1) / 2, y1 / 2 + 0.02);
      }
    }
    const uniforms = { uNoise: { value: this.noise.tex } }, pars = 'uniform sampler2D uNoise;';
    const deck = this.outdoors.light(new THREE.MeshLambertMaterial({ vertexColors: true }), {
      pars, uniforms, key: 'deck',
      colour: `
        vec4 grain = texture2D(uNoise, vec2(vWorld.x * 1.7, vWorld.z * 0.13)), wear = texture2D(uNoise, vWorld.xz * 0.23);
        vec3 wood = mix(vec3(0.2, 0.145, 0.095), vec3(0.42, 0.34, 0.25), grain.a * 0.65 + grain.b * 0.35) * (0.72 + 0.5 * wear.b);
        // Scuffed pale down the middle where tires climb, with dirt left behind.
        float tread = smoothstep(0.42, 0.1, abs(vWorld.z - ${z.toFixed(2)}));
        diffuseColor.rgb = mix(wood, vec3(${EARTH.join(', ')}) * 0.95, tread * (0.25 + 0.4 * wear.g));`,
    });
    const steel = this.outdoors.light(new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.1 }), {
      pars, uniforms, key: 'steel',
      colour: `
        vec4 chip = texture2D(uNoise, vec2(vWorld.x + vWorld.z, vWorld.y) * 0.9), wide = texture2D(uNoise, vWorld.xy * 0.21);
        float rust = smoothstep(0.62, 0.7, chip.a * 0.55 + wide.b * 0.45);
        diffuseColor.rgb = mix(vec3(0.62, 0.105, 0.035) * (0.75 + 0.35 * wide.g), vec3(0.16, 0.07, 0.035), rust);`,
      rough: '0.8 + 0.7 * rust',
    });
    for (const [parts, material] of [[planks, deck], [frame, steel]]) {
      this._place(new THREE.Mesh(mergeGeometries(parts).translate(x, y, z), material));
    }
  }

  /** How well grass grows here, 0 to 1. The ground shader paints dry grass in the same places. */
  _grassy(x, z) {
    const { at } = this.noise;
    return smooth(0.36, 0.62, at(x * 0.021, z * 0.021, 0) * 0.45 + at(x * 0.021, z * 0.021, 1) * 0.3 + at(x * 0.11 + 0.3, z * 0.11 + 0.3, 0) * 0.25);
  }

  _plants({ colour, shapes }) {
    const T = this.terrain, { woods, lite } = this, r = rng(5), cells = new Map(), standing = [];
    this.bushes = []; // the ones a camera has to stay clear of
    this.tufts = []; // place, top and half the width of the grass, one after another, for the same reason
    for (const p of woods.list) if (!shapes[p.shape]) this.bushes.push({ x: p.x, y: p.y + p.high * 0.5, z: p.z, r: p.wide * 0.7, h: p.high * 0.5, plant: p });
    const wood = [...woods.list]; // the trees and brush of woods.js. The rest is added here
    const put = (name, x, z, size, { tint, flex, grass = false, sink = 0.03, turn = r() * 6.283, plant = null }) => {
      const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
      if (T.creek.levelAt(x, z) > -Infinity || T.onSlab(x, z)) return;
      if (!cells.has(key)) cells.set(key, { bushes: [], grass: [] });
      cells.get(key)[grass ? 'grass' : 'bushes'].push({ shape: shapes[name], x, y: T.ground(x, z) - sink * size, z, size, turn, tint, flex, plant });
    };
    const onRock = (x, z, gap) => [[0, 0], [gap, 0], [-gap, 0], [0, gap], [0, -gap]].some(([a, b]) => T.heightAt(x + a, z + b) > T.ground(x + a, z + b) + 0.02);
    const toLoop = (x, z) => Math.sqrt(T.loop.points.reduce((m, p) => Math.min(m, (p[0] - x) ** 2 + (p[1] - z) ** 2), 1e9));

    const middle = (LAND.z0 + LAND.z1) / 2;
    // Bushes, mostly around the rim and on the north side so the usual camera angles stay open.
    const kinds = [
      { names: ['bushA', 'bushB'], count: 42, gap: 2.4, scale: [0.6, 0.45], want: (x, z, d) => (d > -3 && d < 17 ? 1 : z < -5 ? 0.25 : 0.03) },
      { names: ['bushC', 'shrubA', 'shrubB'], count: lite ? 74 : 112, gap: 1.1, scale: [0.7, 0.6], want: (x, z, d) => (d > -5 && d < 20 ? 0.9 : 0.35) },
      { names: ['shrubC', 'heathA', 'heathB', 'heathC', 'heathA', 'heathB'], count: lite ? 200 : 420, gap: 0.45, scale: [0.7, 0.8], want: (x, z, d) => (d < 16 ? 0.8 : 0.3) },
    ];
    for (const { names, count, gap, scale, want } of kinds) {
      for (let n = 0, made = 0; n < count * 60 && made < count; n++) {
        const x = (r() * 2 - 1) * 54, z = middle + (r() * 2 - 1) * 72, d = edgeDistance(x, z);
        if (d > 20 || r() > want(x, z, d) || T.coverAt(x, z) || T.bare(x, z)) continue;
        const name = names[(r() * names.length) | 0], size = scale[0] + scale[1] * r(), b = shapes[name].boundingBox;
        const wide = (Math.max(b.max.x - b.min.x, b.max.z - b.min.z) / 2) * size;
        if (this.trail.at(x, z)[1] > 0.02 || toLoop(x, z) < wide + (gap > 1 ? 2.9 : 1.9) || onRock(x, z, 0.3)) continue;
        // Leave the view past the starting boulder open.
        if (gap > 1 && (Math.hypot(x - START.x, z - START.z) < 12 || Math.hypot(x - 21.8, z + 11.4) < 7)) continue;
        if (standing.some((s) => Math.hypot(s.x - x, s.z - z) < (s.wide + wide) * 0.62)) continue;
        standing.push({ x, z, wide });
        const v = 1.15 + 0.45 * r(), high = b.max.y * size, tint = [v * (0.95 + 0.2 * r()), v, v * (0.8 + 0.2 * r())], turn = r() * 6.283;
        if (T.wetAt(x, z) < 0.2 && !wood.some((p) => Math.hypot(p.x - x, p.z - z) < 0.6 * wide + 0.3)) {
          put(name, x, z, size, { tint, flex: FLEX, sink: 0.05, turn, plant: woods.add({ x, z, high, thick: 0, wide: 0.85 * wide }) });
          if (high > 0.4) this.bushes.push({ x, y: T.ground(x, z) + high * 0.45, z, r: wide * 0.85, h: high * 0.5 });
        }
        made++;
      }
    }
    for (const p of wood) {
      if (!shapes[p.shape]) continue;
      const v = 1.35 + 0.4 * p.tone;
      put(p.shape, p.x, p.z, p.high / shapes[p.shape].boundingBox.max.y, { tint: [v * (0.92 + 0.16 * p.warm), v, v * 0.84], flex: FLEX, sink: 0.05, turn: p.turn, plant: p });
      if (p.high > 0.4) this.bushes.push({ x: p.x, y: p.y + p.high * 0.45, z: p.z, r: p.wide, h: p.high * 0.5 });
    }
    // Dry grass: thick in its own patches and along the edges of the trail, thin elsewhere.
    const tufts = ['tussockA', 'tussockB', 'tussockC', 'tussockA', 'tussockB', 'tuft'];
    for (let n = 0, made = 0; n < 330000 && made < (lite ? 10000 : 24000); n++) {
      const wide = r() < 0.4, x = (r() * 2 - 1) * (wide ? 56 : 38), z = middle + (r() * 2 - 1) * (wide ? 74 : 54), d = edgeDistance(x, z);
      if (d > 21 || T.coverAt(x, z) || (T.bare(x, z) && r() < 0.8)) continue;
      const [gap, yard] = this.trail.at(x, z), verge = smooth(REACH, 2, gap);
      const crown = gap < 0.38 && yard < 0.05;
      if (crown ? r() > 0.16 : gap < 1.6 + 0.6 * r() || yard > 0.35 * r()) continue;
      if (r() > 0.1 + 0.9 * Math.max(this._grassy(x, z), 0.55 * verge) || onRock(x, z, 0.12)) continue;
      const size = crown ? 0.2 + 0.16 * r() : (0.28 + 0.85 * r() ** 2) * (1 - 0.3 * verge), v = 0.6 + 0.4 * r();
      const name = tufts[(r() * tufts.length) | 0], b = shapes[name].boundingBox;
      put(name, x, z, size, { tint: [v * 1.08, v, v * (0.68 + 0.22 * r())], flex: 1, grass: true });
      this.tufts.push(x, z, T.ground(x, z) + b.max.y * size, b.max.x * size);
      made++;
    }

    // Greener grass along the creek, but not in the ford.
    const g = rng(31), { points } = T.creek;
    for (let n = 0; n < (lite ? 500 : 1100); n++) {
      const p = points[(g() * points.length) | 0], out = (g() < 0.5 ? -1 : 1) * (p.half + 0.12 + 0.9 * g() ** 2), x = p.x - p.tz * out, z = p.z + p.tx * out, v = 0.75 + 0.45 * g(), size = 0.3 + 0.55 * g() ** 1.5;
      if (this.trail.at(x, z)[0] < 1.9 || T.coverAt(x, z) || onRock(x, z, 0.12)) continue;
      const name = tufts[(g() * tufts.length) | 0], b = shapes[name].boundingBox;
      put(name, x, z, size, { tint: [v * 0.72, v * 1.12, v * 0.5], flex: 1, grass: true, turn: 6.283 * g() });
      this.tufts.push(x, z, T.ground(x, z) + b.max.y * size, b.max.x * size);
    }

    const material = new THREE.MeshLambertMaterial({ map: colour, alphaTest: 0.35, side: THREE.DoubleSide, alphaToCoverage: true });
    this.outdoors.light(material, {
      vertexPars: `attribute vec4 bend, tint, lean; varying vec4 vTint; uniform float uTime; uniform mat4 uJeep; ${ASIDE}`,
      vertex: `vTint = tint; ${SWAY}`,
      pars: 'varying vec4 vTint;',
      // Small versions of a picture lose thin blades, so firm up the cut-out as it shrinks.
      colour: `
        vec4 leaf = texture2D(map, vMapUv);
        vec2 px = vMapUv * vec2(textureSize(map, 0));
        float shrunk = max(0.0, 0.5 * log2(max(dot(dFdx(px), dFdx(px)), dot(dFdy(px), dFdy(px)))));
        diffuseColor = vec4(leaf.rgb * vTint.rgb * 2.0, leaf.a * (1.0 + 0.3 * shrunk));`,
      normal: 'normal = normalize(vNormal);', // both sides of a leaf are lit alike
      open: 'mix(0.5, 1.15, vTint.a)',
      // Sun shining through the leaves, strongest when looking toward it.
      after: `
        float through = pow(clamp(dot(-geometryViewDir, sunFrom), 0.0, 1.0), 5.0), facingSun = max(0.0, dot(normal, sunFrom));
        reflectedLight.directDiffuse += sunHere * diffuseColor.rgb * RECIPROCAL_PI * vTint.a * (max(0.0, 0.55 - 0.45 * facingSun) + vec3(1.0, 0.92, 0.62) * through);`,
      key: 'plants',
    });
    const cut = (packing) => {
      const m = new THREE.MeshDepthMaterial({ depthPacking: packing, map: colour, alphaTest: 0.35, side: THREE.DoubleSide });
      m.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, this.outdoors.uniforms);
        s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nattribute vec4 bend, lean; uniform float uTime; uniform mat4 uJeep; ${ASIDE}`).replace('#include <project_vertex>', `${SWAY}\n#include <project_vertex>`);
      };
      return m;
    };
    const near = cut(THREE.RGBADepthPacking), far = cut(THREE.BasicDepthPacking);
    far.colorWrite = false;
    for (const { bushes, grass } of cells.values()) {
      const { geometry, solid } = growTogether(bushes, grass);
      const all = geometry.index.count, centre = geometry.boundingSphere.center;
      // Bushes come first in the list and grass in no order, so drawing less of it thins the grass evenly.
      const thin = (share) => geometry.setDrawRange(0, solid + Math.floor(((all - solid) * share) / 6) * 6);
      const mesh = still(new THREE.Mesh(geometry, material));
      mesh.receiveShadow = mesh.castShadow = true;
      mesh.customDepthMaterial = near;
      mesh.onBeforeRender = (_, __, camera) => thin(this.detail * (1 - 0.7 * smooth(14, 62, centre.distanceTo(camera.position))));
      mesh.onBeforeShadow = () => thin(lite ? 0 : 1);
      this.object.add(mesh);
      const shadow = this.outdoors.cast(geometry, { solid: false, material: far });
      shadow.onBeforeRender = () => thin(lite ? 0.6 : 1);
    }
  }

  /** Plants round a place as rounded lumps, for the camera: middle, half their width and height. */
  plantsNear(x, z, reach) {
    return (this.bushes ?? []).filter((b) => Math.hypot(b.x - x, b.z - z) < reach && !b.plant?.motion?.broken);
  }

  /** The top of the grass within `r` of a spot, or -Infinity. */
  grassAt(x, z, r) {
    const L = this.tufts ?? [];
    let top = -Infinity;
    for (let i = 0; i < L.length; i += 4) if (L[i + 2] > top && Math.hypot(L[i] - x, L[i + 1] - z) < L[i + 3] + r) top = L[i + 2];
    return top;
  }

  _loose(drum) {
    this.looseMeshes = [];
    const { outdoors, props } = this;
    const kinds = {
      drum: () => {
        const g = drum.shape ? drum.shape.clone().translate(0, -KINDS.drum.centre, 0) : new THREE.CylinderGeometry(KINDS.drum.radius, KINDS.drum.radius, KINDS.drum.height, 40);
        const list = props.list.filter((p) => p.kind === 'drum');
        g.setAttribute('paint', new THREE.InstancedBufferAttribute(Float32Array.from(list, (_, i) => [0, 2, 0, 2, 0, 1][i % 6]), 1));
        return [g, outdoors.light(new THREE.MeshStandardMaterial({ map: drum.colour, normalMap: drum.normal, roughness: 1, metalness: 0 }), {
          vertexPars: 'attribute float paint; varying float vPaint;',
          vertex: 'vPaint = paint;',
          pars: 'varying float vPaint;',
          colour: 'vec4 skin = texture2D(map, vec2((vMapUv.x + vPaint) / 3.0, vMapUv.y)); diffuseColor.rgb = skin.rgb;',
          rough: 'skin.a',
          key: 'drum',
        })];
      },
      cone: () => [coneGeometry(), outdoors.light(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62 }), { key: 'cone' })],
    };
    for (const kind in kinds) {
      const list = props.list.filter((p) => p.kind === kind), mesh = new THREE.InstancedMesh(...kinds[kind](), list.length);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.looseMeshes.push({ mesh, list });
      this.object.add(mesh);
    }
    this.moveLoose(true);
  }

  moveLoose(force) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), v = new THREE.Vector3();
    for (const { mesh, list } of this.looseMeshes) {
      if (!force && !list.some((p) => !p.asleep)) continue;
      list.forEach((p, i) => mesh.setMatrixAt(i, m.compose(v.fromArray(p.p), q.fromArray(p.q), one)));
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /** Lean every plant that has moved, and now and then its shadow too. */
  movePlants() {
    const { moved } = this.woods, waited = performance.now() - (this.redrawn ?? 0);
    if (moved.size) this.shaded = false;
    for (const p of moved) {
      if (!p.drawn) continue;
      if (p.drawn.kind !== undefined) this.trees.move(p);
      else {
        const { lean, from, count } = p.drawn, s = p.motion, k = 32767 / LEAN, to = (v) => Math.max(-32767, Math.min(32767, v));
        const now = s ? [to(s.lean[0] * k), to(s.lean[1] * k), 32767 * Math.min(1, Math.max(0, s.flat)), 0] : [0, 0, 0, 0];
        for (let i = from; i < from + count; i++) lean.array.set(now, i * 4);
        lean.addUpdateRange(from * 4, count * 4);
        lean.needsUpdate = true;
      }
    }
    // The far shadows show the whole hilltop, so they wait: a third of a second, on a phone until all is still.
    if (!this.shaded && (this.lite ? !moved.size || waited > 3000 : waited > 330)) {
      this.outdoors.follow(true);
      this.shaded = true;
      this.redrawn = performance.now();
    }
    moved.clear();
  }

  /** Trees between the camera and the Jeep let it show through. */
  see(eye, focus) {
    if (this.trees) this.trees.uClear.value = Math.max(0, eye.distanceTo(focus) - 2.6);
  }

  kick(...args) {
    this.dust.kick(...args);
  }

  /** Throw up some `powder`, or lumps of `mud` or `snow`. */
  splash(what, ...args) {
    this.sprays[what].kick(...args);
  }

  /** Let go of the pictures only this place uses. The rocks and plants are shared with other trails. */
  dispose() {
    for (const t of this.pictures) t.dispose();
    this.covers.dispose();
    this.water.dispose();
  }

  /** `height` is the picture's height in pixels, `fov` the camera's angle in degrees. */
  update(dt, height, fov) {
    this.outdoors.uniforms.uTime.value += dt;
    for (const s of Object.values(this.sprays)) s.update(dt, height, fov);
    this.covers.update();
    this.water.update();
    this.moveLoose(false);
    this.movePlants();
  }
}

/** Puffs of dirt thrown up by the tires. Given a `land` to fall on, they are lumps instead, or fall as they are if `soft`. */
export class Dust {
  constructor(outdoors, noise, { lite = false, colour = EARTH, land = null, soft = false, most = lite ? 120 : 220 } = {}) {
    this.outdoors = outdoors;
    this.land = land;
    this.colour = colour;
    const N = (this.max = most), g = new THREE.BufferGeometry();
    Object.assign(this, { i: 0, p: new Float32Array(N * 3), v: new Float32Array(N * 3), life: new Float32Array(N * 3) });
    g.setAttribute('position', new THREE.BufferAttribute(this.p, 3));
    g.setAttribute('puff', new THREE.BufferAttribute(this.life, 3)); // life left, size, turn
    this.tint = { value: new THREE.Color() };
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      defines: land && !soft ? { LUMP: '' } : {},
      uniforms: { uTint: this.tint, uScale: (this.scale = { value: 600 }), uNoise: { value: noise.tex } },
      vertexShader: `attribute vec3 puff; varying vec3 vPuff; uniform float uScale;
        void main() { vPuff = puff; vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p;
          float wide = puff.y * (2.1 - 1.5 * puff.x);
          #ifdef LUMP
            wide = puff.y;
          #endif
          gl_PointSize = puff.x > 0.0 ? min(wide * uScale / -p.z, 400.0) : 0.0; }`,
      fragmentShader: `varying vec3 vPuff; uniform vec3 uTint; uniform sampler2D uNoise;
        void main() {
          vec2 q = gl_PointCoord - 0.5; float r = length(q) * 2.0;
          if (r > 1.0 || vPuff.x <= 0.0) discard;
          float c = cos(vPuff.z), s = sin(vPuff.z);
          vec4 n = texture2D(uNoise, mat2(c, s, -s, c) * q * 0.2 + vPuff.z);
          float body = smoothstep(1.0, 0.25, r + (n.r - 0.5) * 0.9 + (n.b - 0.5) * 0.4);
          #ifdef LUMP
            // Round, lit from above, with a ragged edge.
            gl_FragColor = vec4(uTint * (1.05 - 0.75 * q.y), smoothstep(0.95, 0.8, r + (n.r - 0.5) * 0.9));
          #else
            gl_FragColor = vec4(uTint, 0.34 * body * vPuff.x * smoothstep(1.0, 0.85, vPuff.x));
          #endif
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const points = still(new THREE.Points(g, material));
    points.frustumCulled = false;
    points.renderOrder = 6;
    this.object = points;
  }

  kick(x, y, z, vx, vy, vz, size) {
    const { i } = this;
    this.i = (i + 1) % this.max;
    this.p.set([x, y, z], i * 3);
    this.v.set([vx, vy, vz], i * 3);
    this.life.set([1, size, Math.random() * 6.28], i * 3);
  }

  update(dt, height, fov) {
    const { p, v, life, object, colour, land } = this, { daylight } = this.outdoors, slow = Math.exp(-dt * (land ? 0.2 : 1.7));
    this.scale.value = height / (2 * Math.tan((fov * Math.PI) / 360));
    // Sun and sky on a cloud of dirt.
    const lit = (daylight.strength * 0.62) / Math.PI, c = daylight.colour, h = daylight.level / Math.PI;
    this.tint.value.setRGB(colour[0] * 1.25 * (lit * c.r + h), colour[1] * 1.3 * (lit * c.g + h), colour[2] * 1.45 * (lit * c.b + h));
    let any = false;
    for (let i = 0; i < this.max * 3; i += 3) {
      if (life[i] <= 0) continue;
      any = true;
      life[i] = Math.max(0, life[i] - dt * 0.75);
      for (let k = 0; k < 3; k++) {
        v[i + k] *= slow;
        p[i + k] += v[i + k] * dt;
      }
      if (!land) continue;
      v[i + 1] -= 9.81 * dt;
      if (v[i + 1] < 0 && p[i + 1] < land.top(p[i], p[i + 2])) life[i] = 0;
    }
    if (any) object.geometry.attributes.position.needsUpdate = object.geometry.attributes.puff.needsUpdate = true;
    object.visible = any;
  }
}

/** Merge plants into one mesh, already standing in place. `solid` is how much of its index is bushes. */
function growTogether(bushes, grass) {
  const all = [...bushes, ...grass], verts = all.reduce((s, p) => s + p.shape.attributes.position.count, 0), count = all.reduce((s, p) => s + p.shape.index.count, 0);
  const position = new Float32Array(verts * 3), bend = new Int8Array(verts * 4), uv = new Uint16Array(verts * 2), tint = new Uint8Array(verts * 4);
  const index = verts < 65536 ? new Uint16Array(count) : new Uint32Array(count), box = new THREE.Box3(), v = new THREE.Vector3();
  const lean = new THREE.BufferAttribute(new Int16Array(verts * 4), 4, true);
  let o = 0, n = 0;
  for (const { shape, x, y, z, size, turn, tint: t, flex, plant } of all) {
    if (plant) plant.drawn = { lean, from: o, count: shape.attributes.position.count };
    const middle = shape.boundingBox.getCenter(new THREE.Vector3()), half = shape.boundingBox.getSize(new THREE.Vector3()).multiplyScalar(0.5);
    const P = shape.attributes.position.array, N = shape.attributes.normal.array, U = shape.attributes.uv.array, I = shape.index.array;
    const c = Math.cos(turn), s = Math.sin(turn), high = shape.boundingBox.max.y;
    for (let i = 0; i < I.length; i++) index[n++] = I[i] + o;
    for (let i = 0, k = 0; i < P.length; i += 3, k += 2, o++) {
      v.set(x + (P[i] * c + P[i + 2] * s) * size, y + P[i + 1] * size, z + (P[i + 2] * c - P[i] * s) * size).toArray(position, o * 3);
      box.expandByPoint(v);
      bend.set([(N[i] * c + N[i + 2] * s) * 127, N[i + 1] * 127, (N[i + 2] * c - N[i] * s) * 127, Math.min(1, (Math.max(0, P[i + 1]) * size * flex) / 3) * 127], o * 4);
      uv.set([U[k] * 65535, U[k + 1] * 65535], o * 2);
      // How open to the sky: less near the ground, and less inside a bush.
      const deep = flex < 1 ? smooth(0.25, 1.05, Math.hypot((P[i] - middle.x) / half.x, (P[i + 1] - middle.y * 0.9) / half.y, (P[i + 2] - middle.z) / half.z)) : 1;
      tint.set([t[0] * 127, t[1] * 127, t[2] * 127, 255 * (0.25 + 0.75 * Math.min(1, Math.max(0, P[i + 1] / (high * 0.7)))) * (0.3 + 0.7 * deep)], o * 4);
    }
  }
  const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(position, 3));
  const facing = new THREE.InterleavedBuffer(bend, 4);
  geometry.setAttribute('normal', new THREE.InterleavedBufferAttribute(facing, 3, 0, true));
  geometry.setAttribute('bend', new THREE.InterleavedBufferAttribute(facing, 4, 0, true));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2, true));
  geometry.setAttribute('lean', lean);
  geometry.setAttribute('tint', new THREE.BufferAttribute(tint, 4, true));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.boundingBox = box.expandByScalar(0.15);
  geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
  return { geometry, solid: bushes.reduce((s, p) => s + p.shape.index.count, 0) };
}

/** A traffic cone: heavy rubber base, hollow orange body, one pale band. */
function coneGeometry() {
  const k = KINDS.cone, parts = [];
  const paint = (g, colour) => {
    const p = g.attributes.position, c = new THREE.Color(colour), out = new Float32Array(p.count * 3), dirt = new THREE.Color(...EARTH), mixed = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) + k.centre, scuff = noise3(p.getX(i) * 14 + 5, y * 9, p.getZ(i) * 14) * 0.5 + 0.5;
      mixed.copy(c).lerp(dirt, 0.12 + 0.3 * scuff * smooth(0.5, 0, y)).multiplyScalar(0.86 + 0.2 * scuff).toArray(out, i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(out, 3));
    g.deleteAttribute('uv');
    parts.push(g.index ? g.toNonIndexed() : g);
  };
  const slab = new THREE.Shape(), w = 0.2, e = 0.03;
  slab.moveTo(-w + e, -w).lineTo(w - e, -w).quadraticCurveTo(w, -w, w, -w + e).lineTo(w, w - e).quadraticCurveTo(w, w, w - e, w)
    .lineTo(-w + e, w).quadraticCurveTo(-w, w, -w, w - e).lineTo(-w, -w + e).quadraticCurveTo(-w, -w, -w + e, -w);
  const base = new THREE.ExtrudeGeometry(slab, { depth: 0.022, bevelThickness: 0.008, bevelSize: 0.008, bevelOffset: -0.008, bevelSegments: 2, curveSegments: 5 });
  paint(base.rotateX(-Math.PI / 2).translate(0, 0.008 - k.centre, 0), 0xc9400f);
  const at = (y) => k.radius * 0.76 + (k.top - k.radius * 0.76) * ((y - 0.036) / (k.height - 0.036));
  const body = (y0, y1, colour, out = 0) => {
    const steps = Math.ceil((y1 - y0) / 0.05), line = Array.from({ length: steps + 1 }, (_, i) => y0 + ((y1 - y0) * i) / steps);
    paint(new THREE.LatheGeometry(line.map((y) => new THREE.Vector2(at(y) + out, y - k.centre)), 36), colour);
  };
  body(0.036, 0.3, 0xdd4a10);
  body(0.3, 0.46, 0xd9d8d2, 0.0015);
  body(0.46, k.height, 0xdd4a10);
  // The rim at the top and the dark inside.
  paint(new THREE.LatheGeometry([[k.top, k.height], [k.top - 0.006, k.height + 0.003], [k.top - 0.012, k.height - 0.002], [k.top - 0.012, k.height - 0.09]].map(([a, b]) => new THREE.Vector2(a, b - k.centre)), 24), 0xa8330a);
  paint(new THREE.CircleGeometry(k.top - 0.01, 20).rotateX(-Math.PI / 2).translate(0, k.height - 0.07 - k.centre, 0), 0x1c0a04);
  return mergeGeometries(parts);
}
