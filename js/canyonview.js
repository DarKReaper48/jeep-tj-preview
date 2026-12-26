// What Pritchett Canyon looks like: the surveyed ground in squares that are finer the closer they are, the
// skyline as far as the mountains, loose rocks, and junipers where the laser survey found them.
// The large colours are measured, from satellite pictures. The surfaces up close are photographs of rock and
// sand from elsewhere (see scene/CREDITS.md), and the rock beds, dark streaks and small plants are made up.
import * as THREE from 'three';
import { loadGrey, loadGround, loadPair, loadTexture } from './assets.js';
import { CELL, Canyon, HALF, readHeights } from './canyon.js';
import { Daylight } from './daylight.js';
import { ASIDE, LEANING, instanceLeans } from './lean.js';
import { Outdoors } from './light.js';
import { Dust, noiseMap, smooth, still } from './scenery.js';
import { rng } from './terrain.js';
import { Thicket } from './thicket.js';
import { canyonWoods } from './woods.js';

const BASE = 'scene/pritchett/';
const QUADS = 32, SIDE = QUADS + 1, FINEST = 4, LEVELS = 9; // squares of 4 m to 1024 m, each 32 x 32 pieces
const STEPS = 4096; // heights are kept in steps of a quarter of a millimetre, so that they add up exactly
const SHARP = 0, CLOSE = 5; // the finest ones are only for the big obstacles; these many know the trail and its marks
const DIRT = [0.42, 0.24, 0.135]; // the red dust of the place
const SEASON = { lat: 38.53, dec: -7.5, ground: [0.3, 0.185, 0.12], rock: [0.36, 0.19, 0.115] }; // the middle of October
/** Rings of the far skyline: how many metres out each one is, along the axes. */
const RINGS = Array.from({ length: 30 }, (_, i) => (i ? 3131.2 * (12.2 / 1.03) ** ((i - 1) / 28) : 3040));

/** Everything the canyon needs, fetched and put together. */
export async function openCanyon(renderer, { lite, rocks, plants, count }) {
  const daylight = await count(Daylight.load(renderer, { lite, place: SEASON }));
  const [ground, colour, light, shade, stain, far, bushes, { shapes, ...stone }, leaves] = await Promise.all([
    loadGround({ lite, folder: `${BASE}ground` }), loadTexture(renderer, `${BASE}colour.webp`, { mip: true, colour: true }), loadPair(`${BASE}light.webp`), loadGrey(`${BASE}shade.webp`), loadGrey(`${BASE}stain.webp`),
    fetch(`${BASE}far.png`).then((r) => r.arrayBuffer()).then(readHeights), fetch(`${BASE}plants.json`).then((r) => r.json()), rocks, plants,
  ].map(count));
  const terrain = await count(Canyon.load(shapes, shade, stain));
  const outdoors = new Outdoors(renderer, daylight, { lite, wide: { open: light.tex, dirt: DIRT } });
  const woods = new Thicket(terrain, canyonWoods(terrain, bushes));
  const scenery = new CanyonView(terrain, woods, outdoors, { ground, colour, light, far, stone, shapes, leaves }, { lite });
  return { terrain, woods, daylight, outdoors, scenery };
}

/**
 * GLSL: a square of ground, sliding toward the shape of the next coarser one before that takes over.
 * `under` moves the foot of a ledge back below it.
 */
const SQUARE = {
  pars: 'attribute vec2 high; attribute vec4 facing, under; uniform vec3 uEye; uniform float uSplit, uSharp;',
  place: `
    vec4 flat_ = modelMatrix * vec4(position.x, 0.0, position.z, 1.0);
    float size_ = modelMatrix[0].x, span = size_ < 6.0 ? uSharp : uSplit * 2.0 * size_, slide = smoothstep(0.76 * span, 0.98 * span, distance(flat_.xz, uEye.xz));
    vec2 shift_ = under.xy * (1.0 - slide);
    transformed = vec3(position.x, floor(mix(high.x, high.y, slide) * ${STEPS}.0 + 0.5) / ${STEPS}.0 + position.y * size_ * 0.07, position.z);
    transformed.xz += shift_ / size_;`,
  // Two squares side by side must put their shared corners on exactly the same spot, or the picture shows through in a
  // dotted line. So this adds up numbers that a float holds exactly, and only then turns them to the camera.
  project: `
    vec3 from_ = modelMatrix[3].xyz - floor(cameraPosition) + vec3(position.x * size_, transformed.y, position.z * size_);
    from_.xz += shift_;
    mvPosition = vec4(mat3(viewMatrix) * (from_ - fract(cameraPosition)), 1.0);
    gl_Position = projectionMatrix * mvPosition;
    // The skirt counts as half a percent farther off than it is, so that it only shows where there is nothing else.
    if (position.y < 0.0) gl_Position.z = (projectionMatrix * vec4(mvPosition.xyz * 1.005, 1.0)).z / 1.005;`,
};

/** GLSL: the canyon's surfaces, up close and from far away. */
const GROUND = {
  pars: `
    uniform highp sampler2DArray uGround, uSlope;
    uniform sampler2D uColour, uNoise;
    varying vec4 vPlace, vStain;
    const float SIZE[6] = float[6](2.0, 2.3, 2.5, 3.4, 3.1, 4.6); // metres across each photograph
    vec4 photo(int i, vec2 p, vec2 dx, vec2 dy, float k, out vec2 slope) {
      k /= SIZE[i];
      slope = textureGrad(uSlope, vec3(p * k, i), dx * k, dy * k).rg - 0.5;
      vec4 c = textureGrad(uGround, vec3(p * k, i), dx * k, dy * k);
      return vec4(c.rgb / 0.35, c.a); // stored relative to its own average
    }
    /**
     * A wall seen from one side: q runs along it and up, and changes by qx and qy from pixel to pixel. lie is the
     * height among its beds, smooth_ how much of it is worn smooth. Slope along and up it in tilt.
     */
    vec3 wallAt(vec2 q, vec2 qx, vec2 qy, float lie, float smooth_, out float streak, out vec2 tilt) {
      vec2 s, s2;
      vec4 beds = photo(4, vec2(q.x, lie), qx, qy, 1.0, s), wall = photo(5, q, qx, qy, 1.0, s2);
      #ifdef FINE
        vec2 s3;
        vec4 big = photo(4, vec2(q.x * 0.6, lie), qx, qy, 0.17, s3);
        beds.rgb = mix(beds.rgb, big.rgb, 0.5);
        s = 0.7 * s + 0.9 * s3;
      #endif
      const vec2 wide = vec2(0.045, 0.0035), slim = vec2(0.19, 0.009);
      streak = textureGrad(uNoise, q * wide, qx * wide, qy * wide).b * 0.6 + textureGrad(uNoise, q * slim, qx * slim, qy * slim).b * 0.4;
      tilt = mix(s, s2, smooth_);
      return mix(beds.rgb, wall.rgb, smooth_);
    }`,
  colour: `
    vec3 P = vWorld, Dx = dFdx(P), Dy = dFdy(P), up = inverseTransformDirection(normalize(vNormal), viewMatrix);
    vec2 p = P.xz, dx = Dx.xz, dy = Dy.xz;
    // Between two corners the ground can drop a metre. Take how steep that is from the picture itself.
    if (vStain.z > 0.0) {
      float lie_ = mix(up.y, abs(normalize(cross(Dx, Dy)).y), 0.85 * vStain.z);
      up = vec3(normalize(up.xz + 1e-4) * sqrt(max(0.0, 1.0 - lie_ * lie_)), lie_).xzy;
    }
    vec4 nA = texture2D(uNoise, p * 0.021), nB = texture2D(uNoise, p * 0.11 + 0.3), nC = texture2D(uNoise, p * 0.0023 + 0.1);
    float away = distance(P, cameraPosition), nearBy = min(1.0, vPlace.w * 255.0 / 127.0);
    vec3 real = texture2D(uColour, p / 6144.0 + 0.5).rgb;
    float green = texture2D(uOpen, p / 6144.0 + 0.5).g;
    float side = abs(vPlace.x * 255.0 - 127.0) / 20.0;
    float steep = smoothstep(0.86, 0.66, up.y + (nB.g - 0.5) * 0.12);
    float rocky = max(steep, smoothstep(0.985, 0.94, up.y + (nB.r - 0.5) * 0.03 + (nA.g - 0.5) * 0.02));
    float trail = (1.0 - smoothstep(1.0, 1.9, side + (nB.r - 0.5) * 1.1)) * nearBy;
    float off = side - 0.76, rut = exp(-off * off / 0.045) * trail * (1.0 - rocky);
    // Loose sand, in the same places as the tires feel it.
    float loose = smoothstep(0.38, 0.62, (vPlace.w * 255.0 - 127.0) / 128.0 + (nB.g - 0.5) * 0.12) * (1.0 - rocky);
    // The laser's brightness holds the marks tires have left on the ledges, and tells sand from rock.
    float mark = mix(1.0, clamp(vPlace.y / 0.56, 0.42, 1.45), nearBy);

    vec2 s, bent = vec2(0.0);
    vec3 look = vec3(0.0);
    vec4 c;
    // Loose ground: trail, stony soil, sand.
    if (steep < 0.99) {
      float sandy = max(loose, smoothstep(0.42, 0.62, nA.r * 0.5 + nB.g * 0.3 + nA.b * 0.2 + 0.25 * rut));
      vec4 a = photo(1, p, dx, dy, 1.0, s);
      vec2 sa = s;
      c = photo(2, p, dx, dy, 1.0, s);
      float m = smoothstep(-0.12, 0.12, sandy - 0.5 + (c.a - a.a) * 0.3);
      a = mix(a, c, m);
      sa = mix(sa, s, m);
      #ifdef FINE
        if (trail > 0.02) {
          c = photo(0, p, dx, dy, 1.0, s);
          m = smoothstep(-0.1, 0.1, trail * (1.0 - 0.5 * rut) * (1.0 - loose) - 0.5 + (c.a - a.a) * 0.3);
          a = mix(a, c, m);
          sa = mix(sa, s, m);
        }
      #endif
      if (rocky > 0.01) {
        // Slickrock.
        c = photo(3, p, dx, dy, 1.0, s);
        #ifdef FINE
          if (uTaps > 6.5) {
            vec2 s2;
            vec4 c2 = photo(3, vec2(-p.y, p.x), vec2(-dx.y, dx.x), vec2(-dy.y, dy.x), 0.31, s2);
            c = mix(c, c2, 0.5);
            s = 0.6 * s + 0.6 * vec2(s2.y, -s2.x);
          }
        #endif
        c.rgb = mix(vec3(1.0), c.rgb, 1.35);
        m = smoothstep(-0.14, 0.14, rocky - 0.5 + (c.a - a.a) * 0.25);
        a = mix(a, c, m);
        sa = mix(sa, s * 1.5, m);
      }
      look = a.rgb;
      bent = sa;
    }
    vec3 base = real * mix(vec3(1.0), vec3(1.13, 0.96, 0.8), 0.8), push = vec3(bent.x, 0.0, bent.y) / 0.35 * 0.9;
    // Wheel tracks: sand worn smooth and pale, with a rougher crown between them.
    look = mix(look, vec3(1.16), 0.55 * rut) * (1.0 - 0.1 * trail * (1.0 - rut) * (1.0 - rocky));
    push *= 1.0 - 0.6 * rut;
    if (loose > 0.01) {
      // Loose sand: paler and finer, few pebbles, and churned into soft lumps.
      vec2 q = mat2(0.8, 0.6, -0.6, 0.8) * p * 0.051;
      float lump = texture2D(uNoise, q).a, small = texture2D(uNoise, p * 0.19).a;
      vec2 lean_ = vec2(texture2D(uNoise, q + vec2(0.0041, 0.0031)).a, texture2D(uNoise, q + vec2(-0.0031, 0.0041)).a) - lump;
      look = mix(look, vec3(1.1, 1.06, 1.0) * (0.9 + 0.12 * lump + 0.08 * small), 0.66 * loose);
      push = mix(push, 0.4 * push + 0.55 * vec3(lean_.x, 0.0, lean_.y), loose);
      base = mix(base, real * vec3(1.32, 1.16, 0.98), 0.75 * loose);
    }
    if (steep > 0.01) {
      // Walls: beds of rock seen from the side, with dark desert varnish running down the sheer ones.
      float lie = P.y + 5.0 * (nC.r - 0.5) + 0.9 * (nA.r - 0.5), sheer = smoothstep(0.55, 0.25, up.y) * (1.0 - 0.75 * vStain.w);
      // The beds run on round every corner.
      float round_ = dot(p, vec2(0.8, 0.6)), ledge = vStain.w;
      vec4 layer = texture2D(uNoise, vec2(round_ * 0.0011, lie * 0.021)), thin = texture2D(uNoise, vec2(round_ * 0.004 + 0.5, lie * 0.083));
      vec3 tone = mix(vec3(0.27, 0.115, 0.068), vec3(0.45, 0.255, 0.155), smoothstep(0.3, 0.7, layer.r * 0.6 + thin.r * 0.4));
      tone = mix(tone, vec3(0.2, 0.1, 0.085), 0.55 * smoothstep(0.62, 0.78, thin.g));
      // A ledge is a stack of beds, each worn back a little under the next.
      float bed = texture2D(uNoise, vec2(round_ * 0.012, lie * 0.21)).g, over = texture2D(uNoise, vec2(round_ * 0.012, lie * 0.21 + 0.004)).g, low_ = texture2D(uNoise, vec2(round_ * 0.021 + 0.3, lie * 0.47)).r;
      float dim = mix(1.0, 0.42, ledge * max(smoothstep(0.56, 0.7, bed), 0.6 * smoothstep(0.6, 0.7, low_)));
      // The photographs are laid on from the nearest of eight directions, so that they are hardly stretched, with a
      // narrow blend between two of them: where both show, the picture is a blur.
      float eighth = atan(up.z, up.x + 1e-5) * 1.2732395, turn = smoothstep(0.42, 0.58, fract(eighth)), streak = 0.0, one;
      vec3 side_ = vec3(0.0), way = vec3(0.0);
      vec2 tilt;
      for (int i = 0; i < 2; i++) {
        float much = i == 0 ? 1.0 - turn : turn, angle = (floor(eighth) + float(i)) * 0.7853982;
        if (much < 0.01) continue;
        vec2 along = vec2(-sin(angle), cos(angle));
        side_ += much * wallAt(vec2(dot(p, along), P.y), vec2(dot(dx, along), Dx.y), vec2(dot(dy, along), Dy.y), lie, sheer * smoothstep(0.42, 0.58, layer.g), one, tilt);
        streak += much * one;
        way += much * vec3(tilt.x * along.x, -tilt.y, tilt.x * along.y);
      }
      way.y -= 0.28 * (0.5 - thin.a) + ledge * clamp((bed - over) * 9.0, -0.6, 0.6);
      tone = mix(tone, vec3(0.085, 0.05, 0.042), 0.72 * sheer * smoothstep(0.52, 0.72, streak + 0.1 * layer.b)) * dim;
      base = mix(base, mix(real * 1.05, tone, 0.45 + 0.35 * sheer), steep);
      look = mix(look, side_, steep);
      push = mix(push, way / 0.35, steep);
    }
    float fade = smoothstep(1500.0, 200.0, away);
    vec3 earth = base * mix(vec3(1.0), look, 0.35 + 0.65 * fade) * mix(1.0, mark, 0.75 * (1.0 - 0.6 * steep));
    earth *= 0.8 + 0.3 * nA.b + 0.18 * (nB.a - 0.5) + 0.2 * (nC.g - 0.3);
    // Where tires climb they leave rubber, drawn out along the slope. A few beds are yellow.
    if (vStain.x + vStain.y > 0.01) {
      vec4 worn = texture2D(uNoise, p * vec2(0.31, 0.37)), fineWorn = texture2D(uNoise, p * 1.3 + 0.4);
      earth = mix(earth, earth * vec3(1.2, 1.0, 0.62) + vec3(0.015, 0.008, 0.0), smoothstep(0.25, 0.75, vStain.y + 0.5 * (worn.g - 0.5)));
      float black = smoothstep(0.3, 0.72, vStain.x * 1.1 + 0.6 * (worn.r - 0.5) + 0.35 * (fineWorn.b - 0.5));
      earth = mix(earth, vec3(0.085, 0.078, 0.08) * (0.7 + 0.6 * look.g), 0.62 * black);
    }
    // Junipers too far away to stand there themselves.
    vec4 dots = texture2D(uNoise, p * 0.043 + 0.17);
    float wood = smoothstep(0.62, 0.7, dots.a * 0.7 + dots.b * 0.3 + 0.35 * clamp(green - 0.27, 0.0, 0.5)) * (1.0 - steep) * smoothstep(170.0, 330.0, away);
    earth = mix(earth, vec3(0.05, 0.062, 0.03), 0.75 * wood);
    diffuseColor.rgb = min(earth, 0.85);`,
  normal: 'normal = normalize((viewMatrix * vec4(normalize(up - push * mix(0.5, 1.0, fade)), 0.0)).xyz);',
};

/** A rougher copy of a shape: corners that fall in the same cell of a coarse grid become one. */
function simpler(shape, cells) {
  const P = shape.attributes.position, N = shape.attributes.normal, U = shape.attributes.uv, { min, max } = shape.boundingBox, of = new Map(), to = new Uint16Array(P.count), sums = [];
  const cell = (v, k) => Math.min(cells - 1, Math.floor(((v - min[k]) / (max[k] - min[k])) * cells));
  for (let i = 0; i < P.count; i++) {
    const key = (cell(P.getX(i), 'x') * cells + cell(P.getY(i), 'y')) * cells + cell(P.getZ(i), 'z');
    let n = of.get(key);
    if (n === undefined) {
      of.set(key, (n = sums.length));
      sums.push([0, 0, 0, 0, 0, 0, U.getX(i), U.getY(i), 0]);
    }
    const s = sums[(to[i] = n)];
    [P.getX(i), P.getY(i), P.getZ(i), N.getX(i), N.getY(i), N.getZ(i)].forEach((v, k) => (s[k] += v));
    s[8]++;
  }
  const index = [], I = shape.index;
  for (let t = 0; t < I.count; t += 3) {
    const [a, b, c] = [to[I.getX(t)], to[I.getX(t + 1)], to[I.getX(t + 2)]];
    if (a !== b && b !== c && c !== a) index.push(a, b, c);
  }
  const g = new THREE.BufferGeometry(), put = (name, size, f) => g.setAttribute(name, new THREE.BufferAttribute(Float32Array.from(sums.flatMap(f)), size));
  put('position', 3, (s) => [s[0] / s[8], s[1] / s[8], s[2] / s[8]]);
  put('normal', 3, (s) => new THREE.Vector3(s[3], s[4], s[5]).normalize().toArray());
  put('uv', 2, (s) => [s[6], s[7]]);
  return g.setIndex(index);
}

export class CanyonView {
  constructor(terrain, woods, outdoors, { ground, colour, light, far, stone, shapes, leaves }, { lite = false } = {}) {
    Object.assign(this, { terrain, woods, outdoors, lite, light, shapes });
    this.object = new THREE.Group();
    this.noise = noiseMap();
    this.pictures = [ground.colour, ground.slope, colour, light.tex, this.noise.tex];
    this.detail = 1;
    this.split = lite ? 1.25 : 2.1; // a square is cut in four when it is nearer than this many times its width
    this.shared = { uEye: { value: new THREE.Vector3() }, uSplit: { value: this.split }, uSharp: { value: this._sharp() } };
    this.uClear = { value: 0 }; // plants closer to the camera than this let the Jeep show through
    this.surfaces = { uGround: { value: ground.colour }, uSlope: { value: ground.slope }, uColour: { value: colour }, uNoise: { value: this.noise.tex } };
    this._squares();
    this._country();
    this._skyline(far);
    this._stones(stone, shapes);
    if (leaves.shapes) this._plants(leaves);
    outdoors.uniforms.uSplat.value = this.noise.tex;
    this.dust = new Dust(outdoors, this.noise, { lite, colour: DIRT });
    this.object.add(this.dust.object);
    this.walls = new Float32Array(64);
    this.at = {}; // where each kind of thing was last laid out
  }

  // ---------------------------------------------------------------- ground

  _squares() {
    const at = [], index = [];
    for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) at.push(i / QUADS, 0, j / QUADS);
    // The same diagonal as the ground the tires feel.
    for (let j = 0; j < QUADS; j++) {
      for (let i = 0; i < QUADS; i++) {
        const k = j * SIDE + i;
        index.push(k, k + SIDE, k + 1, k + 1, k + SIDE, k + SIDE + 1);
      }
    }
    // A skirt hangs from every edge, to hide the crack while a neighbour is still being made.
    this.rim = [];
    const edge = (first, step, turn) => {
      for (let n = 0; n < SIDE; n++) {
        const k = first + n * step, top = at.length / 3, low = top + 1;
        // A hair below nothing marks the top of it, which is drawn just behind the ground's own edge.
        for (const y of [-1e-7, -1]) at.push(at[k * 3], y, at[k * 3 + 2]);
        this.rim.push(k, k);
        if (n) index.push(...(turn ? [top - 2, low - 2, top, top, low - 2, low] : [top - 2, top, low - 2, top, low, low - 2]));
      }
    };
    edge(0, 1, false);
    edge(SIDE * QUADS, 1, true);
    edge(0, SIDE, true);
    edge(QUADS, SIDE, false);
    this.grid = new THREE.BufferAttribute(Float32Array.from(at), 3);
    this.triangles = new THREE.BufferAttribute(Uint16Array.from(index), 1);
    this.corners = at.length / 3;
    this.pool = [];
    this.made = new Map();
    this.most = this.lite ? 420 : 1300;

    const { outdoors, shared } = this;
    this.groundMaterial = outdoors.light(new THREE.MeshLambertMaterial(), {
      vertexPars: `${SQUARE.pars} attribute vec4 place, stain; varying vec4 vPlace, vStain;`,
      vertex: `${SQUARE.place}
        vec2 lean = mix(facing.xy, facing.zw, slide);
        transformedNormal = (viewMatrix * vec4(lean.x, sqrt(max(0.0, 1.0 - dot(lean, lean))), lean.y, 0.0)).xyz;
        vNormal = normalize(transformedNormal);
        vPlace = place;
        vStain = stain * vec4(1.0, 1.0, 1.0 - slide, 1.0);`,
      project: SQUARE.project,
      ...GROUND,
      open: 'vPlace.z',
      uniforms: { ...shared, ...this.surfaces },
      key: 'canyon',
    });
    if (!this.lite) this.groundMaterial.defines.FINE = '';
    this.hide = new THREE.ShaderMaterial({
      uniforms: shared, colorWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 4,
      vertexShader: `${SQUARE.pars} void main() { vec3 transformed; ${SQUARE.place} gl_Position = projectionMatrix * modelViewMatrix * vec4(transformed, 1.0); }`,
      fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }',
    });
    this.ground = new THREE.Group();
    this.object.add(this.ground);
  }

  /** Memory for one square: a new one, or the one that has gone unseen the longest. */
  _blank() {
    if (this.made.size >= this.most) {
      let oldest = null;
      for (const s of this.made.values()) if (!oldest || s.seen < oldest.seen) oldest = s;
      if (oldest.seen < this.tick - 2) {
        this.made.delete(oldest.key);
        return oldest;
      }
    }
    const n = this.corners, geometry = new THREE.BufferGeometry().setAttribute('position', this.grid);
    const s = { high: new Float32Array(n * 2), facing: new Int16Array(n * 4), place: new Uint8Array(n * 4), under: new Int8Array(n * 4), stain: new Uint8Array(n * 4) };
    geometry.setAttribute('high', new THREE.BufferAttribute(s.high, 2));
    geometry.setAttribute('facing', new THREE.BufferAttribute(s.facing, 4, true));
    for (const name of ['place', 'under', 'stain']) geometry.setAttribute(name, new THREE.BufferAttribute(s[name], 4, true));
    geometry.setIndex(this.triangles);
    geometry.boundingSphere = new THREE.Sphere();
    s.mesh = still(new THREE.Mesh(geometry, this.groundMaterial));
    s.mesh.receiveShadow = true;
    s.mesh.renderOrder = 0.5; // after everything that hides some of it
    s.shadow = this.outdoors.cast(geometry, { material: this.hide });
    this.ground.add(s.mesh);
    return s;
  }

  /** Work out one square: heights, slopes, and what the shader wants to know about each corner. */
  _make(level, i, j, key) {
    const T = this.terrain, s = this._blank(), size = FINEST << level, step = size / QUADS, x0 = i * size, z0 = j * size;
    const W = SIDE + 4, H = (this.work ??= new Float32Array(W * W)), at = (a, b) => H[(b + 2) * W + a + 2];
    for (let b = -2; b < SIDE + 2; b++) for (let a = -2; a < SIDE + 2; a++) H[(b + 2) * W + a + 2] = Math.round(T.shape(x0 + a * step, z0 + b * step) * STEPS) / STEPS;
    let low = 1e9, high = -1e9;
    for (let b = 0; b < SIDE; b++) {
      for (let a = 0; a < SIDE; a++) {
        const h = at(a, b);
        if (h < low) low = h;
        if (h > high) high = h;
      }
    }
    const lean = (a, b, d, out, o) => {
      const dx = (at(a + d, b) - at(a - d, b)) / (2 * d * step), dz = (at(a, b + d) - at(a, b - d)) / (2 * d * step), l = 32767 / Math.hypot(dx, 1, dz);
      out[o] = -dx * l;
      out[o + 1] = -dz * l;
    };
    const near = level < CLOSE, sharp = level <= CLOSE && T.isSharp(x0 + size / 2, z0 + size / 2), soft = this.soft ??= [0, 0, 0];
    s.under.fill(0);
    s.stain.fill(0);
    if (level === SHARP) {
      const c = (this._cuts ??= new Float32Array((SIDE + 2) ** 2 * 4));
      for (let b = -1, k = 0; b <= SIDE; b++) for (let a = -1; a <= SIDE; a++, k += 4) this._cut(x0 + a * step, z0 + b * step, at(a, b), c, k);
    }
    for (let b = 0; b < SIDE; b++) {
      for (let a = 0; a < SIDE; a++) {
        const k = b * SIDE + a, h = at(a, b), oa = a & 1, ob = b & 1;
        // The same spot on the next coarser square, which has only every second corner.
        const coarse = oa && ob ? (at(a + 1, b - 1) + at(a - 1, b + 1)) / 2 : oa ? (at(a - 1, b) + at(a + 1, b)) / 2 : ob ? (at(a, b - 1) + at(a, b + 1)) / 2 : h;
        s.high[k * 2] = h - low;
        s.high[k * 2 + 1] = coarse - low;
        lean(a, b, level === SHARP ? 2 : 1, s.facing, k * 4);
        if (!oa && !ob) lean(a, b, 2, s.facing, k * 4 + 2);
        let side = 255, shade = 143, open = 255, close = 0;
        if (near) {
          const x = x0 + a * step, z = z0 + b * step, bright = T.brightness(x, z);
          if (bright >= 0) {
            const line = T.loop.near(x, z);
            shade = bright * 255;
            if (line) side = Math.min(254, Math.max(0, 127 + line[0] * 20));
            close = line ? 127 * smooth(24, 17, Math.abs(line[0])) + 128 * T.sand(x, z, line) : 0;
          }
          // Hollows and the feet of ledges see less of the sky.
          const r = 1.1 + step, m = T.near, d = (m.at(x + r, z) + m.at(x - r, z) + m.at(x, z + r) + m.at(x, z - r)) / 4 - m.at(x, z);
          open = 255 * Math.min(1, Math.max(0.35, 1 - (0.75 * d) / r));
          if (sharp) {
            T.stain(x, z, soft);
            s.stain[k * 4] = soft[0];
            s.stain[k * 4 + 1] = soft[1];
            s.stain[k * 4 + 3] = 255;
            if (level === SHARP) {
              const c = this._cuts, o = ((b + 1) * (SIDE + 2) + a + 1) * 4;
              // Evened out over the corners round it, so that a ledge running across the grid has no teeth.
              for (let v = 0; v < 2; v++) {
                let sum = 0;
                for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) sum += c[o + (q * (SIDE + 2) + p) * 4 + v] * (2 - Math.abs(p)) * (2 - Math.abs(q));
                s.under[k * 4 + v] = (sum / 16) * 127;
              }
              s.stain[k * 4 + 2] = c[o + 2];
              open = Math.min(open, c[o + 3]);
            }
          }
        }
        s.place[k * 4] = side;
        s.place[k * 4 + 1] = shade;
        s.place[k * 4 + 2] = open;
        s.place[k * 4 + 3] = close;
      }
    }
    // The coarser square's slopes between its own corners.
    const F = s.facing;
    for (let b = 0; b < SIDE; b++) {
      for (let a = 0; a < SIDE; a++) {
        const oa = a & 1, ob = b & 1;
        if (!oa && !ob) continue;
        const k = b * SIDE + a, p = oa && ob ? k - SIDE + 1 : oa ? k - 1 : k - SIDE, q = oa && ob ? k + SIDE - 1 : oa ? k + 1 : k + SIDE;
        for (const c of [2, 3]) F[k * 4 + c] = (F[p * 4 + c] + F[q * 4 + c]) / 2;
      }
    }
    this.rim.forEach((k, n) => {
      const to = SIDE * SIDE + n;
      s.high.copyWithin(to * 2, k * 2, k * 2 + 2);
      F.copyWithin(to * 4, k * 4, k * 4 + 4);
      for (const v of [s.place, s.under, s.stain]) v.copyWithin(to * 4, k * 4, k * 4 + 4);
    });
    const { mesh, shadow } = s, g = mesh.geometry;
    for (const name of ['high', 'facing', 'place', 'under', 'stain']) g.attributes[name].needsUpdate = true;
    const mid = (high - low) / 2;
    g.boundingSphere.center.set(0.5, mid, 0.5);
    g.boundingSphere.radius = Math.hypot(0.72, mid / size + 0.05); // grows with the square's own scale
    mesh.matrix.makeScale(size, 1, size).setPosition(x0, low, z0);
    mesh.matrixWorld.copy(mesh.matrix);
    mesh.matrixWorldAutoUpdate = false;
    shadow.matrix.copy(mesh.matrix);
    shadow.matrixWorld.copy(mesh.matrix);
    Object.assign(s, { key, seen: this.tick });
    this.made.set(key, s);
    return s;
  }

  /**
   * The foot of a ledge: moved back under it by up to half a metre, and darker the higher the ledge above it.
   * The tires feel the ledge from above, where nothing changes. Writes how far east and south to move, how much of
   * a cliff it is and how much sky it sees (both 0 to 255).
   */
  _cut(x, z, h, out, k) {
    const T = this.terrain, r = 0.375, e = T.shape(x + r, z) - h, w = T.shape(x - r, z) - h, s = T.shape(x, z + r) - h, n = T.shape(x, z - r) - h;
    const gx = e - w, gz = s - n, steep = Math.hypot(gx, gz);
    out[k] = out[k + 1] = 0;
    out[k + 2] = 255 * smooth(0.45, 1, Math.max(Math.abs(e), Math.abs(w), Math.abs(s), Math.abs(n)));
    out[k + 3] = 255;
    const rise = steep < 0.2 ? 0 : T.shape(x + (gx / steep) * r, z + (gz / steep) * r) - h;
    if (rise < 0.12) return;
    const deep = T.stain(x, z, (this.soft ??= [0, 0, 0]))[2] / 255;
    // Low steps keep their foot where it is: there, moving it would only fold the ground.
    const back = smooth(0.5, 0.95, rise) * Math.min(0.5, deep * 0.62 * rise * (0.75 + 0.5 * this.noise.at(x * 0.31, z * 0.31, 1)));
    out[k] = (back * gx) / steep;
    out[k + 1] = (back * gz) / steep;
    out[k + 3] = 255 * Math.max(0.16, 1 - 0.8 * rise * (0.5 + deep) * smooth(0.18, 0.5, rise));
  }

  /** How far off the finest squares are used: until just before the ones round them start to change. */
  _sharp() {
    return 0.74 * this.split * FINEST * 4;
  }

  /** Pick the squares to draw. Returns false where something is missing and there was no time left to make it. */
  _pick(level, i, j, out) {
    const size = FINEST << level, e = this.shared.uEye.value, key = level * 0x1000000 + (i + 2048) * 4096 + j + 2048;
    const dx = Math.max(i * size - e.x, 0, e.x - (i + 1) * size), dz = Math.max(j * size - e.z, 0, e.z - (j + 1) * size);
    let own = this.made.get(key);
    const make = () => (performance.now() < this.until ? (own = this._make(level, i, j, key)) : null);
    // The finest squares are only made where the ground is known that well.
    const away = Math.hypot(dx, dz), sharp = level === SHARP + 1 && this.terrain.isSharp((i + 0.5) * size, (j + 0.5) * size);
    if (level === SHARP || (level === SHARP + 1 ? !sharp || away >= this.shared.uSharp.value : away >= this.split * size)) {
      own ??= make();
      if (!own) {
        this.missed = true;
        return false;
      }
      own.seen = this.tick;
      out.push(own);
      return true;
    }
    const mark = out.length;
    let whole = true;
    for (let n = 0; n < 4; n++) whole = this._pick(level - 1, i * 2 + (n & 1), j * 2 + (n >> 1), out) && whole;
    // Keep the coarser one at hand, for when this part falls behind.
    if (whole && !own && !this.hurry && level < CLOSE) make();
    if (own) own.seen = this.tick;
    if (whole) return true;
    if (!own) return false;
    out.length = mark;
    out.push(own);
    return true;
  }

  /** `hurry` finishes everything now, for a new place or the first picture. */
  _draw(hurry) {
    this.tick = (this.tick ?? 0) + 1;
    this.hurry = hurry;
    this.until = hurry ? Infinity : performance.now() + (this.lite ? 4 : 3);
    const out = [], top = LEVELS - 1, n = HALF / (FINEST << top);
    let whole = true;
    this.missed = false;
    for (let j = -n; j < n; j++) for (let i = -n; i < n; i++) whole = this._pick(top, i, j, out) && whole;
    // After some catching up, the shadows need drawing again.
    if (this.missed || !whole) this.late = (this.late ?? 0) + 1;
    else {
      if (this.late > 2) this.outdoors.again();
      this.late = 0;
    }
    for (const s of this.shown ?? []) s.mesh.visible = s.shadow.visible = false;
    for (const s of out) s.mesh.visible = s.shadow.visible = true;
    this.shown = out;
  }

  /**
   * Get the ground ready for a camera that is about to cut to `eye`, a little every frame, so that the first picture from
   * there is as sharp as the rest. True once it is all there.
   */
  prepare(eye) {
    const at = this.shared.uEye.value, here = at.clone(), top = LEVELS - 1, n = HALF / (FINEST << top);
    let whole = true;
    at.copy(eye);
    this.hurry = this.missed = false;
    this.until = performance.now() + (this.lite ? 3 : 2);
    for (let j = -n; j < n; j++) for (let i = -n; i < n; i++) whole = this._pick(top, i, j, []) && whole;
    whole &&= !this.missed;
    at.copy(here);
    return whole;
  }

  /** The whole map in one coarse piece, for the shadows of far-off walls. */
  _country() {
    const T = this.terrain, step = this.lite ? 16 : 8, n = (2 * HALF) / step, p = new Float32Array(n * n * 3), index = new Uint32Array((n - 1) * (n - 1) * 6);
    for (let j = 0, k = 0, t = 0; j < n; j++) {
      for (let i = 0; i < n; i++, k++) {
        const x = i * step - HALF, z = j * step - HALF;
        p.set([x, T.mid.at(x, z), z], k * 3);
        if (i < n - 1 && j < n - 1) index.set([k, k + n, k + 1, k + 1, k + n, k + n + 1], t++ * 6);
      }
    }
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(p, 3)).setIndex(new THREE.BufferAttribute(index, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 5000);
    this.outdoors.country.add(still(new THREE.Mesh(g, this.outdoors.hide)));
  }

  /** Beyond the map: mesas, the valley and the La Sal Mountains, from the 10 m national survey. */
  _skyline({ width: C, height: R, data }) {
    const p = new Float32Array(C * R * 3), index = [], side = C / 4;
    for (let r = 0, k = 0; r < R; r++) {
      for (let c = 0; c < C; c++, k++) {
        const u = ((c % side) / side) * 2 - 1, [a, b] = [[u, -1], [1, u], [-u, 1], [-1, -u]][(c / side) | 0];
        p.set([a * RINGS[r], data[k] / 10 - 1000, b * RINGS[r]], k * 3);
        const next = r * C + ((c + 1) % C);
        if (r < R - 1) index.push(k, next, k + C, next, next + C, k + C);
      }
    }
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(p, 3)).setIndex(new THREE.BufferAttribute(Uint16Array.from(index), 1));
    g.computeVertexNormals();
    const material = this.outdoors.light(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), {
      pars: 'uniform sampler2D uNoise;',
      colour: `
        vec3 up = inverseTransformDirection(normalize(vNormal), viewMatrix);
        vec4 n = texture2D(uNoise, vWorld.xz * 0.00007), m = texture2D(uNoise, vWorld.xz * 0.0006);
        float y = vWorld.y + length(vWorld.xz) * length(vWorld.xz) * 6.7e-8 + (n.r - 0.5) * 260.0 + (m.g - 0.5) * 160.0;
        vec3 land = mix(vec3(0.27, 0.16, 0.105), vec3(0.2, 0.15, 0.1), smoothstep(0.35, 0.65, n.g));
        land = mix(land, vec3(0.33, 0.15, 0.085), smoothstep(0.98, 0.9, up.y) * (1.0 - smoothstep(500.0, 800.0, y)));
        land = mix(land, vec3(0.095, 0.095, 0.052), smoothstep(450.0, 850.0, y)); // pinyon and juniper, then oak and spruce
        land = mix(land, vec3(0.045, 0.06, 0.035), smoothstep(1050.0, 1350.0, y));
        land = mix(land, vec3(0.25, 0.235, 0.22), smoothstep(1880.0, 2050.0, y)); // bare rock above the trees
        diffuseColor.rgb = land * (0.8 + 0.4 * m.b);`,
      uniforms: { uNoise: this.surfaces.uNoise },
      key: 'skyline',
    });
    const mesh = still(new THREE.Mesh(g, material));
    mesh.receiveShadow = true;
    this.object.add(mesh);
  }

  // ---------------------------------------------------------------- things on it

  /** One shape drawn many times. `extra` names the numbers each copy carries besides its place. */
  _many(geometry, most, material, extra, { cut = null, cast = true } = {}) {
    const g = new THREE.BufferGeometry();
    for (const k in geometry.attributes) g.setAttribute(k, geometry.attributes[k]);
    g.setIndex(geometry.index);
    const mesh = new THREE.InstancedMesh(g, material, most), numbers = {};
    for (const [name, size] of Object.entries(extra)) g.setAttribute(name, (numbers[name] = new THREE.InstancedBufferAttribute(new Float32Array(most * size), size)));
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
    this.object.add(mesh);
    let shadow = null;
    if (cast) {
      shadow = new THREE.InstancedMesh(g, cut ?? this.outdoors.hide, 0);
      shadow.instanceMatrix = mesh.instanceMatrix;
      shadow.frustumCulled = false;
      shadow.userData.solid = !cut;
      this.outdoors.casters.add(shadow);
    }
    return { mesh, shadow, numbers, most, n: 0 };
  }

  _start(sets) {
    for (const s of sets) s.n = 0;
  }

  _finish(sets) {
    for (const s of sets) {
      s.mesh.count = s.n;
      s.mesh.visible = s.n > 0;
      if (s.shadow) s.shadow.count = s.n;
      s.mesh.instanceMatrix.needsUpdate = true;
      for (const k in s.numbers) s.numbers[k].needsUpdate = true;
    }
  }

  _stones(stone, shapes) {
    const material = new THREE.MeshLambertMaterial(shapes ? { map: stone.colour, normalMap: stone.normal, normalScale: new THREE.Vector2(1.15, 1.15) } : {});
    this.outdoors.light(material, {
      vertexPars: 'attribute vec2 foot; varying vec2 vFoot;',
      vertex: 'vFoot = foot;',
      pars: 'varying vec2 vFoot; uniform sampler2D uNoise, uColour; uniform highp sampler2DArray uGround;',
      colour: `
        vec3 facing = inverseTransformDirection(normalize(vNormal), viewMatrix);
        vec3 real = texture2D(uColour, vWorld.xz / 6144.0 + 0.5).rgb;
        ${shapes ? 'float grain = dot(texture2D(map, vMapUv).rgb, vec3(0.2126, 0.7152, 0.0722)) / 0.1;' : 'float grain = 1.0;'}
        float n = texture2D(uNoise, vWorld.xz * 0.5 + vWorld.y * 0.31).b, high = vWorld.y - vFoot.x;
        // The same warm rock as the ground, with its photograph laid on at full size: a scan of a small stone is a blur on a big one.
        real *= vec3(1.1, 0.97, 0.84);
        vec3 lay = pow(abs(facing), vec3(4.0));
        float bed = (texture(uGround, vec3(vWorld.xz / 3.4, 3.0)).g * lay.y + texture(uGround, vec3(vWorld.xy / 4.6, 5.0)).g * lay.z + texture(uGround, vec3(vWorld.zy / 4.6, 5.0)).g * lay.x) / (0.35 * (lay.x + lay.y + lay.z));
        vec3 c = mix(real, vec3(0.34, 0.165, 0.1), 0.45) * mix(1.0, clamp(grain, 0.3, 1.9), 0.85) * mix(1.0, clamp(bed, 0.3, 1.8), 0.75) * vFoot.y;
        c = mix(c, vec3(0.1, 0.06, 0.05), 0.25 * smoothstep(0.55, 0.8, n) * smoothstep(0.3, 0.8, facing.y));
        c = mix(c, real * (0.75 + 0.4 * n), 0.8 * smoothstep(0.2, 0.0, high - 0.1 * n) + 0.3 * smoothstep(0.6, 0.95, facing.y) * smoothstep(0.4, 0.7, n));
        diffuseColor.rgb = c;`,
      open: 'mix(0.45, 1.0, smoothstep(0.0, 0.35, vWorld.y - vFoot.x))',
      uniforms: { uNoise: this.surfaces.uNoise, uColour: this.surfaces.uColour, uGround: this.surfaces.uGround },
      key: `canyon stone ${Boolean(shapes)}`,
    });
    this.rocks = {};
    this.stoneMaterial = material;
    if (shapes) {
      this.chips = ['pebbleA', 'rockA', 'pebbleB', 'rockB', 'pebbleC', 'rockC', 'rockD'].map((name) => this._many(shapes[name], this.lite ? 90 : 420, material, { foot: 2 }, { cast: false }));
      this.chipCells = new Map();
    }
  }

  /** Put out the loose rocks round here: all of them close by, and the big ones farther off. */
  _layRocks({ x, z }) {
    const T = this.terrain, close = this.lite ? 36 : 70, far = this.lite ? 70 : 170, m = Math.ceil(far / CELL), i0 = Math.floor(x / CELL), j0 = Math.floor(z / CELL);
    const plain = this.lite ? 8 : 18, plainer = this.lite ? 20 : 45; // past these, simpler shapes do
    this._start(Object.values(this.rocks));
    for (let j = j0 - m; j <= j0 + m; j++) {
      for (let i = i0 - m; i <= i0 + m; i++) {
        if (Math.hypot((i + 0.5) * CELL - x, (j + 0.5) * CELL - z) > far) continue;
        for (const r of T.rocks(i, j)) {
          const d = Math.hypot(r.at[0] - x, r.at[2] - z);
          if (d > (r.size > 0.55 ? far : r.size > 0.35 ? close : close * 0.6)) continue;
          const look = Math.min(1, r.size / 0.8), cells = d > plainer * look ? 4 : d > plain * look ? 6 : 0, name = `${r.name} ${cells}`;
          const s = (this.rocks[name] ??= this._many(cells ? simpler(T._shape(r.name), cells) : T._shape(r.name), cells ? 400 : 120, this.stoneMaterial, { foot: 2 }));
          if (s.n >= s.most) continue;
          s.mesh.setMatrixAt(s.n, r.matrix);
          s.numbers.foot.setXY(s.n++, r.at[1], 0.85 + 0.35 * ((r.seed * 0.618) % 1));
        }
      }
    }
    this._finish(Object.values(this.rocks));
  }

  /** Stones too small to feel, right round the Jeep. */
  _layChips({ x, z }) {
    if (!this.chips) return;
    const T = this.terrain, size = 4, reach = this.lite ? 13 : 24, m = Math.ceil(reach / size), i0 = Math.floor(x / size), j0 = Math.floor(z / size), M = new THREE.Matrix4(), e = new THREE.Euler();
    this._start(this.chips);
    for (let j = j0 - m; j <= j0 + m; j++) {
      for (let i = i0 - m; i <= i0 + m; i++) {
        if (Math.hypot((i + 0.5) * size - x, (j + 0.5) * size - z) > reach) continue;
        const key = (j + 1024) * 2048 + i + 1024;
        let list = this.chipCells.get(key);
        if (!list) {
          this.chipCells.set(key, (list = []));
          if (this.chipCells.size > 4000) this.chipCells.delete(this.chipCells.keys().next().value);
          const r = rng(key * 3 + 5);
          for (let n = 0; n < 16; n++) {
            const a = (i + r()) * size, b = (j + r()) * size, big = (0.3 + 1.1 * r() ** 3), turn = r() * 6.28, chance = r(), kind = (r() * 7) | 0, line = T.loop.near(a, b), off = line ? Math.abs(line[0]) : 9;
            const slope = Math.hypot(T.near.at(a + 1, b) - T.near.at(a - 1, b), T.near.at(a, b + 1) - T.near.at(a, b - 1)) / 2;
            if (slope > 0.6 || chance > (off < 1.25 ? 0.25 : 0.75) * smooth(0.36, 0.6, this.noise.at(a * 0.11 + 0.3, b * 0.11 + 0.3, 0))) continue;
            const y = T.ground(a, b), k = big * (off < 1.25 ? 0.5 : 1);
            M.makeRotationFromEuler(e.set((r() - 0.5) * 0.5, turn, (r() - 0.5) * 0.5)).scale(new THREE.Vector3(k, k * 0.9, k)).setPosition(a, y - 0.02 * k, b);
            list.push({ kind, matrix: M.clone(), y, tint: 0.85 + 0.5 * r() });
          }
        }
        for (const c of list) {
          const s = this.chips[c.kind];
          if (s.n >= s.most) continue;
          s.mesh.setMatrixAt(s.n, c.matrix);
          s.numbers.foot.setXY(s.n++, c.y, c.tint);
        }
      }
    }
    this._finish(this.chips);
  }

  _plants({ colour, shapes }) {
    const { outdoors, lite } = this;
    this.trees = this.woods.list;
    const material = outdoors.light(new THREE.MeshLambertMaterial({ map: colour, alphaTest: 0.35, side: THREE.DoubleSide, alphaToCoverage: true }), {
      vertexPars: `attribute vec2 inside; attribute vec3 tint; varying vec4 vTint; varying float vTall; uniform float uTime; uniform mat4 uJeep; ${LEANING} ${ASIDE}`,
      vertex: `
        vTint = vec4(tint, inside.x);
        { vec3 at = instanceMatrix[3].xyz;
          float tall = transformed.y * length(instanceMatrix[1].xyz), gust = 0.6 + 0.5 * sin(uTime * 0.7 + at.x * 0.11 + at.z * 0.07);
          vTall = inside.y * length(instanceMatrix[1].xyz);
          transformed.x += 0.012 * tall * gust * sin(uTime * 2.1 + at.x * 0.9 + transformed.z * 3.0);
          transformed.z += 0.009 * tall * gust * sin(uTime * 2.9 + at.z * 1.1 + transformed.x * 3.0); }
        ${instanceLeans()}`,
      uniforms: { uClear: this.uClear },
      pars: 'varying vec4 vTint; varying float vTall; uniform float uClear;',
      colour: `
        if (vTall > 1.0 && length(vViewPosition) < uClear * (0.65 + 0.35 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))))) discard;
        vec4 leaf = texture2D(map, vMapUv);
        vec2 px = vMapUv * vec2(textureSize(map, 0));
        float shrunk = max(0.0, 0.5 * log2(max(dot(dFdx(px), dFdx(px)), dot(dFdy(px), dFdy(px)))));
        diffuseColor = vec4(leaf.rgb * vTint.rgb, leaf.a * (1.0 + 0.3 * shrunk));`,
      normal: 'normal = normalize(vNormal);', // both sides of a leaf are lit alike
      open: 'mix(0.45, 1.1, vTint.a)',
      after: `
        float through = pow(clamp(dot(-geometryViewDir, sunFrom), 0.0, 1.0), 5.0), facingSun = max(0.0, dot(normal, sunFrom));
        reflectedLight.directDiffuse += sunHere * diffuseColor.rgb * RECIPROCAL_PI * vTint.a * (max(0.0, 0.5 - 0.42 * facingSun) + vec3(1.0, 0.92, 0.62) * through);`,
      key: 'canyon plants',
    });
    const cut = new THREE.MeshDepthMaterial({ map: colour, alphaTest: 0.35, side: THREE.DoubleSide });
    cut.colorWrite = false;
    cut.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, outdoors.uniforms);
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nuniform mat4 uJeep; ${LEANING} ${ASIDE}`).replace('#include <project_vertex>', `${instanceLeans({ lit: false })}\n#include <project_vertex>`);
    };
    // How open each corner of a plant is, less near the ground and deep inside, and how tall the whole shape.
    for (const g of Object.values(shapes)) {
      const p = g.attributes.position, b = g.boundingBox, mid = b.getCenter(new THREE.Vector3()), half = b.getSize(new THREE.Vector3()).multiplyScalar(0.5), solid = g.index.count > 60;
      g.setAttribute('inside', new THREE.BufferAttribute(Float32Array.from({ length: p.count * 2 }, (_, k) => {
        if (k % 2) return b.max.y;
        const i = k / 2;
        const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)], deep = solid ? smooth(0.25, 1.05, Math.hypot((x - mid.x) / half.x, (y - mid.y * 0.9) / half.y, (z - mid.z) / half.z)) : 1;
        return (0.25 + 0.75 * Math.min(1, Math.max(0, y / (b.max.y * 0.7)))) * (0.3 + 0.7 * deep);
      }), 2));
    }
    const set = (names, most, cast) => names.map((name) => ({ ...this._many(shapes[name], most, material, { tint: 3, lean: 4 }, { cut, cast }), box: shapes[name].boundingBox }));
    this.close = set(lite ? ['bushC', 'shrubA', 'shrubB'] : ['bushA', 'bushB', 'bushA', 'shrubB', 'bushC'], lite ? 160 : 460, true);
    this.away = set(['shrubC', 'heathA', 'heathB', 'heathC'], lite ? 1600 : 3400, false);
    this.scrub = set(['tussockA', 'heathA', 'tussockB', 'heathB', 'tussockC', 'heathC', 'tuft', 'shrubC'], lite ? 130 : 700, !lite);
    for (const s of [...this.close, ...this.away, ...this.scrub]) for (let i = 0; i < s.most; i++) s.numbers.lean.setW(i, 1);
    this.scrubCells = new Map();
  }

  /** Trees from the survey: full ones close by, a few crossed cards from far away. */
  _layTrees({ x, z }) {
    if (!this.trees) return;
    const full = this.lite ? 55 : 150, most = this.lite ? 500 : 1500, M = new THREE.Matrix4();
    this._start(this.close);
    this._start(this.away);
    this.trees.forEach((p, k) => {
      p.drawn = null;
      const d = Math.hypot(p.x - x, p.z - z), h = p.high;
      if (d > most) return;
      const seed = (k * 0.618034) % 1, list = d < full ? this.close : this.away;
      // Low ones are shrubs, tall ones along the creek cottonwoods, the rest pinyon and juniper.
      const s = list === this.close && h < 1.5 ? list.at(-1) : list[(seed * list.length) | 0];
      if (s.n >= s.most) return;
      const size = h / s.box.max.y, wide = size * (h > 5 ? 0.62 : 0.86 + 0.3 * ((seed * 7) % 1)), v = 0.8 + 0.5 * ((seed * 13) % 1);
      M.makeRotationY(seed * 40).scale(new THREE.Vector3(wide, size * 1.02, wide)).setPosition(p.x, p.y - 0.03 * h, p.z);
      s.mesh.setMatrixAt(s.n, M);
      if (list === this.close) {
        p.drawn = { lean: s.numbers.lean, i: s.n };
        this._lean(p);
      }
      s.numbers.tint.setXYZ(s.n++, ...(h > 6 ? [1.5 * v, 1.2 * v, 0.5 * v] : h < 1.5 ? [1.35 * v, 1.15 * v, 1.05 * v] : [0.82 * v, 0.72 * v, 0.62 * v]));
    });
    this._finish(this.close);
    this._finish(this.away);
  }

  _lean({ drawn, motion: m, thick, high }) {
    if (!m) drawn.lean.setXYZW(drawn.i, 0, 0, 0, 1);
    else if (thick) drawn.lean.setXYZW(drawn.i, m.lean[0], m.lean[1], m.stub, m.bow);
    else drawn.lean.setXYZW(drawn.i, m.lean[0], m.lean[1], -Math.min(1, Math.max(0, m.flat)), 0.6 * high);
    drawn.lean.needsUpdate = true;
  }

  /** Lean every plant that has moved, and now and then its shadow too. */
  movePlants() {
    const { moved } = this.woods, waited = performance.now() - (this.redrawn ?? 0);
    if (moved.size) this.shaded = false;
    for (const p of moved) if (p.drawn) this._lean(p);
    if (!this.shaded && (this.lite ? !moved.size || waited > 3000 : waited > 330)) {
      this.outdoors.again();
      this.shaded = true;
      this.redrawn = performance.now();
    }
    moved.clear();
  }

  /** Trees round a place as rounded lumps, for the camera: middle, half their width and height. */
  plantsNear(x, z, reach) {
    return (this.trees ?? []).filter((p) => p.high > 0.6 && Math.abs(p.x - x) < reach && Math.abs(p.z - z) < reach && !p.motion?.broken)
      .map((p) => ({ x: p.x, y: p.y + p.high * 0.5, z: p.z, r: p.wide, h: p.high * 0.5 }));
  }

  /** The top of the brush and grass within `r` of a spot, or -Infinity. Only knows what has been laid out by now. */
  grassAt(x, z, r) {
    let top = -Infinity;
    for (let j = Math.floor((z - 1) / 8); j <= Math.floor((z + 1) / 8); j++) {
      for (let i = Math.floor((x - 1) / 8); i <= Math.floor((x + 1) / 8); i++) {
        for (const c of this.scrubCells?.get((j + 512) * 1024 + i + 512) ?? []) if (Math.hypot(c.x - x, c.z - z) < c.big * 0.6 + r) top = Math.max(top, c.y + c.big);
      }
    }
    return top;
  }

  /** Blackbrush and dry grass, thicker where the satellite sees green. Made up, plant by plant. */
  _layScrub({ x, z }) {
    if (!this.trees) return;
    const T = this.terrain, reach = (this.lite ? 24 : 52) * (0.6 + 0.4 * this.detail), size = 8, m = Math.ceil(reach / size), i0 = Math.floor(x / size), j0 = Math.floor(z / size), M = new THREE.Matrix4(), { light } = this;
    this._start(this.scrub);
    for (let j = j0 - m; j <= j0 + m; j++) {
      for (let i = i0 - m; i <= i0 + m; i++) {
        if (Math.hypot((i + 0.5) * size - x, (j + 0.5) * size - z) > reach) continue;
        const key = (j + 512) * 1024 + i + 512;
        let list = this.scrubCells.get(key);
        if (!list) {
          this.scrubCells.set(key, (list = []));
          if (this.scrubCells.size > 3000) this.scrubCells.delete(this.scrubCells.keys().next().value);
          const r = rng(key * 5 + 3), n = light.size, green = light.data[(Math.floor(((j + 0.5) * size) / 6144 * n + n / 2) * n + Math.floor(((i + 0.5) * size) / 6144 * n + n / 2)) * 4 + 1] / 255;
          for (let k = 0; k < 34; k++) {
            const a = (i + r()) * size, b = (j + r()) * size, big = 0.2 + 0.55 * r() ** 2, turn = r() * 6.28, chance = r(), kind = (r() * 8) | 0, v = 0.8 + 0.5 * r(), line = T.loop.near(a, b), off = line ? Math.abs(line[0]) : 9;
            const slope = Math.hypot(T.near.at(a + 1, b) - T.near.at(a - 1, b), T.near.at(a, b + 1) - T.near.at(a, b - 1)) / 2;
            const patch = smooth(0.38, 0.62, this.noise.at(a * 0.021, b * 0.021, 0) * 0.5 + this.noise.at(a * 0.11, b * 0.11, 1) * 0.5);
            if (off < 1.5 + big || slope > 0.42 || chance > (0.12 + 0.6 * patch) * smooth(0.12, 0.45, green + 0.08) * (1.15 - 2 * slope)) continue;
            list.push({ kind, x: a, y: T.ground(a, b), z: b, big, turn, v });
          }
        }
        for (const c of list) {
          const s = this.scrub[c.kind], dry = c.kind % 2 === 0;
          if (s.n >= s.most) continue;
          const k = c.big / s.box.max.y;
          M.makeRotationY(c.turn).scale(new THREE.Vector3(k * 1.15, k, k * 1.15)).setPosition(c.x, c.y - 0.03 * c.big, c.z);
          s.mesh.setMatrixAt(s.n, M);
          s.numbers.tint.setXYZ(s.n++, ...(dry ? [1.75 * c.v, 1.5 * c.v, 1.05 * c.v] : [1.2 * c.v, 1.15 * c.v, 0.95 * c.v]));
        }
      }
    }
    this._finish(this.scrub);
  }

  // ---------------------------------------------------------------- every frame

  /** Everything round the Jeep: called before each picture. `now` leaves nothing for later. */
  follow(eye, focus, now = false) {
    const far = this.shared.uEye.value.distanceTo(eye) > 60;
    this.shared.uEye.value.copy(eye);
    this.uClear.value = Math.max(0, eye.distanceTo(focus) - 2.6);
    this._draw(now || far || !this.shown);
    const lay = (name, step, fn) => {
      const at = this.at[name];
      if (!now && at && Math.hypot(at.x - focus.x, at.z - focus.z) < step) return false;
      this.at[name] = { x: focus.x, z: focus.z };
      fn.call(this, focus);
      return true;
    };
    // At most one of these a frame, unless everything is new.
    lay('rocks', 9, this._layRocks) && !now && !far || lay('scrub', 7, this._layScrub) && !now && !far || lay('chips', 4, this._layChips) && !now && !far || lay('trees', 16, this._layTrees);
    return lay('walls', 12, () => {
      const { daylight } = this.outdoors, d = daylight.walls.image.data;
      this.terrain.horizon(focus.x, focus.y + 0.5, focus.z, this.walls).forEach((v, i) => (d[i] = 255 * Math.min(1, v)));
      daylight.walls.needsUpdate = true;
    });
  }

  moveLoose() {}

  /** Let go of the pictures only this place uses. The rocks and plants are shared with other trails. */
  dispose() {
    for (const t of this.pictures) t.dispose();
  }

  /** Coarser ground, for a graphics card that cannot keep up. */
  ease() {
    this.split = Math.max(1, this.split * 0.85);
    this.shared.uSplit.value = this.split;
    this.shared.uSharp.value = this._sharp();
  }

  kick(...args) {
    this.dust.kick(...args);
  }

  update(dt, height, fov) {
    this.outdoors.uniforms.uTime.value += dt;
    this.dust.update(dt, height, fov);
    this.movePlants();
  }
}
