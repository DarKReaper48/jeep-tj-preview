// The time of day. One real place, photographed nine times between dawn and dusk, gives the
// landscape, the colour of the sky and the light levels; the sun moves along its true path between them.
// Somewhere else (`place`) can borrow that sky: it has its own sun path, and its landscape is really there.
import * as THREE from 'three';
import { loadTexture } from './assets.js';

const RAD = Math.PI / 180;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Hours the slider covers. The sun is down before about 6:20 and after about 17:30. */
export const HOURS = { from: 5, to: 22, start: 16.55, night: 20.6 };

const TURN = 152; // degrees from the photographs' frame to the trail's, so the evening sun lights the Jeep's nose
const NIGHT = 5; // the moonlit view reuses the afternoon photograph
const DARK = { from: 19.1, to: 5.05 }; // fully night after and before these
const MOON = { light: 0.95, colour: [0.44, 0.64, 1], sky: [0.12, 0.138, 0.19], land: [0.1, 0.128, 0.18] };
const EARTH = [0.3, 0.2, 0.115]; // average colour of the ground, for light bouncing off it
const NU = 64, NV = 32;

/** GLSL: the clear sky in a direction, and the ridge in front of it. */
const SKY = `
uniform sampler2D uTable;
uniform vec3 uSunA, uSunB, uSkyA, uSkyB;
uniform vec2 uRow;
vec3 fromTable(vec3 d, vec3 s, float row) {
  float g = 2.0 * asin(min(1.0, 0.5 * length(d - s)));
  vec2 p = vec2(sqrt(g / 3.14159265) * 63.0, sqrt(asin(clamp(d.y, 0.0, 1.0)) / 1.57079633) * 31.0) + 0.5;
  return texture2D(uTable, vec2(p.x / 64.0, (p.y + row * 32.0) / 288.0)).rgb;
}
vec3 skyAt(vec3 d) { return uSkyA * fromTable(d, uSunA, uRow.x) + uSkyB * fromTable(d, uSunB, uRow.y); }`;

/** GLSL: the photographed landscape in front of it. */
const PHOTOGRAPHS = `
uniform sampler2D uRidge, uLandA, uLandB;
uniform vec3 uGainA, uGainB;
vec3 unpackLight(vec3 s) { s = pow(s, vec3(2.2)); return s / max(vec3(0.004), 1.0 - s); }
/** Landscape colour, with how solid it is in alpha. */
vec4 landAt(vec3 d) {
  vec2 uv = vec2(atan(d.z, d.x) / 6.2831853 + 0.5 - ${(TURN / 360).toFixed(5)}, (9.586 - degrees(asin(clamp(d.y, -1.0, 1.0)))) / 18.278);
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  dx.x -= floor(dx.x + 0.5);
  dy.x -= floor(dy.x + 0.5);
  // Below the photographed strip the valley floor just goes on, out of focus.
  float low = clamp((uv.y - 0.985) * 6.0, 0.0, 1.0);
  uv.y = min(uv.y, 0.985);
  dx *= 1.0 + 40.0 * low;
  dy *= 1.0 + 40.0 * low;
  vec3 c = uGainA * unpackLight(textureGrad(uLandA, uv, dx, dy).rgb) + uGainB * unpackLight(textureGrad(uLandB, uv, dx, dy).rgb);
  float solid = uv.y < 0.004 ? 0.0 : textureGrad(uRidge, uv, dx, dy).r;
  return vec4(c, solid);
}`;

/** GLSL: canyon walls all round, only for reflections. Those facing the sun are bright. */
const WALLS = `
uniform sampler2D uHorizon;
uniform vec3 uWallSun, uWallSky, uSunSide;
vec4 landAt(vec3 d) {
  float top = texture2D(uHorizon, vec2(atan(d.z, d.x) / 6.2831853 + 0.5, 0.5)).r;
  float beds = 0.85 + 0.3 * sin(d.y * 70.0 + 3.0 * sin(d.x * 9.0)) * sin(d.y * 23.0);
  return vec4((uWallSun * max(0.0, 0.15 - 0.85 * dot(normalize(d.xz), normalize(uSunSide.xz + 1e-4))) + uWallSky) * beds, smoothstep(top + 0.012, top - 0.012, d.y));
}`;

/** GLSL: nothing but haze below the horizon. */
const HAZE = 'uniform vec3 uBelow; vec4 landAt(vec3 d) { return vec4(uBelow, smoothstep(0.004, -0.02, d.y)); }';

export class Daylight {
  static async load(renderer, { lite = false, place = null } = {}) {
    const [data, ridge] = await Promise.all([
      fetch('scene/sky/sky.json').then((r) => (r.ok ? r.json() : Promise.reject(new Error('The sky could not be loaded.')))),
      place ? null : loadTexture(renderer, 'scene/sky/ridge.webp', { wrap: true }),
    ]);
    return new Daylight(renderer, data, ridge, lite, place);
  }

  /** `place` is { lat, dec, ground, rock }: where on Earth and when in the year (degrees), and the colours the light bounces off. */
  constructor(renderer, data, ridge, lite, place = null) {
    this.renderer = renderer;
    this.place = place;
    const { lat, dec, north } = place ? { ...place, north: -90 - TURN } : data.path; // north is up the map, toward -Z
    this.path = { lat, dec, turn: north + TURN };
    this.bounce = new THREE.Vector3(); // light coming off rock walls
    this.data = data;
    this.lite = lite;
    this.times = data.times;
    this.keep = lite ? 3 : 5; // landscape photographs held in graphics memory
    this.lands = new Map();
    this.tables = this.times.map((t) => Float32Array.from(t.sky, (v) => Math.exp(v / 200) - 1e-3));
    this.direction = new THREE.Vector3(0, 1, 0); // toward the sun or moon
    this.colour = new THREE.Color();
    this.strength = 0;
    this.exposure = 1;
    this.dark = 0; // 0 by day, 1 at night
    this.sh = Array.from({ length: 9 }, () => new THREE.Vector3());
    this.haze = new THREE.Color();
    this.object = new THREE.Group();
    const blank = new THREE.DataTexture(new Uint8Array([90, 90, 90, 255]), 1, 1);
    blank.needsUpdate = true;
    this.uniforms = {
      uTable: { value: this._table() }, uRidge: { value: ridge }, uLandA: { value: blank }, uLandB: { value: blank },
      uSunA: { value: new THREE.Vector3(0, 1, 0) }, uSunB: { value: new THREE.Vector3(0, 1, 0) },
      uSkyA: { value: new THREE.Vector3() }, uSkyB: { value: new THREE.Vector3() },
      uGainA: { value: new THREE.Vector3() }, uGainB: { value: new THREE.Vector3() },
      uRow: { value: new THREE.Vector2() },
      uSun: { value: new THREE.Vector4() }, uMoon: { value: new THREE.Vector4() }, uSunColour: { value: new THREE.Color() },
      uStars: { value: 0 }, uFloor: { value: new THREE.Vector3() }, uBelow: { value: this.haze },
      uHorizon: { value: this._horizon() }, uWallSun: { value: new THREE.Vector3() }, uWallSky: { value: new THREE.Vector3() }, uSunSide: { value: this.direction },
    };
    this._dome();
    this._mirror();
  }

  _table() {
    const n = this.times.length, out = new Uint16Array(NU * NV * n * 4), one = THREE.DataUtils.toHalfFloat(1);
    this.tables.forEach((t, k) => {
      for (let i = 0; i < NU * NV; i++) {
        const o = (k * NU * NV + i) * 4;
        for (let c = 0; c < 3; c++) out[o + c] = THREE.DataUtils.toHalfFloat(t[i * 3 + c]);
        out[o + 3] = one;
      }
    });
    const tex = new THREE.DataTexture(out, NU, NV * n, THREE.RGBAFormat, THREE.HalfFloatType);
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  }

  /** Sine of how high the walls stand in 64 directions, from west round by north. */
  _horizon() {
    this.walls = new THREE.DataTexture(new Uint8Array(64), 64, 1, THREE.RedFormat);
    this.walls.magFilter = this.walls.minFilter = THREE.LinearFilter;
    this.walls.wrapS = THREE.RepeatWrapping;
    this.walls.needsUpdate = true;
    return this.walls;
  }

  _dome() {
    const material = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: this.uniforms,
      vertexShader: 'varying vec3 vD; void main() { vD = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = vec4(p.xy, p.w * 0.999999, p.w); }',
      fragmentShader: `varying vec3 vD; ${SKY} ${this.place ? HAZE : PHOTOGRAPHS}
        uniform vec4 uSun, uMoon; uniform vec3 uSunColour; uniform float uStars;
        float hash(vec3 p) { p = fract(p * vec3(0.1031, 0.103, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
        void main() {
          vec3 d = normalize(vD);
          vec3 c = skyAt(d);
          // The sun's disc, a little larger than life as a lens draws it.
          float away = length(d - uSun.xyz);
          c += uSunColour * uSun.w * (60.0 * smoothstep(0.0062, 0.0048, away) + 1.6 * exp(-away * 55.0));
          if (uStars > 0.01 && d.y > 0.0) {
            vec3 q = d * 210.0, g = floor(q);
            float s = hash(g), r = length(fract(q) - 0.5 - 0.3 * (vec3(hash(g + 3.0), hash(g + 7.0), hash(g + 11.0)) - 0.5));
            float bright = smoothstep(0.9965, 1.0, s);
            c += uStars * vec3(0.85, 0.92, 1.0) * bright * bright * smoothstep(0.34, 0.05, r) * smoothstep(0.02, 0.25, d.y) * 1.3;
            float m = length(d - uMoon.xyz);
            vec3 face = normalize(cross(uMoon.xyz, vec3(0.0, 1.0, 0.0)));
            float u = dot(d, face), v = d.y - uMoon.y;
            float seas = 0.78 + 0.22 * sin(u * 460.0 + 1.0) * sin(v * 390.0 + u * 200.0);
            c = mix(c, vec3(1.15, 1.12, 1.02) * seas * 1.5, uMoon.w * smoothstep(0.0098, 0.0088, m));
            c += uMoon.w * vec3(0.10, 0.13, 0.2) * exp(-m * 16.0);
          }
          vec4 land = landAt(d);
          c = mix(c, land.rgb, land.a);
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
        }`,
    });
    this.dome = new THREE.Mesh(new THREE.IcosahedronGeometry(10, 3), material);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = 1; // after everything solid, so only the open sky is drawn
    this.object.add(this.dome);
  }

  /** What the paint and glass reflect: the same sky and ridge, over sunlit ground. */
  _mirror() {
    this.mirror = new THREE.Scene();
    const material = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: this.uniforms,
      vertexShader: 'varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec3 vD; ${SKY} ${this.place ? WALLS : PHOTOGRAPHS} uniform vec3 uFloor;
        void main() {
          vec3 d = normalize(vD);
          vec4 land = landAt(d);
          vec3 c = mix(min(skyAt(d), vec3(5.0)), min(land.rgb, vec3(3.0)), land.a);
          float patches = 0.86 + 0.28 * sin(d.x * 9.0 / max(0.15, -d.y)) * sin(d.z * 7.0 / max(0.15, -d.y));
          c = mix(c, uFloor * patches, smoothstep(-0.055, -0.085, d.y));
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    this.mirror.add(new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), material));
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
  }

  /** Direction to the sun at an hour, in the trail's frame. */
  sunAt(hour, out = new THREE.Vector3()) {
    const { lat, dec, turn } = this.path, h = (hour - 12) * 15 * RAD, a = lat * RAD, b = dec * RAD;
    const s = Math.sin(a) * Math.sin(b) + Math.cos(a) * Math.cos(b) * Math.cos(h);
    const from = Math.atan2(-Math.cos(b) * Math.sin(h), Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(h));
    const az = from + turn * RAD, c = Math.sqrt(1 - s * s);
    return out.set(c * Math.cos(az), s, c * Math.sin(az));
  }

  /** Height of the ridge toward a direction, in degrees. */
  ridgeAt(d) {
    if (this.place) return 0; // real ground hides the sun there
    const k = this.data.skyline, u = ((Math.atan2(d.z, d.x) / (2 * Math.PI) + 0.5 - TURN / 360) % 1) + 1;
    return k[Math.floor(u * k.length) % k.length];
  }

  /** Set the clock. Cheap enough to call every frame while the time changes. */
  set(hour) {
    this.hour = hour;
    const T = this.times, u = this.uniforms, last = T.length - 1;
    // The two photographs either side of this hour, or dusk or dawn mixed with moonlight.
    let a, b, mix;
    if (hour >= T[last].hour) [a, b, mix] = [last, -1, smooth(T[last].hour, DARK.from, hour)];
    else if (hour <= T[0].hour) [a, b, mix] = [0, -1, smooth(T[0].hour, DARK.to, hour)];
    else {
      a = T.findIndex((t, i) => hour < T[i + 1].hour);
      b = a + 1;
      mix = (hour - T[a].hour) / (T[b].hour - T[a].hour);
    }
    const night = b < 0;
    this.dark = night ? mix : 0;
    const sun = this.sunAt(hour, (this._sun ??= new THREE.Vector3()));
    const moon = this.sunAt(hour > 12 ? 14.5 + (hour - HOURS.night) * 0.7 : 15.6 + hour * 0.1, (this._moon ??= new THREE.Vector3()));
    u.uSunA.value.copy(sun);
    u.uSunB.value.copy(night ? moon : sun);
    u.uRow.value.set(a, night ? NIGHT : b);
    u.uSkyA.value.setScalar(1 - mix);
    night ? u.uSkyB.value.fromArray(MOON.sky).multiplyScalar(mix) : u.uSkyB.value.setScalar(mix);
    this.side = { a, b: night ? NIGHT : b, mix, night };
    this._show();

    // Direct light: the sun until the ridge hides it, then the moon once the sky is dark enough to notice it.
    const over = smooth(-0.35, 0.3, Math.asin(sun.y) / RAD - this.ridgeAt(sun));
    const edge = a === 0 || b === last; // sunrise and sunset: the ridge decides, not the photographs
    const sunny = night ? 0 : over * (edge ? Math.max(T[a].sun, T[b].sun) : T[a].sun + (T[b].sun - T[a].sun) * mix);
    const glow = MOON.light * smooth(0.55, 1, this.dark);
    if (glow > 0) {
      this.direction.copy(moon);
      this.colour.setRGB(...MOON.colour);
      this.strength = glow;
    } else {
      this.direction.copy(sun);
      // Never quite level, so shadows stay on the hill.
      if (this.direction.y < 0.035) this.direction.setY(0.035).normalize();
      const p = T[a].colour, q = T[b < 0 ? a : b].colour;
      this.colour.setRGB(p[0] + (q[0] - p[0]) * mix, p[1] + (q[1] - p[1]) * mix, p[2] + (q[2] - p[2]) * mix);
      this.strength = sunny;
    }
    u.uSun.value.set(sun.x, sun.y, sun.z, night ? 0 : smooth(-0.6, 0.2, Math.asin(sun.y) / RAD));
    u.uMoon.value.set(moon.x, moon.y, moon.z, this.dark);
    u.uSunColour.value.copy(this.colour);
    u.uStars.value = smooth(0.35, 1, this.dark);
    this._soften();
  }

  /** Put up the landscape photographs for the current time, fetching them if needed. */
  _show() {
    if (this.place) return;
    const { a, b, mix, night } = this.side, u = this.uniforms, next = clamp(b + (night ? 0 : 1), 0, this.times.length - 1);
    const N = this._land(next), A = this._land(a), B = this._land(b);
    const gain = (v, k, moonlit) => (moonlit ? v.fromArray(MOON.land).multiplyScalar(k) : v.setScalar(k));
    if (A.texture && B.texture) {
      u.uLandA.value = A.texture;
      u.uLandB.value = B.texture;
      gain(u.uGainA.value, 1 - mix, false);
      gain(u.uGainB.value, mix, night);
    } else if (A.texture || B.texture) {
      // One is still on its way: show the other on its own.
      u.uLandA.value = u.uLandB.value = (A.texture ? A : B).texture;
      gain(u.uGainA.value, 1 - (night ? mix : 0), false);
      gain(u.uGainB.value, night ? mix : 0, true);
    } else {
      // Neither is here yet, after a jump on the clock: hold on to the last one, at about the right brightness.
      gain(u.uGainA.value, 1 - (night ? mix : 0), false);
      gain(u.uGainB.value, night ? mix : 0, true);
    }
    // Let go of the ones used longest ago.
    for (const [k, old] of this.lands) {
      if (this.lands.size <= this.keep) break;
      const { texture } = old;
      if (!texture || old === A || old === B || old === N || texture === u.uLandA.value || texture === u.uLandB.value) continue;
      texture.dispose();
      this.lands.delete(k);
    }
  }

  _land(i) {
    let land = this.lands.get(i);
    if (land) this.lands.delete(i); // moves it to the back of the queue
    else {
      land = { texture: null };
      land.ready = loadTexture(this.renderer, `scene/sky/${this.times[i].id}.webp`, { wrap: true, most: this.lite ? 8192 : 16384, mip: true })
        .then((texture) => {
          if (!this.lands.has(i)) return texture.dispose();
          land.texture = texture;
          this._show();
        })
        .catch(() => this.lands.get(i) === land && this.lands.delete(i));
    }
    this.lands.set(i, land);
    return land;
  }

  /** Resolves once the landscape for the current time is up. */
  ready() {
    return this.place ? Promise.resolve() : Promise.all([this._land(this.side.a).ready, this._land(this.side.b).ready]);
  }

  /** The sky's colour in a direction, worked out here rather than on the graphics card. */
  _skyTo(x, y, z, out) {
    const { uSunA, uSunB, uSkyA, uSkyB, uRow } = this.uniforms;
    out[0] = out[1] = out[2] = 0;
    const el = Math.sqrt(Math.asin(clamp(y, 0, 1)) / (Math.PI / 2)) * (NV - 1), j = Math.min(NV - 2, el | 0), fy = el - j;
    for (const [s, k, row] of [[uSunA.value, uSkyA.value, uRow.value.x], [uSunB.value, uSkyB.value, uRow.value.y]]) {
      if (k.x + k.z < 1e-5) continue;
      const g = Math.sqrt(Math.acos(clamp(x * s.x + y * s.y + z * s.z, -1, 1)) / Math.PI) * (NU - 1), i = Math.min(NU - 2, g | 0), fx = g - i;
      const t = this.tables[row], o = (j * NU + i) * 3, gain = [k.x, k.y, k.z];
      for (let c = 0; c < 3; c++) {
        const v = (t[o + c] * (1 - fx) + t[o + 3 + c] * fx) * (1 - fy) + (t[o + NU * 3 + c] * (1 - fx) + t[o + NU * 3 + 3 + c] * fx) * fy;
        out[c] += Math.min(6, v) * gain[c];
      }
    }
    return out;
  }

  /** Soft light from every side, as nine spherical harmonics. */
  _soften() {
    const sh = this.sh, N = 220, dw = (4 * Math.PI) / N, c = [0, 0, 0], sky = [0, 0, 0], { a, b, mix, night } = this.side;
    for (const v of sh) v.set(0, 0, 0);
    const land = (i, az, r, k) => {
      const l = this.times[i].land, q = Math.floor(((((az / 360) % 1) + 1) % 1) * 32) % 32, o = (r * 32 + q) * 3;
      const g = k ?? [1, 1, 1];
      return [l[o] * g[0], l[o + 1] * g[1], l[o + 2] * g[2]];
    };
    const haze = [0, 0, 0];
    let hazed = 0;
    const add = (x, y, z) => {
      const basis = [0.282095, 0.488603 * y, 0.488603 * z, 0.488603 * x, 1.092548 * x * y, 1.092548 * y * z, 0.315392 * (3 * z * z - 1), 1.092548 * x * z, 0.546274 * (x * x - y * y)];
      for (let k = 0; k < 9; k++) {
        const w = basis[k] * dw;
        sh[k].x += c[0] * w;
        sh[k].y += c[1] * w;
        sh[k].z += c[2] * w;
      }
    };
    const dirs = [];
    for (let i = 0; i < N; i++) {
      const y = 1 - (2 * (i + 0.5)) / N, r = Math.sqrt(1 - y * y), t = i * 2.399963;
      dirs.push([Math.cos(t) * r, y, Math.sin(t) * r]);
    }
    for (const [x, y, z] of dirs) {
      if (y < 0) break; // they run from the top down
      const el = Math.asin(y) / RAD;
      if (el < this.ridgeAt({ x, z })) {
        const az = Math.atan2(z, x) / RAD + 180 - TURN, r = el > 4.5 ? 0 : 1;
        const p = land(a, az, r), q = land(b, az, r, night ? MOON.land : null);
        for (let k = 0; k < 3; k++) c[k] = p[k] * (1 - mix) + q[k] * mix;
      } else {
        this._skyTo(x, y, z, c);
        if (el < 22) {
          for (let k = 0; k < 3; k++) haze[k] += c[k];
          hazed++;
        }
      }
      for (let k = 0; k < 3; k++) sky[k] += c[k] * y * dw;
      add(x, y, z);
    }
    // Sunlight and sky coming back up off the ground.
    const lit = this.strength * Math.max(0, this.direction.y), col = [this.colour.r, this.colour.g, this.colour.b];
    const floor = (this.place?.ground ?? EARTH).map((e, k) => (e * (lit * col[k] + sky[k])) / Math.PI);
    this.uniforms.uFloor.value.fromArray(floor);
    for (const [x, y, z] of dirs) {
      if (y >= 0) continue;
      for (let k = 0; k < 3; k++) c[k] = floor[k];
      add(x, y, z);
    }
    // Haze between here and the rim takes the sky's colour, but is no brighter than the ground it hangs over.
    const luma = (v) => 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2], dim = Math.min(1, (1.6 * luma(floor) * hazed) / (luma(haze) + 1e-6));
    this.haze.setRGB(...haze.map((v) => (v * dim) / Math.max(1, hazed)));
    this.level = luma(sky);
    if (this.place) {
      // Rock walls: some of them in the sun, all of them under about half the sky.
      const { rock } = this.place, u = this.uniforms;
      u.uWallSun.value.fromArray(rock.map((v, k) => (v * this.strength * col[k]) / Math.PI));
      u.uWallSky.value.fromArray(rock.map((v, k) => (v * 0.6 * sky[k]) / Math.PI));
      this.bounce.fromArray(rock.map((v, k) => v * (0.45 * this.strength * col[k] + 0.5 * sky[k])));
      // Rock lit by rock lit by rock: more light finds its way into the shade than off a hilltop.
      for (const v of sh) v.multiplyScalar(1.45);
    }
    // A camera opens up as the light fades, though not all the way, so evening still looks like evening.
    this.exposure = clamp(0.95 * (4.4 / (this.strength * Math.max(0.22, this.direction.y) + this.level)) ** 0.4, 0.9, 2.3);
  }

  /** Reflections for the current time. The caller hands the texture to the scene. */
  reflect() {
    const was = this._mirrorTarget;
    this._mirrorTarget = this.pmrem.fromScene(this.mirror, 0, 0.1, 100, { size: this.lite ? 128 : 256 });
    was?.dispose();
    return this._mirrorTarget.texture;
  }

  dispose() {
    const u = this.uniforms;
    for (const { texture } of this.lands.values()) texture?.dispose();
    this.lands.clear(); // those still on their way are let go when they arrive
    for (const t of [u.uTable.value, u.uRidge.value, u.uLandA.value, this.walls, this._mirrorTarget, this.pmrem, this.dome.material, this.dome.geometry]) t?.dispose();
    for (const m of this.mirror.children) [m.material, m.geometry].forEach((x) => x.dispose());
  }
}

/** Closer to moonlight than to the last or first light of the day. */
export const isNight = (hour) => hour > 18.6 || hour < 5.5;

/** Dark enough to want headlights. */
export const isDim = (hour) => hour > 18.3 || hour < 5.7;

/** 16.5 as "4:30 pm". */
export function clock(hour) {
  const m = Math.round((hour * 60) / 5) * 5, h = Math.floor(m / 60) % 24;
  return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}
