// Draws the tires in the shape the physics found. The depth of every dent goes to the graphics card as a small
// picture, one band of rows per wheel, and each corner of the tire is moved by what it reads there.
import * as THREE from 'three';
import { ROWS, SPAN, SPOKES } from './tire.js';

const WIDE = SPOKES * 2 - 1; // the picture has a column on each spoke and one between
const HIGH = ROWS.length;
const BEAD = 0.238; // metres from the hub: nothing moves inside this, where the wheel holds the tire
const WALL = 0.4; // where the sidewall ends and the tread begins
const half = THREE.DataUtils.toHalfFloat;

const SHAPE = `
uniform sampler2D uDents;
uniform vec3 uHub, uDrag;
uniform vec2 uDown;
uniform float uBand, uRound;
vec3 press(vec3 p) {
  vec3 q = p - uHub;
  float r = length(q.xy);
  if (r < ${BEAD}) return p;
  vec2 ahead = vec2(uDown.y, -uDown.x);
  float angle = atan(dot(q.xy, ahead), dot(q.xy, uDown));
  // How far the tread is pushed in here, and the sidewall, which spreads a dent wider.
  float row = clamp((q.z - ${ROWS[0].toFixed(3)}) / ${(ROWS[1] - ROWS[0]).toFixed(3)}, 0.0, ${(HIGH - 1).toFixed(1)});
  vec2 at = vec2((angle / ${SPAN.toFixed(6)} * 0.5 + 0.5) * ${(WIDE - 1).toFixed(1)} + 0.5, uBand + row + 0.5);
  vec2 dent = abs(angle) < ${SPAN.toFixed(6)} ? textureLod(uDents, at / vec2(${WIDE}.0, ${(HIGH * 4).toFixed(1)}), 0.0).rg : vec2(0.0);
  float wall = uRound - ${BEAD}, up = clamp((r - ${BEAD}) / wall, 0.0, 1.0);
  float near = up * exp(-pow((angle - uDrag.z) / 0.6, 2.0));
  if (dent.g < 0.00005 && near < 0.001) return p;
  float to = r - mix(dent.g, dent.r, smoothstep(${BEAD}, ${WALL}, r)) * min(1.0, (r - ${BEAD}) / ${(WALL - BEAD).toFixed(3)});
  // The sidewall keeps its length, so what it loses in height it gains sideways.
  float tall = max(wall - dent.g, 0.05), loose = wall + 0.005 - tall;
  float bulge = 0.51 * sqrt(max(0.0, tall * loose)) - 0.0175;
  q.z += sign(q.z) * max(0.0, bulge) * sin(3.14159 * pow(up, 0.9)) * smoothstep(0.075, 0.15, abs(q.z));
  q.xy *= to / r;
  // Grip drags the footprint from under the hub.
  q.xy += ahead * uDrag.x * near;
  q.z += uDrag.y * near;
  return q + uHub;
}`;

const FACING = `
#include <beginnormal_vertex>
{
  vec3 u = normalize(cross(normal, abs(normal.z) < 0.8 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0))), v = cross(normal, u);
  vec3 p = press(position), n = cross(press(position + u * 0.002) - p, press(position + v * 0.002) - p);
  if (dot(n, n) > 1e-14) objectNormal = normalize(n);
}`;

export class Tread {
  /** `wheels` are the rig's, in the order the simulator keeps them. */
  constructor(wheels) {
    this.pixels = new Uint16Array(WIDE * HIGH * 4 * 2);
    this.dents = new THREE.DataTexture(this.pixels, WIDE, HIGH * 4, THREE.RGFormat, THREE.HalfFloatType);
    this.dents.magFilter = this.dents.minFilter = THREE.LinearFilter;
    this.dents.needsUpdate = true;
    this.uniforms = wheels.map((w, i) => ({
      uDents: { value: this.dents }, uBand: { value: i * HIGH }, uHub: { value: new THREE.Vector3(...w.centre) }, uRound: { value: w.radius },
      uDown: { value: new THREE.Vector2(0, -1) }, uDrag: { value: new THREE.Vector3() },
    }));
  }

  /** Make a material, already lit, follow the shape of wheel `i`. */
  bend(material, i) {
    const before = material.onBeforeCompile, key = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
      before.call(material, shader, renderer);
      Object.assign(shader.uniforms, this.uniforms[i]);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${SHAPE}`)
        .replace('#include <beginnormal_vertex>', FACING)
        .replace('#include <begin_vertex>', 'vec3 transformed = press(position);');
    };
    material.customProgramCacheKey = () => `tread ${key}`;
    return material;
  }

  /** The same shape for shadows. */
  shadow(i) {
    return this.bend(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), i);
  }

  /**
   * Read a wheel's shape. `matrix` places the wheel in the Jeep, spin included, and `fall` is straight
   * down as the Jeep sees it.
   */
  read(i, tire, matrix, fall) {
    const { uDown, uDrag } = this.uniforms[i], e = matrix.elements;
    uDown.value.set(e[0] * fall.x + e[1] * fall.y + e[2] * fall.z, e[4] * fall.x + e[5] * fall.y + e[6] * fall.z).normalize();
    uDrag.value.set(tire.shift[0], tire.shift[1], tire.middle);
    const { depth } = tire, { pixels } = this;
    for (let r = 0; r < HIGH; r++) {
      const at = (s) => depth[r * SPOKES + Math.min(SPOKES - 1, Math.max(0, s))];
      for (let c = 0; c < WIDE; c++) {
        const s = c >> 1, o = ((i * HIGH + r) * WIDE + c) * 2;
        // Between spokes a curve through the two on either side, never outside what they span by much.
        const d = c & 1 ? Math.max(0, (9 * (at(s) + at(s + 1)) - at(s - 1) - at(s + 2)) / 16) : at(s);
        const wide = (at(s - 2) + at(s - 1) + at(s) + at(s + 1) + at(s + 2) + (c & 1 ? at(s + 3) : at(s))) / 6;
        const end = Math.min(1, Math.min(c, WIDE - 1 - c) / 8); // no step where the spokes end
        pixels[o] = half(d * end);
        pixels[o + 1] = half(wide * end);
      }
    }
    this.dents.needsUpdate = true;
  }

  dispose() {
    this.dents.dispose();
  }
}
