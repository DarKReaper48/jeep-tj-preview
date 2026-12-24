// Everything you see that is not the Jeep: the trail board, rocks, logs, ramp, trees, grass,
// drums and cones, the studio backdrop and the light.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GRID, HALF_X, HALF_Z, NX, NZ, START, edgeDistance, noise2, noise3, rng } from './terrain.js';
import { KINDS } from './props.js';

const FLOOR = -2.9;
const SUN = new THREE.Vector3(-0.42, 0.78, 0.52).normalize();
const MOON = new THREE.Vector3(-0.5, 0.72, 0.42).normalize();

const lin = (hex) => {
  const c = new THREE.Color(hex);
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
};

/** Tileable noise: four octaves in four channels. */
function noiseTexture(size = 256) {
  const data = new Uint8Array(size * size * 4);
  const r = rng(9);
  for (let c = 0; c < 4; c++) {
    const cells = [8, 16, 32, 96][c];
    const g = Float32Array.from({ length: cells * cells }, () => r());
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = (x / size) * cells, v = (y / size) * cells;
        const i = u | 0, j = v | 0, a = u - i, b = v - j;
        const s = a * a * (3 - 2 * a), t = b * b * (3 - 2 * b);
        const at = (p, q) => g[((j + q) % cells) * cells + ((i + p) % cells)];
        const n = (at(0, 0) * (1 - s) + at(1, 0) * s) * (1 - t) + (at(0, 1) * (1 - s) + at(1, 1) * s) * t;
        data[(y * size + x) * 4 + c] = n * 255;
      }
    }
  }
  const tex = new THREE.DataTexture(data, size, size);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Where the trail, its wheel ruts and the gravel yard are: R trail, G ruts, B gravel. */
function trailMap(terrain) {
  const W = 1024, H = Math.round((W * HALF_Z) / HALF_X), s = W / (2 * HALF_X);
  const near = new Float32Array(W * H).fill(9);
  const P = terrain.loop.points, reach = 3.2;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz;
    const x0 = Math.max(0, ((a[0] - reach + HALF_X) * s) | 0), x1 = Math.min(W - 1, ((a[0] + reach + HALF_X) * s) | 0);
    const y0 = Math.max(0, ((a[1] - reach + HALF_Z) * s) | 0), y1 = Math.min(H - 1, ((a[1] + reach + HALF_Z) * s) | 0);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const px = x / s - HALF_X - a[0], pz = y / s - HALF_Z - a[1];
        const t = Math.min(1, Math.max(0, (px * dx + pz * dz) / l2));
        const d = Math.hypot(px - t * dx, pz - t * dz);
        const k = y * W + x;
        if (d < near[k]) near[k] = d;
      }
    }
  }
  const data = new Uint8Array(W * H * 4);
  const sm = (a, b, v) => {
    const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const wx = x / s - HALF_X, wz = y / s - HALF_Z, k = y * W + x;
      const d = near[k] + 0.25 * noise2(wx * 0.8, wz * 0.8);
      const yard = Math.hypot((wx - 0.4) * 0.74, wz - 0.3) + 1.3 * noise2(wx * 0.22 + 4, wz * 0.22);
      data[k * 4] = 255 * (1 - sm(1.35, 2.35, d));
      data[k * 4 + 1] = 255 * Math.exp(-(((Math.abs(d) - 0.88) / 0.26) ** 2));
      data[k * 4 + 2] = 255 * (1 - sm(6.6, 9, yard));
      data[k * 4 + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, W, H);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return { tex, at: (x, z) => {
    const i = Math.min(W - 1, Math.max(0, ((x + HALF_X) * s) | 0)), j = Math.min(H - 1, Math.max(0, ((z + HALF_Z) * s) | 0));
    return [data[(j * W + i) * 4] / 255, data[(j * W + i) * 4 + 1] / 255, data[(j * W + i) * 4 + 2] / 255];
  } };
}

export class Scenery {
  constructor(terrain, props, { lite = false } = {}) {
    this.terrain = terrain;
    this.props = props;
    this.lite = lite;
    this.object = new THREE.Group();
    this.shared = {
      uNoise: { value: noiseTexture() },
      uShade: { value: null },
      uJeep: { value: new THREE.Matrix4() },
      uUnder: { value: 1 },
      uTime: { value: 0 },
    };
    this.trail = trailMap(terrain);
    this._light();
    this._backdrop();
    this._ground();
    this._skirt();
    this._objects();
    this._trees();
    this._grass();
    this._loose();
    this._dust();
  }

  /** Shared ground shading: baked sun and sky visibility, and the dark patch under the Jeep. */
  _shaded(material, colour, { roughness = '' } = {}) {
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.shared, { uTrail: { value: this.trail.tex } });
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vW; varying vec3 vWN;')
        .replace('#include <project_vertex>', `#include <project_vertex>
          vec4 wp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            wp = instanceMatrix * wp;
          #endif
          vW = (modelMatrix * wp).xyz; vWN = normal;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vW; varying vec3 vWN;
          uniform sampler2D uNoise, uShade, uTrail; uniform mat4 uJeep; uniform float uUnder;
          vec2 board() { return vec2(vW.x / ${(2 * HALF_X).toFixed(1)} + 0.5, vW.z / ${(2 * HALF_Z).toFixed(1)} + 0.5); }
          float underJeep() {
            vec3 q = (uJeep * vec4(vW, 1.0)).xyz;
            vec2 d = max(abs(q.xz - vec2(1.25, 0.0)) - vec2(1.75, 0.55), 0.0);
            float r = length(d) / 0.75;
            return 1.0 - 0.72 * uUnder * exp(-r * r * 1.4) * smoothstep(1.4, 0.1, q.y) * smoothstep(-1.6, -0.2, q.y);
          }`)
        .replace('#include <map_fragment>', colour)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + roughness)
        .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace(
          'getDirectionalLightInfo( directionalLight, directLight );',
          'getDirectionalLightInfo( directionalLight, directLight ); directLight.color *= bakedSun;'))
        .replace('void main() {', 'void main() {\n vec4 shade = texture2D(uShade, vec2(board().x, 1.0 - board().y)); float bakedSun = shade.r; float sky = shade.g * underJeep();')
        .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= sky; reflectedLight.indirectSpecular *= sky * sky;');
    };
    return material;
  }

  _light() {
    this.sun = new THREE.DirectionalLight(0xfff1dc, 3.1);
    this.sun.castShadow = true;
    const s = this.sun.shadow;
    s.mapSize.set(this.lite ? 1024 : 2048, this.lite ? 1024 : 2048);
    s.camera.left = s.camera.bottom = -5.2;
    s.camera.right = s.camera.top = 5.2;
    s.camera.near = 1;
    s.camera.far = 40;
    s.bias = -0.0004;
    s.normalBias = 0.018;
    s.radius = 3;
    this.fill = new THREE.HemisphereLight(0xeaf1f5, 0x8a7860, 0.5);
    this.object.add(this.sun, this.sun.target, this.fill);
    this.direction = SUN.clone();
  }

  /** A seamless studio cove in the colour of the sky. */
  _backdrop() {
    const mat = (this.cove = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        top: { value: new THREE.Color(0x4f9fd8) }, mid: { value: new THREE.Color(0xa9d4ee) },
        low: { value: new THREE.Color(0xcfe7f4) }, night: { value: 0 },
      },
      vertexShader: 'varying vec3 vD; void main() { vD = position; vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }',
      fragmentShader: `varying vec3 vD; uniform vec3 top, mid, low; uniform float night;
        float hash(vec3 p) { p = fract(p * 0.3183 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        void main() {
          vec3 d = normalize(vD);
          vec3 c = mix(low, mid, smoothstep(-0.32, 0.06, d.y));
          c = mix(c, top, smoothstep(0.02, 0.75, d.y));
          if (night > 0.01 && d.y > 0.0) {
            vec3 g = floor(d * 190.0); float s = hash(g);
            float r = length(fract(d * 190.0) - 0.5);
            c += night * smoothstep(0.9975, 1.0, s) * smoothstep(0.5, 0.1, r) * smoothstep(0.02, 0.3, d.y) * 0.9;
          }
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    mat.toneMapped = false;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(200, 32, 24), mat);
    dome.renderOrder = -10;
    dome.frustumCulled = false;
    this.object.add(dome);
    // Soft shadow of the board on the studio floor.
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(260, 220), new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { ink: { value: new THREE.Color(0x2c6188) }, amount: { value: 0.5 } },
      vertexShader: 'varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec2 vP; uniform vec3 ink; uniform float amount;
        void main() { vec2 q = abs(vP - vec2(4.0, -3.0)) - vec2(${HALF_X - 5}.0, ${HALF_Z - 5}.0);
          float d = length(max(q, 0.0)); gl_FragColor = vec4(ink, amount * exp(-pow(d / 9.0, 1.3)));
          #include <colorspace_fragment>
        }`,
    }));
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = FLOOR;
    this.floor.renderOrder = -9;
    this.object.add(this.floor);
  }

  _ground() {
    const t = this.terrain;
    const position = new Float32Array(NX * NZ * 3), normal = new Float32Array(NX * NZ * 3);
    const g = t.grid;
    for (let j = 0; j < NZ; j++) {
      for (let i = 0; i < NX; i++) {
        const k = j * NX + i;
        position.set([i * GRID - HALF_X, g[k], j * GRID - HALF_Z], k * 3);
        const dx = (g[k + (i < NX - 1 ? 1 : 0)] - g[k - (i > 0 ? 1 : 0)]) / (GRID * (i > 0 && i < NX - 1 ? 2 : 1));
        const dz = (g[k + (j < NZ - 1 ? NX : 0)] - g[k - (j > 0 ? NX : 0)]) / (GRID * (j > 0 && j < NZ - 1 ? 2 : 1));
        const l = 1 / Math.hypot(dx, 1, dz);
        normal.set([-dx * l, l, -dz * l], k * 3);
      }
    }
    const index = [];
    for (let j = 0; j < NZ - 1; j++) {
      for (let i = 0; i < NX - 1; i++) {
        const x = (i + 0.5) * GRID - HALF_X, z = (j + 0.5) * GRID - HALF_Z;
        if (edgeDistance(x, z) > GRID) continue;
        const k = j * NX + i;
        index.push(k, k + NX, k + 1, k + 1, k + NX, k + NX + 1);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    geo.setIndex(index);
    const mat = this._shaded(new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 }), `
      vec2 q = abs(vW.xz) - vec2(${(HALF_X - 6).toFixed(1)}, ${(HALF_Z - 6).toFixed(1)});
      if (length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) > 6.0) discard;
      vec3 trail = texture2D(uTrail, board()).rgb;
      float n1 = texture2D(uNoise, vW.xz * 0.021).r, n2 = texture2D(uNoise, vW.xz * 0.067 + 0.3).g;
      float n3 = texture2D(uNoise, vW.xz * 0.19).b, n4 = texture2D(uNoise, vW.xz * 0.41 + 0.6).a, n5 = texture2D(uNoise, vW.zx * 0.83).a;
      float grit = n4 * 0.55 + n5 * 0.45;
      vec3 grass = mix(${lin(0x66803a)}, ${lin(0x93a24a)}, smoothstep(0.25, 0.75, n1 * 0.6 + n2 * 0.4));
      grass = mix(grass, ${lin(0xb9a660)}, 0.55 * smoothstep(0.52, 0.8, n2 * 0.5 + n3 * 0.5));
      grass *= 0.62 + 0.72 * grit;
      vec3 dirt = mix(${lin(0x86694b)}, ${lin(0xb0926b)}, n2 * 0.5 + n3 * 0.5) * (0.72 + 0.5 * grit);
      vec3 rut = ${lin(0x6d553d)} * (0.78 + 0.42 * grit);
      float peb = texture2D(uNoise, vW.xz * 1.37).a * 0.5 + texture2D(uNoise, vW.zx * 2.9 + 0.2).a * 0.5;
      vec3 gravel = mix(${lin(0x9a9384)}, ${lin(0xb8b09f)}, n2 * 0.6 + n3 * 0.4) * (0.7 + 0.55 * peb);
      float steep = smoothstep(0.93, 0.8, normalize(vWN).y);
      float bare = clamp(max(trail.r, steep * 0.9) + (n3 - 0.5) * 0.7 * step(0.02, trail.r + steep), 0.0, 1.0);
      vec3 col = mix(grass, dirt, smoothstep(0.35, 0.62, bare));
      col = mix(col, gravel, smoothstep(0.38, 0.62, trail.b + (n3 - 0.5) * 0.5));
      // The crown between the wheel tracks keeps a little grass.
      col = mix(col, grass, 0.55 * smoothstep(0.55, 0.8, n3 * 0.6 + n4 * 0.4) * trail.r * (1.0 - trail.g) * (1.0 - trail.b));
      col = mix(col, rut, 0.75 * trail.g * trail.r * (1.0 - 0.7 * trail.b));
      diffuseColor.rgb = col;`, { roughness: 'roughnessFactor = mix(0.98, 0.8, trail.g * trail.r);' });
    this.groundMesh = new THREE.Mesh(geo, mat);
    this.groundMesh.receiveShadow = true;
    this.object.add(this.groundMesh);
  }

  /** The cut edge of the board, with its layers of earth, on a dark plinth. */
  _skirt() {
    const ring = [];
    const c = 6, hx = HALF_X - c, hz = HALF_Z - c;
    const corner = (cx, cz, a0) => {
      for (let i = 0; i <= 12; i++) {
        const a = a0 + (i / 12) * (Math.PI / 2);
        ring.push([cx + c * Math.cos(a), cz + c * Math.sin(a), Math.cos(a), Math.sin(a)]);
      }
    };
    const run = (x0, z0, x1, z1, nx, nz) => {
      const n = Math.round(Math.hypot(x1 - x0, z1 - z0) / 0.4);
      for (let i = 1; i < n; i++) ring.push([x0 + ((x1 - x0) * i) / n, z0 + ((z1 - z0) * i) / n, nx, nz]);
    };
    corner(hx, hz, 0);
    run(hx, HALF_Z, -hx, HALF_Z, 0, 1);
    corner(-hx, hz, Math.PI / 2);
    run(-HALF_X, hz, -HALF_X, -hz, -1, 0);
    corner(-hx, -hz, Math.PI);
    run(-hx, -HALF_Z, hx, -HALF_Z, 0, -1);
    corner(hx, -hz, Math.PI * 1.5);
    run(HALF_X, -hz, HALF_X, hz, 1, 0);
    const wall = (top, bottom, out) => {
      const p = [], n = [], idx = [];
      ring.forEach(([x, z, nx, nz]) => {
        p.push(x + nx * out, top(x, z), z + nz * out, x + nx * out, bottom, z + nz * out);
        n.push(nx, 0, nz, nx, 0, nz);
      });
      const m = ring.length;
      for (let i = 0; i < m; i++) {
        const a = i * 2, b = ((i + 1) % m) * 2;
        idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
      g.setIndex(idx);
      return g;
    };
    const earth = new THREE.MeshStandardMaterial({ roughness: 1, side: THREE.DoubleSide });
    earth.onBeforeCompile = (s) => {
      s.uniforms.uNoise = this.shared.uNoise;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = position;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; uniform sampler2D uNoise;')
        .replace('#include <map_fragment>', `
          float u = vW.x + vW.z;
          float w = texture2D(uNoise, vec2(u * 0.012, 0.3)).g * 0.5 + texture2D(uNoise, vec2(u * 0.05, 0.7)).g * 0.2;
          float y = vW.y + w;
          float g = texture2D(uNoise, vec2(u * 0.35, vW.y * 0.5)).a;
          float st = texture2D(uNoise, vec2(u * 0.02, vW.y * 0.9)).b;
          vec3 c = ${lin(0x4b3a29)};
          c = mix(${lin(0x9b7a52)}, c, smoothstep(-0.12, 0.05, y));
          c = mix(${lin(0xb79c74)}, c, smoothstep(-0.92, -0.8, y));
          c = mix(${lin(0x8f8a80)}, c, smoothstep(-1.62, -1.5, y));
          diffuseColor.rgb = c * (0.68 + 0.4 * g + 0.25 * st);`);
    };
    const side = new THREE.Mesh(wall((x, z) => this.terrain.ground(x * 0.9999, z * 0.9999), FLOOR + 0.5, 0), earth);
    this.object.add(side);
    const wood = new THREE.MeshStandardMaterial({ color: 0x23211f, roughness: 0.5 });
    const plinth = new THREE.Mesh(wall(() => FLOOR + 0.62, FLOOR, 0.35), wood);
    this.object.add(plinth);
    const lip = [];
    const li = [];
    ring.forEach(([x, z, nx, nz]) => lip.push(x, FLOOR + 0.62, z, x + nx * 0.35, FLOOR + 0.62, z + nz * 0.35));
    for (let i = 0; i < ring.length; i++) {
      const a = i * 2, b = ((i + 1) % ring.length) * 2;
      li.push(a, b, a + 1, b, b + 1, a + 1);
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(lip, 3));
    lg.setIndex(li);
    lg.computeVertexNormals();
    wood.side = THREE.DoubleSide;
    this.object.add(new THREE.Mesh(lg, wood));
  }

  _objects() {
    const rocks = [], logs = [], cuts = [];
    this.casters = [];
    for (const o of this.terrain.objects) {
      if (o.kind === 'rock' || o.kind === 'ledge') {
        const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
        g.deleteAttribute('uv');
        const smoothed = smoothNormals(g);
        const tint = new Float32Array(smoothed.attributes.position.count).fill(o.tint ?? 0.5);
        smoothed.setAttribute('tint', new THREE.BufferAttribute(tint, 1));
        rocks.push(smoothed);
      } else if (o.kind === 'log') {
        logs.push(o);
      } else if (o.kind === 'ramp') this._ramp(o.ramp);
    }
    const stone = this._shaded(new THREE.MeshStandardMaterial({ roughness: 0.86 }), `
      vec3 an = abs(normalize(vWN)) + 0.001;
      vec2 uvA = an.y > max(an.x, an.z) ? vW.xz : (an.x > an.z ? vW.zy : vW.xy);
      float a = texture2D(uNoise, uvA * 0.12).g, b = texture2D(uNoise, uvA * 0.33 + 0.2).b, c1 = texture2D(uNoise, uvA * 0.9).a, c2 = texture2D(uNoise, uvA * 1.9 + 0.4).a;
      vec3 col = mix(${lin(0x8c8580)}, ${lin(0xb5a59a)}, smoothstep(0.3, 0.7, a * 0.5 + vTint * 0.5));
      col = mix(col, ${lin(0x5f5b58)}, 0.55 * smoothstep(0.6, 0.78, b));
      col *= 0.7 + 0.32 * c1 + 0.3 * c2;
      col = mix(col, ${lin(0xa7a86a)}, 0.5 * smoothstep(0.62, 0.74, a * 0.45 + b * 0.55) * smoothstep(0.35, 0.8, vWN.y));
      diffuseColor.rgb = col;`);
    const base = stone.onBeforeCompile;
    stone.onBeforeCompile = (s) => {
      base(s);
      s.vertexShader = 'attribute float tint; varying float vTint;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvTint = tint;');
      s.fragmentShader = 'varying float vTint;\n' + s.fragmentShader;
    };
    this.rocks = new THREE.Mesh(mergeGeometries(rocks), stone);
    this.rocks.receiveShadow = true;
    this.object.add(this.rocks);
    this.casters.push(this.rocks);

    const bark = this._shaded(new THREE.MeshStandardMaterial({ roughness: 0.95 }), `
      float a = texture2D(uNoise, vec2(vW.x * 0.16, (vW.y + vW.z) * 1.1)).a, b = texture2D(uNoise, vec2(vW.x * 0.05, (vW.y - vW.z) * 0.8)).b;
      diffuseColor.rgb = mix(${lin(0x4a3829)}, ${lin(0x8b7259)}, a * 0.6 + b * 0.4);`);
    const cut = new THREE.MeshStandardMaterial({ color: 0xc9a877, roughness: 0.9 });
    for (const o of logs) {
      const m = new THREE.Mesh(o.geometry, [bark, cut, cut]);
      m.receiveShadow = true;
      this.object.add(m);
      this.casters.push(m);
    }
  }

  /** Plank deck on a steel frame, matching the solid wedge the tires feel. */
  _ramp({ x, z, length, width, angle, rise, y }) {
    const g = new THREE.Group();
    const steel = new THREE.MeshStandardMaterial({ color: 0xe0522b, roughness: 0.5, metalness: 0.1 });
    const deck = new THREE.MeshStandardMaterial({ color: 0xc7a878, roughness: 0.85 });
    const run = length / Math.cos(angle);
    const planks = [], frame = [];
    const n = 24;
    for (let i = 0; i < n; i++) {
      const b = new THREE.BoxGeometry(run / n - 0.016, 0.045, width);
      const s = (i + 0.5) / n;
      b.rotateZ(-angle);
      b.translate(-length * s, rise * s - 0.026, 0);
      planks.push(b);
    }
    for (const side of [-1, 1]) {
      const rail = new THREE.BoxGeometry(run, 0.12, 0.05);
      rail.rotateZ(-angle);
      rail.translate(-length / 2, rise / 2 - 0.11, side * (width / 2 - 0.04));
      frame.push(rail);
      const foot = new THREE.BoxGeometry(length, 0.06, 0.05);
      foot.translate(-length / 2, 0.03, side * (width / 2 - 0.04));
      frame.push(foot);
      for (const s of [0.35, 0.55, 0.75, 0.985]) {
        const h = rise * s - 0.14;
        const post = new THREE.BoxGeometry(0.06, h, 0.05);
        post.translate(-length * s, h / 2, side * (width / 2 - 0.04));
        frame.push(post);
      }
      for (const [a, b] of [[0.35, 0.55], [0.55, 0.75], [0.75, 0.985]]) {
        const x0 = -length * a, x1 = -length * b, y1 = rise * b - 0.16;
        const brace = new THREE.BoxGeometry(Math.hypot(x1 - x0, y1), 0.04, 0.035);
        brace.rotateZ(Math.atan2(y1, x1 - x0) + Math.PI);
        brace.translate((x0 + x1) / 2, y1 / 2 + 0.02, side * (width / 2 - 0.04));
        frame.push(brace);
      }
    }
    const a = new THREE.Mesh(mergeGeometries(planks), deck), b = new THREE.Mesh(mergeGeometries(frame), steel);
    for (const m of [a, b]) {
      m.castShadow = m.receiveShadow = true;
      g.add(m);
      this.casters.push(m);
    }
    g.position.set(x, y, z);
    this.object.add(g);
  }

  _trees() {
    const r = rng(77);
    const spots = [];
    const T = this.terrain;
    const clear = (x, z, gap) => {
      if (-edgeDistance(x, z) < 1.6) return false;
      const [d, , b] = this.trail.at(x, z);
      if (d > 0.01 || b > 0.05) return false;
      if (T.loop.points.some((p) => (p[0] - x) ** 2 + (p[1] - z) ** 2 < gap * gap)) return false;
      return !spots.some((s) => Math.hypot(s.x - x, s.z - z) < 2.1);
    };
    // Mostly along the north and the corners, so the usual camera angles stay open.
    for (let n = 0; n < 5000 && spots.length < (this.lite ? 24 : 34); n++) {
      const x = (r() * 2 - 1) * HALF_X, z = (r() * 2 - 1) * HALF_Z;
      const want = z < -12 ? 1 : z > 16 ? 0.1 : Math.abs(x) > 20 ? 0.4 : 0.06;
      if (r() > want || !clear(x, z, 3.7)) continue;
      if (Math.hypot(x - 21, z + 11) < 7 || Math.hypot(x - START.x, z - START.z) < 12) continue;
      spots.push({ x, z, s: 0.8 + 0.55 * r(), turn: r() * 6.28, kind: r() < 0.36 ? 2 : r() < 0.5 ? 0 : 1, hue: r() });
    }
    this.treeSpots = spots;
    const leaf = new THREE.MeshStandardMaterial({ roughness: 0.95, vertexColors: true, side: THREE.DoubleSide, envMapIntensity: 0.6 });
    for (const kind of [0, 1, 2]) {
      const list = spots.filter((s) => s.kind === kind);
      if (!list.length) continue;
      const mesh = new THREE.InstancedMesh(treeGeometry(kind, this.lite ? 110 : 260), leaf, list.length);
      const m = new THREE.Matrix4(), c = new THREE.Color();
      list.forEach((s, i) => {
        m.makeRotationY(s.turn).scale(new THREE.Vector3(s.s, s.s * (0.92 + 0.2 * s.hue), s.s)).setPosition(s.x, T.ground(s.x, s.z) - 0.06, s.z);
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, c.setHSL(0.1 + 0.05 * s.hue, 0.25, 0.82 + 0.16 * s.hue));
      });
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      this.object.add(mesh);
      this.casters.push(mesh);
    }
  }

  _grass() {
    const r = rng(5);
    const blades = [];
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * 6.28 + r(), lean = 0.05 + r() * 0.1, h = 0.14 + r() * 0.16, w = 0.014;
      const ox = Math.cos(a) * 0.05 * r(), oz = Math.sin(a) * 0.05 * r();
      const px = -Math.sin(a) * w, pz = Math.cos(a) * w;
      blades.push(ox - px, 0, oz - pz, ox + px, 0, oz + pz, ox + Math.cos(a) * lean, h, oz + Math.sin(a) * lean);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(blades, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(blades.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    const mat = this._shaded(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 1 }), `
      float n1 = texture2D(uNoise, vW.xz * 0.021).r, n2 = texture2D(uNoise, vW.xz * 0.067 + 0.3).g;
      diffuseColor.rgb = mix(${lin(0x6d8a3c)}, ${lin(0xb3b45c)}, smoothstep(0.3, 0.8, n1 * 0.5 + n2 * 0.5)) * (0.6 + 1.7 * vTall);`);
    const base = mat.onBeforeCompile;
    mat.onBeforeCompile = (s) => {
      base(s);
      s.vertexShader = 'varying float vTall; uniform float uTime;\n' + s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vTall = position.y;
        vec2 root = instanceMatrix[3].xz;
        transformed.x += sin(uTime * 1.7 + root.x * 0.9 + root.y * 0.4) * position.y * 0.16;`);
      s.fragmentShader = 'varying float vTall;\n' + s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);');
    };
    const max = this.lite ? 5200 : 13000;
    const mesh = new THREE.InstancedMesh(g, mat, max);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    let k = 0;
    for (let n = 0; n < max * 8 && k < max; n++) {
      const x = (r() * 2 - 1) * HALF_X, z = (r() * 2 - 1) * HALF_Z;
      if (-edgeDistance(x, z) < 0.12) continue;
      const [d, , b] = this.trail.at(x, z);
      const patch = noise2(x * 0.45, z * 0.45);
      if (Math.max(d, b) > 0.25 * r() || patch < -0.35 + r() * 0.5) continue;
      if (this.terrain.heightAt(x, z) > this.terrain.ground(x, z) + 0.01) continue;
      const s = 0.7 + r() * 0.9;
      m.compose(new THREE.Vector3(x, this.terrain.ground(x, z) - 0.01, z), q.setFromAxisAngle(up, r() * 6.28), new THREE.Vector3(s * 1.3, s, s * 1.3));
      mesh.setMatrixAt(k++, m);
    }
    mesh.count = k;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.grass = mesh;
    this.object.add(mesh);
  }

  _loose() {
    this.looseMeshes = [];
    const drumGeo = drumGeometry();
    const cone = coneGeometry();
    const mats = {
      drum: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.15 }),
      cone: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }),
    };
    for (const kind of ['drum', 'cone']) {
      const list = this.props.list.filter((p) => p.kind === kind);
      const mesh = new THREE.InstancedMesh(kind === 'drum' ? drumGeo : cone, mats[kind], list.length);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      if (kind === 'drum') list.forEach((_, i) => mesh.setColorAt(i, new THREE.Color([0x2f74b5, 0xe9ece8, 0x2f74b5, 0xe9ece8, 0x2f74b5, 0xd8432b][i % 6])));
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

  _dust() {
    const N = (this.dustMax = 140);
    const g = new THREE.BufferGeometry();
    this.dust = { i: 0, p: new Float32Array(N * 3), v: new Float32Array(N * 3), life: new Float32Array(N), size: new Float32Array(N) };
    g.setAttribute('position', new THREE.BufferAttribute(this.dust.p, 3));
    g.setAttribute('life', new THREE.BufferAttribute(this.dust.life, 1));
    g.setAttribute('size', new THREE.BufferAttribute(this.dust.size, 1));
    this.dustMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { tint: { value: new THREE.Color(0xc9b08a) }, scale: { value: 600 } },
      vertexShader: 'attribute float life, size; varying float vL; uniform float scale; void main() { vL = life; vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_PointSize = life > 0.0 ? size * (1.6 - life) * scale / -p.z : 0.0; }',
      fragmentShader: `varying float vL; uniform vec3 tint; void main() { float r = length(gl_PointCoord - 0.5) * 2.0; if (r > 1.0 || vL <= 0.0) discard;
        gl_FragColor = vec4(tint, 0.2 * vL * (1.0 - r) * (1.0 - r));
        #include <colorspace_fragment>
      }`,
    });
    const pts = new THREE.Points(g, this.dustMat);
    pts.frustumCulled = false;
    pts.renderOrder = 6;
    this.dustPoints = pts;
    this.object.add(pts);
  }

  kick(x, y, z, vx, vy, vz, size) {
    const d = this.dust, i = d.i;
    d.i = (i + 1) % this.dustMax;
    d.p.set([x, y, z], i * 3);
    d.v.set([vx, vy, vz], i * 3);
    d.life[i] = 1;
    d.size[i] = size;
  }

  update(dt, jeepMatrix, focus) {
    this.shared.uTime.value += dt;
    this.shared.uJeep.value.copy(jeepMatrix).invert();
    const d = this.dust;
    for (let i = 0; i < this.dustMax; i++) {
      if (d.life[i] <= 0) continue;
      d.life[i] = Math.max(0, d.life[i] - dt * 0.9);
      const f = Math.exp(-dt * 1.8);
      for (let k = 0; k < 3; k++) {
        d.v[i * 3 + k] *= f;
        d.p[i * 3 + k] += d.v[i * 3 + k] * dt;
      }
    }
    const a = this.dustPoints.geometry.attributes;
    a.position.needsUpdate = a.life.needsUpdate = a.size.needsUpdate = true;
    // The shadow window follows the Jeep, moving in whole texels so edges don't crawl.
    const s = this.sun, size = (s.shadow.camera.right * 2) / s.shadow.mapSize.x;
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), this.direction).normalize();
    const up = new THREE.Vector3().crossVectors(this.direction, right);
    const u = Math.round(focus.dot(right) / size) * size, v = Math.round(focus.dot(up) / size) * size, w = focus.dot(this.direction);
    s.target.position.set(0, 0, 0).addScaledVector(right, u).addScaledVector(up, v).addScaledVector(this.direction, w);
    s.position.copy(s.target.position).addScaledVector(this.direction, 18);
    this.moveLoose();
  }

  setNight(on, renderer) {
    this.night = on;
    this.direction.copy(on ? MOON : SUN);
    this.sun.color.setHex(on ? 0xa8c4ff : 0xfff1dc);
    this.sun.intensity = on ? 1.15 : 3.1;
    this.fill.intensity = on ? 0.45 : 0.5;
    this.fill.color.setHex(on ? 0x6f95d8 : 0xeaf1f5);
    this.fill.groundColor.setHex(on ? 0x1c2230 : 0x8a7860);
    const c = this.cove.uniforms;
    c.top.value.setHex(on ? 0x0a1730 : 0x4f9fd8);
    c.mid.value.setHex(on ? 0x2c4a70 : 0xa9d4ee);
    c.low.value.setHex(on ? 0x223a58 : 0xcfe7f4);
    c.night.value = on ? 1 : 0;
    this.floor.material.uniforms.ink.value.setHex(on ? 0x050a14 : 0x2c6188);
    this.dustMat.uniforms.tint.value.setHex(on ? 0x5d6470 : 0xc9b08a);
    if (renderer) this.bake(renderer);
  }

  /** Render sun shadows and sky occlusion of everything fixed into one texture, once. */
  bake(renderer) {
    const W = this.lite ? 1024 : 2048, H = Math.round((W * HALF_Z) / HALF_X);
    const target = (this._shade ??= new THREE.WebGLRenderTarget(W, H, { depthBuffer: true }));
    const scene = new THREE.Scene();
    const cam = new THREE.OrthographicCamera(-HALF_X, HALF_X, HALF_Z, -HALF_Z, 0.1, 80);
    cam.position.set(0, 40, 0);
    cam.up.set(0, 0, -1);
    cam.lookAt(0, 0, 0);
    const light = new THREE.DirectionalLight(0xffffff, 1);
    light.castShadow = true;
    const L = 46;
    Object.assign(light.shadow.camera, { left: -L, right: L, top: L, bottom: -L, near: 1, far: 140 });
    light.shadow.bias = -0.0006;
    light.shadow.normalBias = 0.05;
    scene.add(light, light.target);
    const homes = this.casters.map((m) => [m, m.parent, m.castShadow, m.visible]);
    const ground = new THREE.Mesh(this.groundMesh.geometry, null);
    ground.receiveShadow = true;
    ground.castShadow = true;
    scene.add(ground);
    this.object.updateMatrixWorld(true);
    const blank = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    const stand = this.casters.map((m) => {
      const c = m.isInstancedMesh ? new THREE.InstancedMesh(m.geometry, blank, m.count) : new THREE.Mesh(m.geometry, blank);
      if (m.isInstancedMesh) c.instanceMatrix = m.instanceMatrix;
      c.matrixAutoUpdate = false;
      c.matrix.copy(m.matrixWorld);
      c.castShadow = true;
      c.frustumCulled = false;
      scene.add(c);
      return c;
    });
    const keep = { target: renderer.getRenderTarget(), clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), auto: renderer.autoClear, tone: renderer.toneMapping, shadows: renderer.shadowMap.autoUpdate };
    renderer.shadowMap.autoUpdate = true;
    renderer.setRenderTarget(target);
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setClearColor(0xffffff, 1);
    renderer.autoClear = false;
    renderer.clear();
    // Red: the sun. Green: how much sky is open, from a ring of soft lights.
    const pass = (dir, size, colour, opacity) => {
      if (light.shadow.mapSize.x !== size) {
        light.shadow.mapSize.set(size, size);
        light.shadow.map?.dispose();
        light.shadow.map = null;
      }
      light.position.copy(dir).multiplyScalar(60);
      ground.material = new THREE.ShadowMaterial({ color: colour, opacity });
      renderer.clearDepth();
      renderer.render(scene, cam);
      ground.material.dispose();
    };
    pass(this.direction, this.lite ? 2048 : 4096, 0x00ffff, 1);
    const n = this.lite ? 10 : 18;
    for (let i = 0; i < n; i++) {
      const a = i * 2.39996, y = 0.28 + (0.66 * (i + 0.5)) / n, s = Math.sqrt(1 - y * y);
      pass(new THREE.Vector3(Math.cos(a) * s, y, Math.sin(a) * s), 1024, 0xff00ff, 1.7 / n);
    }
    renderer.setRenderTarget(keep.target);
    renderer.setClearColor(keep.clear, keep.alpha);
    renderer.autoClear = keep.auto;
    renderer.toneMapping = keep.tone;
    renderer.shadowMap.autoUpdate = keep.shadows;
    light.shadow.map?.dispose();
    blank.dispose();
    for (const c of stand) if (c.isInstancedMesh) c.instanceMatrix = new THREE.InstancedBufferAttribute(new Float32Array(16), 16);
    homes.length = 0;
    target.texture.flipY = false;
    this.shared.uShade.value = target.texture;
  }

  /** Light the metal and glass with a small painted sky. */
  environment(renderer) {
    const scene = new THREE.Scene();
    const night = this.night;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: { sun: { value: this.direction }, night: { value: night ? 1 : 0 } },
      vertexShader: 'varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec3 vD; uniform vec3 sun; uniform float night;
        void main() {
          vec3 d = normalize(vD);
          vec3 sky = mix(vec3(0.95, 0.97, 0.97), vec3(0.40, 0.48, 0.58), smoothstep(0.0, 0.75, d.y));
          vec3 cloud = vec3(1.0) * smoothstep(0.25, 0.6, sin(d.x * 5.0 + 1.0) * cos(d.z * 4.0) * 0.5 + 0.5) * smoothstep(0.04, 0.2, d.y) * smoothstep(0.75, 0.35, d.y);
          sky = mix(sky, vec3(1.9), clamp(cloud.r, 0.0, 1.0) * 0.7);
          vec3 land = mix(vec3(0.26, 0.24, 0.15), vec3(0.17, 0.13, 0.09), smoothstep(0.0, -0.5, d.y));
          vec3 trees = vec3(0.07, 0.11, 0.04);
          float line = 0.045 + 0.025 * sin(d.x * 21.0) * sin(d.z * 17.0);
          vec3 c = d.y > line ? sky : d.y > -0.02 ? trees : land;
          c += vec3(9.0, 7.6, 5.8) * smoothstep(0.985, 0.998, dot(d, sun));
          c = mix(c, c * vec3(0.11, 0.15, 0.24), night);
          gl_FragColor = vec4(c, 1.0);
        }`,
    }));
    scene.add(dome);
    const gen = new THREE.PMREMGenerator(renderer);
    const rt = gen.fromScene(scene, 0.012);
    gen.dispose();
    this._env?.dispose();
    this._env = rt;
    return rt.texture;
  }
}

/** Average normals of coincident corners so faceted noise reads as worn stone. */
function smoothNormals(g) {
  const p = g.attributes.position, sum = new Map();
  g.computeVertexNormals();
  const n = g.attributes.normal;
  const key = (i) => `${Math.round(p.getX(i) * 500)},${Math.round(p.getY(i) * 500)},${Math.round(p.getZ(i) * 500)}`;
  for (let i = 0; i < p.count; i++) {
    const k = key(i), s = sum.get(k) ?? [0, 0, 0];
    s[0] += n.getX(i); s[1] += n.getY(i); s[2] += n.getZ(i);
    sum.set(k, s);
  }
  for (let i = 0; i < p.count; i++) {
    const s = sum.get(key(i));
    // Keep a hint of the facets.
    const x = s[0] / 6 + n.getX(i) * 0.35, y = s[1] / 6 + n.getY(i) * 0.35, z = s[2] / 6 + n.getZ(i) * 0.35;
    const l = 1 / Math.hypot(x, y, z);
    n.setXYZ(i, x * l, y * l, z * l);
  }
  return g;
}

function paint(g, colour, jitter = 0, seed = 1) {
  const p = g.attributes.position, c = new THREE.Color(colour), out = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i += 3) {
    const j = 1 + jitter * noise3(p.getX(i) * 3 + seed, p.getY(i) * 3, p.getZ(i) * 3);
    for (let k = 0; k < 3; k++) out.set([c.r * j, c.g * j, c.b * j], (i + k) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(out, 3));
  g.deleteAttribute('uv');
  return g;
}

/** Modelmaker's trees: clumps of foliage on a real trunk, or a stepped conifer. */
function treeGeometry(kind, leaves) {
  const r = rng(300 + kind);
  const parts = [];
  const flat = (g) => {
    const f = g.index ? g.toNonIndexed() : g;
    f.computeVertexNormals();
    return f;
  };
  if (kind < 2) {
    const h = kind ? 4.4 : 3.5;
    const trunk = new THREE.CylinderGeometry(0.09, 0.2, h * 0.62, 7);
    trunk.translate(0, h * 0.31, 0);
    parts.push(paint(flat(trunk), 0x6a5644, 0.2));
    const blobs = kind ? 9 : 7;
    for (let i = 0; i < blobs; i++) {
      const t = i / (blobs - 1), a = i * 2.4, out = (kind ? 0.95 : 1.15) * Math.sin(Math.PI * (0.18 + 0.72 * t)) * (0.55 + 0.45 * r());
      const s = (kind ? 0.98 : 1.1) * (1.05 - 0.4 * t) * (0.85 + 0.3 * r());
      parts.push(...clump(r, Math.cos(a) * out, h * (0.5 + 0.5 * t), Math.sin(a) * out, s, s * 0.78, [0x4f7330, 0x5d8438, 0x74934a][i % 3], leaves));
    }
  } else {
    const trunk = new THREE.CylinderGeometry(0.06, 0.15, 1.2, 6);
    trunk.translate(0, 0.6, 0);
    parts.push(paint(flat(trunk), 0x5b4636, 0.2));
    const tiers = 9;
    for (let i = 0; i < tiers; i++) {
      const t = i / tiers, rad = 1.2 * (1 - t) ** 0.9 + 0.08, arms = Math.max(4, Math.round(9 * (1 - t) + 2));
      for (let k = 0; k < arms; k++) {
        const a = (k / arms) * 6.283 + i * 0.9 + r() * 0.4, d = rad * (0.5 + 0.14 * r());
        parts.push(...clump(r, Math.cos(a) * d, 0.95 + t * 4.3 - d * 0.22, Math.sin(a) * d, 0.42 * (1 - 0.45 * t), 0.26, i % 2 ? 0x34563a : 0x3f6643, Math.round(leaves * 0.2), 0.75));
      }
    }
    parts.push(...clump(r, 0, 5.25, 0, 0.16, 0.5, 0x3f6643, Math.round(leaves * 0.3), 0.7));
  }
  return mergeGeometries(parts);
}

/** A ball of foliage: a dark core wrapped in small leaves that take the ball's shading. */
function clump(r, x, y, z, rx, ry, colour, leaves, size = 1) {
  const core = new THREE.IcosahedronGeometry(1, 1);
  core.scale(rx * 0.84, ry * 0.84, rx * 0.84);
  core.translate(x, y, z);
  core.computeVertexNormals();
  paint(core, new THREE.Color(colour).multiplyScalar(0.5));
  const p = [], n = [], c = [], base = new THREE.Color(colour);
  const d = new THREE.Vector3(), u = new THREE.Vector3(), w = new THREE.Vector3();
  for (let i = 0; i < leaves; i++) {
    const v = 1 - (2 * (i + 0.5)) / leaves, a = i * 2.39996 + r() * 0.6, s = Math.sqrt(1 - v * v);
    d.set(Math.cos(a) * s, v, Math.sin(a) * s);
    const out = 0.86 + 0.24 * r();
    const px = x + d.x * rx * out, py = y + d.y * ry * out, pz = z + d.z * rx * out;
    // A leaf lies roughly along the surface, tipped at random.
    u.set(r() - 0.5, r() - 0.5, r() - 0.5).cross(d).normalize();
    w.crossVectors(d, u).addScaledVector(d, (r() - 0.5) * 1.5).normalize();
    const l = (0.1 + 0.1 * r()) * size, b = l * 0.6;
    const at = (f, g) => p.push(px + u.x * f + w.x * g, py + u.y * f + w.y * g, pz + u.z * f + w.z * g);
    at(-l, 0); at(0, -b); at(l, 0);
    at(-l, 0); at(l, 0); at(0, b);
    const light = 0.62 + 0.5 * r() + 0.28 * d.y;
    for (let k = 0; k < 6; k++) {
      n.push(d.x, d.y * 0.8 + 0.25, d.z);
      c.push(base.r * light, base.g * light, base.b * light * (0.8 + 0.3 * r()));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  return [core, g];
}

function drumGeometry() {
  const k = KINDS.drum, h = k.height, R = k.radius;
  const pts = [[0, 0.02], [R - 0.02, 0.02], [R - 0.012, 0], [R, 0.012]];
  for (const y of [h * 0.34, h * 0.66]) pts.push([R - 0.006, y - 0.03], [R + 0.004, y], [R - 0.006, y + 0.03]);
  pts.push([R, h - 0.012], [R - 0.012, h], [R - 0.02, h - 0.02], [0, h - 0.02]);
  const g = new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y - k.centre)), 28).toNonIndexed();
  g.computeVertexNormals();
  return paint(smoothRing(g), 0xffffff);
}

/** Smooth around the axis but keep the rims crisp. */
function smoothRing(g) {
  const p = g.attributes.position, n = g.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    const r = Math.hypot(p.getX(i), p.getZ(i));
    if (Math.abs(n.getY(i)) > 0.6 || r < 0.02) continue;
    const s = Math.hypot(n.getX(i), n.getZ(i));
    n.setXYZ(i, (p.getX(i) / r) * s, n.getY(i), (p.getZ(i) / r) * s);
  }
  return g;
}

function coneGeometry() {
  const k = KINDS.cone, parts = [];
  const band = (y0, y1, colour) => {
    const at = (y) => k.radius * 0.78 + (k.top - k.radius * 0.78) * ((y - 0.04) / (k.height - 0.04));
    const g = new THREE.CylinderGeometry(at(y1), at(y0), y1 - y0, 20, 1, y1 < k.height).toNonIndexed();
    g.translate(0, (y0 + y1) / 2 - k.centre, 0);
    parts.push(paint(smoothRing(g), colour));
  };
  const base = new THREE.BoxGeometry(0.4, 0.04, 0.4).toNonIndexed();
  base.translate(0, 0.02 - k.centre, 0);
  parts.push(paint(base, 0xd8481c));
  band(0.04, 0.3, 0xe2531f);
  band(0.3, 0.46, 0xf1efe8);
  band(0.46, 0.72, 0xe2531f);
  return mergeGeometries(parts);
}

