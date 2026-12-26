// Draws the creek of creek.js: its water, and how wet the ground is wherever it or the tires have wetted it.
import * as THREE from 'three';
import { CELL, STEP } from './creek.js';

/** GLSL for anything on the ground: how wet it is here, and how much of a creek bed. Then what a film of water on it mirrors. */
export const WET = {
  pars: `
    uniform sampler2D uWet;
    uniform vec4 uWetAt;
    vec2 wetHere(vec2 p) {
      vec2 uv = (p - uWetAt.xy) * uWetAt.zw;
      return all(greaterThan(uv, vec2(0.0))) && all(lessThan(uv, vec2(1.0))) ? texture2D(uWet, uv).rg : vec2(0.0);
    }`,
  after: `
    if (wet > 0.02) {
      vec3 seen = geometryViewDir, halfway = normalize(seen + sunFrom);
      float edge = 0.02 + 0.98 * pow(1.0 - saturate(dot(normal, seen)), 5.0);
      vec3 film = 3.2 * sunHere * pow(saturate(dot(normal, halfway)), 90.0) * edge;
      film += 0.6 * softLight(inverseTransformDirection(reflect(-seen, normal), viewMatrix)) * RECIPROCAL_PI * sky * edge;
      reflectedLight.directDiffuse += film * smoothstep(0.1, 0.8, wet);
    }`,
};

const WATER = {
  vertexPars: 'attribute vec4 run; varying vec4 vRun;',
  vertex: 'vRun = run;',
  pars: `
    varying vec4 vRun; // metres deep, the current along +X and +Z, how much of the creek is left
    uniform sampler2D uNoise;
    uniform float uTime;
    uniform vec4 uWheels[4]; // where a wheel stands in it, and how hard it stirs
    float cover = 0.0, foam = 0.0;
    float swell(vec2 p) {
      vec4 a = texture2D(uNoise, p * 0.31), b = texture2D(uNoise, p.yx * 0.83 + 0.4);
      return 0.5 * a.g + 0.3 * a.b + 0.2 * b.b;
    }
    /** The ripples drift with the current. Two copies take turns to start afresh, so they never stretch. */
    vec3 ripples(vec2 p, vec2 flow) {
      vec3 sum = vec3(0.0);
      const float e = 0.03;
      for (int k = 0; k < 2; k++) {
        float t = fract(uTime * 0.4 + 0.5 * float(k)), share = 1.0 - abs(2.0 * t - 1.0);
        vec2 q = p - flow * (t - 0.5) * 2.5 + 0.37 * float(k) + vec2(0.0, 0.04 * uTime);
        float h = swell(q);
        sum += share * vec3(swell(q + vec2(e, 0.0)) - h, swell(q + vec2(0.0, e)) - h, h);
      }
      return vec3(sum.xy / e, sum.z);
    }`,
  colour: `
    vec2 p = vWorld.xz, flow = vRun.yz;
    float deep = max(vRun.x, 0.0), fast = length(flow);
    vec3 wave = ripples(p, flow);
    vec2 bend = wave.xy * (0.016 + 0.05 * fast);
    float speck = texture2D(uNoise, p * 1.7 + 0.2 * wave.xy).b * 0.55 + wave.z * 0.6;
    float froth = 0.0; // round the wheels
    for (int i = 0; i < 4; i++) {
      vec4 w = uWheels[i];
      if (w.z < 0.01) continue;
      vec2 d = p - w.xy;
      float r = length(d) + 0.001;
      bend += d / r * 0.34 * w.z * sin(r * 21.0 - uTime * 15.0) * exp(-1.5 * r) * smoothstep(0.1, 0.4, r);
      froth += min(1.0, 1.6 * w.z) * exp(-2.7 * max(0.0, r - 0.4));
    }
    float lace = 0.5 * texture2D(uNoise, p * 0.8 + 0.3 * wave.xy).g + 0.5 * texture2D(uNoise, p * 1.4 - 0.05 * uTime).b, gaps = 0.68 - 0.3 * min(1.0, froth);
    foam += smoothstep(gaps, gaps + 0.22, lace) * smoothstep(0.02, 0.3, froth);
    // Quick, shallow water breaks white, and a thin line of it lies along the banks.
    foam += 0.65 * smoothstep(0.45, 1.0, fast) * smoothstep(0.55, 0.74, speck);
    foam = clamp(foam, 0.0, 0.85) * smoothstep(0.0, 0.05, deep);
    cover = (1.0 - exp(-2.9 * deep)) * vRun.w;
    vec3 murk = mix(vec3(0.115, 0.1, 0.062), vec3(0.045, 0.062, 0.045), smoothstep(0.05, 0.4, deep));
    diffuseColor.rgb = mix(murk * cover, vec3(0.62, 0.65, 0.65), foam * vRun.w);
    cover = mix(cover, 1.0, foam * vRun.w);`,
  // Seen from low down only the near side of a ripple shows. Flatten them there, or they would mirror the ground.
  normal: `
    float low = saturate(4.0 * normalize(cameraPosition - vWorld).y);
    normal = normalize((viewMatrix * vec4(normalize(vec3(-bend.x * low, 1.0, -bend.y * low)), 0.0)).xyz);`,
  // What it mirrors hides what lies below it. At the very edge there is nothing to mirror with.
  after: `
    { float rim = smoothstep(0.0, 0.025, deep) * vRun.w, mirrored = 0.02 + 0.98 * pow(1.0 - saturate(dot(normal, geometryViewDir)), 5.0);
      reflectedLight.directSpecular *= rim * (1.0 - foam);
      reflectedLight.indirectSpecular *= rim * (1.0 - foam);
      diffuseColor.a = cover + (1.0 - cover) * mirrored * rim; }`,
};

export class CreekView {
  constructor(terrain, outdoors, noise, { lite = false } = {}) {
    const creek = (this.creek = terrain.creek);
    this.outdoors = outdoors;
    this.object = new THREE.Group();
    this._wetness(terrain);
    this.wheels = [0, 1, 2, 3].map(() => new THREE.Vector4());
    const { nx, nz, level, depth, flow, box, points } = creek, position = [], run = [], index = [], known = new Int32Array(nx * nz).fill(-1), end = points.at(-1).x;
    const corner = (i, j) => {
      const k = j * nx + i;
      if (known[k] < 0) {
        known[k] = position.length / 3;
        const x = box.x0 + i * STEP, z = box.z0 + j * STEP;
        position.push(x, level[k], z);
        run.push(depth[k], flow[k * 2], flow[k * 2 + 1], Math.min(1, Math.max(0, (end - x) / 8)));
      }
      return known[k];
    };
    for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const four = [[i, j], [i, j + 1], [i + 1, j], [i + 1, j + 1]], k = four.map(([a, b]) => b * nx + a);
      if (k.some((n) => level[n] === -Infinity) || k.every((n) => depth[n] < -0.02)) continue;
      const [a, b, c, d] = four.map(([p, q]) => corner(p, q));
      index.push(a, b, c, c, b, d);
    }
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(position, 3)).setAttribute('run', new THREE.Float32BufferAttribute(run, 4));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(position.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setIndex(index);
    // Its colour is weighed by how much it covers in the shader itself, so that its shine stays whole where it is clear.
    const material = new THREE.MeshStandardMaterial({ metalness: 0, roughness: lite ? 0.14 : 0.09, transparent: true, depthWrite: false, premultipliedAlpha: true });
    outdoors.light(material, { ...WATER, uniforms: { uNoise: { value: noise.tex }, uWheels: { value: this.wheels } }, key: 'creek' });
    const light = material.onBeforeCompile;
    material.onBeforeCompile = (shader) => {
      light(shader);
      shader.fragmentShader = shader.fragmentShader.replace('#include <premultiplied_alpha_fragment>', '');
    };
    const mesh = new THREE.Mesh(g, material);
    mesh.matrixAutoUpdate = false;
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    this.object.add(mesh);
  }

  /** The map of wet ground: red is how wet. Green is up to a half in the bed of the creek, and 1 on the bare rock behind the ford. */
  _wetness(terrain) {
    const { creek, outdoors } = this, { w, h, land } = creek;
    this.data = new Uint8Array(w * h * 2);
    for (let j = 0, k = 1; j < h; j++) for (let i = 0; i < w; i++, k += 2) {
      const x = land.x0 + (i + 0.5) * CELL, z = land.z0 + (j + 0.5) * CELL;
      if (terrain.onSlab(x, z)) this.data[k] = 255;
      else if (creek.damp[j * w + i]) this.data[k] = 120 * Math.min(1, Math.max(0, (creek.level[creek._at(x, z)] - terrain.ground(x, z) + 0.05) / 0.1));
    }
    const make = () => {
      const t = new THREE.DataTexture(this.data, w, h, THREE.RGFormat);
      t.magFilter = t.minFilter = THREE.LinearFilter;
      t.unpackAlignment = 1;
      return t;
    };
    // The second one is never drawn from: it hands over the parts that have changed.
    this.picture = make();
    this.source = make();
    this.picture.needsUpdate = true;
    creek.fresh = [[0, 0, w, h]];
    outdoors.uniforms.uWet.value = this.picture;
    outdoors.uniforms.uWetAt.value.set(land.x0, land.z0, 1 / (w * CELL), 1 / (h * CELL));
  }

  /** `sim` is the Jeep. */
  stir(sim, dt) {
    sim.wheels.forEach((w, i) => {
      const goal = w.deep ? Math.min(1, 0.12 * Math.hypot(sim.v[0], sim.v[2]) + 0.1 * w.slipSpeed + 0.09 * Math.abs(w.spin) * w.radius) * Math.min(1, w.deep / 0.15) : 0, at = this.wheels[i];
      at.set(w.centre[0], w.centre[2], at.z + (goal - at.z) * (1 - Math.exp(-dt * 5)), 0);
    });
  }

  /** Hand the new parts of the map to the graphics card. */
  update() {
    const { creek, data, picture, source, outdoors } = this, { fresh, wet, w } = creek;
    if (!fresh.length) return;
    const box = [1e9, 1e9, 0, 0];
    for (const [x, y, a, b] of fresh) Object.assign(box, [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x + a), Math.max(box[3], y + b)]);
    const [x0, y0, x1, y1] = box;
    for (let j = y0; j < y1; j++) for (let k = j * w + x0; k < j * w + x1; k++) data[k * 2] = wet[k];
    outdoors.renderer.copyTextureToTexture(source, picture, new THREE.Box2(new THREE.Vector2(x0, y0), new THREE.Vector2(x1, y1)), new THREE.Vector2(x0, y0));
    creek.fresh = [];
  }

  dispose() {
    this.picture.dispose();
    this.source.dispose();
  }
}
