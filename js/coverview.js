// Draws the mud, the snow and the sand of cover.js, with the tracks in them. Each is a fine sheet over the ground. A
// picture of the tracks pushes it down where a tire went, and gives the edges and the tread in between their shape.
import * as THREE from 'three';
import { CELL } from './cover.js';

const TILE = 64; // drawn, or skipped, in squares of this many points
const LAYER = { mud: 0, packed: 1, snow: 2, sand: 3 }; // places in scene/soft
const FULL = (255 / 200).toFixed(4); // what the picture holds, as a share of the untouched depth

const VERTEX = {
  pars: `
    attribute vec2 lie; varying vec2 vLie; varying vec2 vDot; uniform sampler2D uTracks; uniform vec4 uPlace;
    float leftAt(vec2 uv) { return textureLod(uTracks, uv, 0.0).r * ${FULL}; }`,
  // A corner takes the mean of what is round it, so that a track is not cut into steps.
  main: `
    vLie = lie;
    vDot = (position.xz - uPlace.xy) * uPlace.zw;
    if (lie.x > 0.0) {
      vec2 e = 0.035 * uPlace.zw;
      float left_ = 0.2 * (leftAt(vDot) + leftAt(vDot + vec2(e.x, e.y)) + leftAt(vDot + vec2(-e.x, e.y)) + leftAt(vDot + vec2(e.x, -e.y)) + leftAt(vDot - e));
      #ifdef WATER
        transformed.y += max(lie.x * (left_ - 1.0), -WATER); // the bottoms of the tracks fill up
      #else
        transformed.y += lie.x * (left_ - 1.0);
      #endif
    }`,
};

const COMMON = `
  varying vec2 vLie, vDot;
  uniform sampler2D uTracks, uNoise;
  uniform highp sampler2DArray uSoft, uSoftSlope;
  uniform vec4 uPlace;
  uniform vec3 uFall;
  vec2 bend = vec2(0.0);
  float lowered = 0.0, sunlit = 1.0, pool = 0.0;
  float leftAt(vec2 uv) { return texture2D(uTracks, uv).r * ${FULL}; }
  vec4 soft(int i, vec2 p, vec2 dx, vec2 dy, float k, float swap, out vec2 slope) {
    vec4 c = textureGrad(uSoft, vec3(p * k, i), dx * k, dy * k);
    slope = textureGrad(uSoftSlope, vec3(p * k, i), dx * k, dy * k).rg - 0.5;
    #ifdef FINE
    if (uTaps > 6.5) {
      // A second copy, turned a quarter and a little larger, takes over in patches so nothing seems to repeat.
      k *= 0.83;
      vec3 q = vec3(vec2(-p.y, p.x) * k + 0.37, i);
      dx = vec2(-dx.y, dx.x) * k;
      dy = vec2(-dy.y, dy.x) * k;
      vec4 c2 = textureGrad(uSoft, q, dx, dy);
      vec2 s2 = textureGrad(uSoftSlope, q, dx, dy).rg - 0.5;
      float m = smoothstep(-0.12, 0.12, swap - 0.5 + (c2.a - c.a) * 0.3);
      c = mix(c, c2, m);
      slope = mix(slope, vec2(s2.y, -s2.x), m);
    }
    #endif
    return c;
  }
  /** The slopes of the tracks, how far this spot is below the untouched top, and whether the edge of a track keeps the sun off it. */
  vec2 trackAt(vec2 p) {
    float deep = max(vLie.x, 0.0), here = leftAt(vDot), step_ = max(uPlace.w * FINE_DOT, 0.6 * length(fwidth(vDot)));
    vec2 e = vec2(uPlace.z / uPlace.w, 1.0) * step_, metres = 2.0 * e / uPlace.zw;
    vec2 slope = deep * vec2(leftAt(vDot + vec2(e.x, 0.0)) - leftAt(vDot - vec2(e.x, 0.0)), leftAt(vDot + vec2(0.0, e.y)) - leftAt(vDot - vec2(0.0, e.y))) / metres;
    lowered = deep * (1.0 - here);
    vec2 way = normalize(uFall.xz + 1e-5);
    float rise = uFall.y / max(length(uFall.xz), 1e-3);
    if (deep > 0.02) {
      for (int k = 1; k <= 6; k += uTaps > 6.5 ? 1 : 2) {
        float t = 0.045 * float(k) * (1.0 + 0.12 * float(k));
        float over = deep * (leftAt(vDot + way * t * uPlace.zw) - here) - t * rise;
        sunlit = min(sunlit, 1.0 - smoothstep(0.0, 0.025 + 0.12 * t, over));
      }
    }
    return clamp(slope, -1.3, 1.3);
  }`;

/** GLSL for each kind: sets `diffuseColor` and `bend`. */
const LOOK = {
  mud: `
    vec2 p = vWorld.xz, dx = dFdx(p), dy = dFdy(p), s;
    vec4 nA = texture2D(uNoise, p * 0.05 + 0.2), nB = texture2D(uNoise, p * 0.17 + 0.3);
    vec2 track = trackAt(p);
    vec4 c = soft(${LAYER.mud}, p, dx, dy, 0.62, nB.b, s);
    float worked = smoothstep(0.02, 0.07, lowered);
    // Water stands in the low spots, and in the bottom of the tracks.
    float filled = smoothstep(WATER - 0.02, WATER + 0.005, lowered + 0.03 * (0.5 - c.a) + 0.012 * (nB.g - 0.5));
    pool = max(smoothstep(0.52, 0.34, c.a + 0.55 * (nA.r - 0.42)), filled);
    diffuseColor.rgb = c.rgb * vec3(1.8, 1.5, 1.25) * mix(1.0, 0.6, pool) * (0.85 + 0.3 * nA.g);
    track *= 1.0 - filled;
    // It dries out toward the bank.
    float dry = smoothstep(0.09, 0.0, vLie.x) * (1.0 - 0.6 * pool);
    diffuseColor.rgb = mix(diffuseColor.rgb, c.rgb * vec3(2.6, 2.3, 2.0), dry);
    bend = track + s / 0.35 * mix(0.7, 0.45, worked) * (1.0 - 0.95 * pool);`,
  snow: `
    vec2 p = vWorld.xz, dx = dFdx(p), dy = dFdy(p), s, s2;
    vec4 nA = texture2D(uNoise, p * 0.031), nB = texture2D(uNoise, p * 0.13 + 0.3);
    vec2 track = trackAt(p);
    vec4 c = soft(${LAYER.snow}, p, dx, dy, 0.42, nB.b, s);
    vec3 look = vec3(0.83, 0.845, 0.87) * mix(1.0, dot(c.rgb, vec3(0.333)) / 0.29, 0.5);
    float trod = max(vLie.y, smoothstep(0.05, 0.12, lowered));
    if (trod > 0.01) {
      // Packed down: greyer and rougher, with a little of the dirt the tires bring.
      c = soft(${LAYER.packed}, p, dx, dy, 0.5, nB.b, s2);
      vec3 worn = vec3(0.72, 0.735, 0.76) * mix(1.0, dot(c.rgb, vec3(0.333)) / 0.44, 0.75);
      worn = mix(worn, worn * vec3(0.7, 0.6, 0.48), 0.5 * vLie.y * smoothstep(0.45, 0.75, nB.g * 0.6 + nA.b * 0.4));
      look = mix(look, worn, trod);
      s = mix(s, s2 * 0.6, trod);
    }
    // Thin at the edge, where the ground shows through.
    look = mix(look * vec3(0.78, 0.72, 0.66), look, smoothstep(0.0, 0.05, vLie.x + 0.02 * vLie.y));
    diffuseColor.rgb = min(look, 0.9);
    bend = track + s / 0.35 * 0.55;`,
  sand: `
    vec2 p = vWorld.xz, dx = dFdx(p), dy = dFdy(p), s;
    vec4 nA = texture2D(uNoise, p * 0.05 + 0.4), nB = texture2D(uNoise, p * 0.17 + 0.1);
    vec2 track = trackAt(p);
    vec4 c = soft(${LAYER.sand}, p, dx, dy, 0.5, nB.b, s);
    diffuseColor.rgb = c.rgb * vec3(3.1, 2.75, 2.6) * (0.86 + 0.26 * nA.g);
    diffuseColor.rgb *= 1.0 - 0.12 * smoothstep(0.02, 0.08, lowered);
    bend = track + s / 0.35 * 0.8;`,
};

export class CoverView {
  /** `soft` are the photographs in scene/soft, from loadGround(). */
  constructor(terrain, outdoors, soft, noise, { lite = false } = {}) {
    this.outdoors = outdoors;
    this.object = new THREE.Group();
    this.sheets = terrain.covers.map((cover) => this._sheet(cover, terrain, soft, noise, lite));
    this.fall = new THREE.Vector3();
    this.last = [];
  }

  _sheet(cover, terrain, soft, noise, lite) {
    const { nx, nz, x0, z0, depth, trodden, w, h, fine, tracks } = cover, by = lite ? 2 : 1, NX = Math.floor((nx - 1) / by) + 1, NZ = Math.floor((nz - 1) / by) + 1;
    const position = new Float32Array(NX * NZ * 3), normal = new Int16Array(NX * NZ * 4), lie = new Float32Array(NX * NZ * 2);
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
      const k = j * NX + i, from = j * by * nx + i * by, x = x0 + i * by * CELL, z = z0 + j * by * CELL;
      position.set([x, terrain.ground(x, z) + depth[from], z], k * 3);
      lie.set([depth[from], trodden ? trodden[from] / 255 : 0], k * 2);
    }
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
      const at = (a, b) => position[(Math.min(NZ - 1, Math.max(0, b)) * NX + Math.min(NX - 1, Math.max(0, a))) * 3 + 1], d = 4 * by * CELL;
      const dx = (at(i + 2, j) - at(i - 2, j)) / d, dz = (at(i, j + 2) - at(i, j - 2)) / d, l = 32767 / Math.hypot(dx, 1, dz);
      normal.set([-dx * l, l, -dz * l, 0], (j * NX + i) * 4);
    }
    const make = () => {
      const t = new THREE.DataTexture(tracks, w, h, THREE.RedFormat);
      t.magFilter = t.minFilter = THREE.LinearFilter;
      t.unpackAlignment = 1;
      return t;
    };
    // The second one is never drawn from: it hands over the parts that have changed.
    const picture = make(), source = make();
    picture.needsUpdate = true;
    const wet = cover.kind === 'mud', material = wet ? new THREE.MeshStandardMaterial({ metalness: 0, roughness: 1 }) : new THREE.MeshLambertMaterial();
    this.outdoors.light(material, {
      vertexPars: VERTEX.pars, vertex: VERTEX.main, pars: COMMON, colour: LOOK[cover.kind],
      normal: 'normal = normalize((viewMatrix * vec4(normalize(inverseTransformDirection(normalize(vNormal), viewMatrix) - vec3(bend.x, 0.0, bend.y)), 0.0)).xyz);',
      rough: wet ? 'mix(0.6, 0.07, pool)' : undefined,
      open: '(1.0 - 0.5 * smoothstep(0.0, 0.16, lowered))',
      after: 'reflectedLight.directDiffuse -= (1.0 - sunlit) * sunHere * diffuseColor.rgb * RECIPROCAL_PI * max(0.0, dot(normal, sunFrom));',
      uniforms: {
        uTracks: { value: picture }, uNoise: { value: noise.tex }, uSoft: { value: soft.colour }, uSoftSlope: { value: soft.slope }, uFall: { value: this.outdoors.daylight.direction },
        uPlace: { value: new THREE.Vector4(x0, z0, 1 / (w * fine), 1 / (h * fine)) },
      },
      key: `cover ${cover.kind}`,
    });
    material.defines.FINE_DOT = fine.toFixed(3);
    if (!lite) material.defines.FINE = '';
    if (wet) material.defines.WATER = '0.1'; // metres under the top
    const at = new THREE.BufferAttribute(position, 3), facing = new THREE.BufferAttribute(normal, 4, true), lies = new THREE.BufferAttribute(lie, 2);
    for (let b = 0; b < NZ - 1; b += TILE) for (let a = 0; a < NX - 1; a += TILE) {
      const index = [], box = new THREE.Box3(), v = new THREE.Vector3();
      for (let j = b; j < Math.min(NZ - 1, b + TILE); j++) for (let i = a; i < Math.min(NX - 1, a + TILE); i++) {
        const k = j * NX + i;
        if (Math.max(lie[k * 2], lie[k * 2 + 2], lie[(k + NX) * 2], lie[(k + NX) * 2 + 2]) <= 0) continue;
        index.push(k, k + NX, k + 1, k + 1, k + NX, k + NX + 1);
        box.expandByPoint(v.fromArray(position, k * 3)).expandByPoint(v.fromArray(position, (k + NX + 1) * 3));
      }
      if (!index.length) continue;
      const g = new THREE.BufferGeometry().setAttribute('position', at).setAttribute('normal', facing).setAttribute('lie', lies);
      g.setIndex(new THREE.BufferAttribute(Uint32Array.from(index), 1));
      g.boundingBox = box.expandByScalar(0.3);
      g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      const mesh = new THREE.Mesh(g, material);
      mesh.matrixAutoUpdate = false;
      mesh.receiveShadow = true;
      mesh.renderOrder = 0.4; // before the ground it hides
      this.object.add(mesh);
    }
    return { cover, picture, source };
  }

  /** The wheels press their tracks. Between two frames they are followed in short steps. */
  press(sim) {
    sim.wheels.forEach((wheel, i) => {
      const [x, y, z] = wheel.contact, was = this.last[i];
      if (!wheel.load) return (this.last[i] = null);
      const rolled = -wheel.angle * wheel.radius, moved = was ? Math.hypot(x - was[0], z - was[1]) : 9;
      if (moved < 0.004) return;
      const steps = moved > 1.5 ? 1 : Math.ceil(moved / 0.05), c = Math.cos(wheel.steer), s = Math.sin(wheel.steer), { R } = sim;
      const ax = R[0] * c - R[2] * s, az = R[6] * c - R[8] * s, l = Math.hypot(ax, az) || 1, up = Math.min(wheel.radius, Math.max(0.3, wheel.centre[1] - y));
      for (const { cover } of this.sheets) {
        if (x < cover.x0 - 1 || z < cover.z0 - 1 || x > cover.x0 + cover.w * cover.fine + 1 || z > cover.z0 + cover.h * cover.fine + 1) continue;
        for (let k = 1; k <= steps; k++) {
          const t = k / steps, from = (n, now) => (steps > 1 ? was[n] + (now - was[n]) * t : now);
          cover.press(from(0, x), from(1, z), ax / l, az / l, up, from(2, rolled));
        }
      }
      this.last[i] = [x, z, rolled];
    });
  }

  reset() {
    for (const { cover } of this.sheets) cover.reset();
    this.last = [];
  }

  /** Hand the new parts of the tracks to the graphics card. */
  update() {
    const { renderer } = this.outdoors;
    for (const { cover, picture, source } of this.sheets) {
      if (!cover.fresh.length) continue;
      const box = [1e9, 1e9, 0, 0], all = cover.fresh;
      let area = 0;
      for (const [x, y, w, h] of all) {
        Object.assign(box, [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x + w), Math.max(box[3], y + h)]);
        area += w * h;
      }
      const one = (box[2] - box[0]) * (box[3] - box[1]) < 3 * area, parts = one ? [[box[0], box[1], box[2] - box[0], box[3] - box[1]]] : all;
      for (const [x, y, w, h] of parts) renderer.copyTextureToTexture(source, picture, new THREE.Box2(new THREE.Vector2(x, y), new THREE.Vector2(x + w, y + h)), new THREE.Vector2(x, y));
      cover.fresh = [];
    }
  }

  dispose() {
    for (const { picture, source } of this.sheets) {
      picture.dispose();
      source.dispose();
    }
  }
}
