// Young firs and pines as they are drawn: a real trunk of any thickness, with cards of boughs baked from scans. Every
// tree can lean, fall and part round the Jeep. The numbers come from thicket.js.
import * as THREE from 'three';
import { ASIDE, LEANING, instanceLeans } from './lean.js';

const SIDES = 7;

/** The wind, before anything else moves the plant. */
const WIND = `
  float tall = w.y, gust = 0.6 + 0.5 * sin(uTime * 0.7 + foot.x * 0.11 + foot.z * 0.07);
  w.x += 0.0022 * tall * tall * gust * sin(uTime * 1.3 + foot.x * 0.9 + foot.y);
  w.z += 0.0016 * tall * tall * gust * sin(uTime * 1.7 + foot.z * 1.1);
  if (core.x == 0.0) w += 0.012 * gust * sin(uTime * 3.1 + w.yzx * 4.0 + foot.zxy);`;
/**
 * `core` is how thick the trunk is at this corner, as a share of the foot's, and where its bark is in the picture. For
 * boughs it is 0 and their height. `look` is brightness, warmth, how far up the trunk is bare, and its radius in metres.
 */
const PLACE = {
  pars: `attribute vec2 core; attribute vec4 look; uniform float uTime; uniform mat4 uJeep; ${LEANING} ${ASIDE}`,
  parts: `
    if (core.x > 0.0) w += n * core.x * look.w;
    else if (core.y * sqrt(size.y) < look.z) w = vec3(0.0);`,
};

/** Trunk and boughs of one kind in one piece. `rings` are places along the middle of the trunk, with its radius. */
function whole(boughs, { rings, high, wide, bark }) {
  const P = [], N = [], U = [], C = [], S = [], I = [], foot = rings[0][3];
  const p = boughs.attributes.position, n = boughs.attributes.normal, u = boughs.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    P.push(x, y, z);
    N.push(n.getX(i), n.getY(i), n.getZ(i));
    U.push(u.getX(i), u.getY(i));
    const quad = i - (i % 4);
    C.push(0, (p.getY(quad) + p.getY(quad + 1) + p.getY(quad + 2) + p.getY(quad + 3)) / 4);
    // Dark near the trunk and toward the ground, open at the tips.
    const reach = Math.max(0.12, (wide / 2) * (1 - (0.8 * y) / high)), out = Math.min(1, Math.hypot(x, z) / reach);
    S.push((0.5 + 0.5 * Math.min(1, y / (0.6 * high))) * (0.45 + 0.55 * out));
  }
  I.push(...boughs.index.array);
  // More rings low down, where it bends.
  const line = [];
  const at = (y) => {
    const k = Math.max(1, rings.findIndex((r) => r[1] >= y)), a = rings[k - 1], b = rings[k], t = (y - a[1]) / (b[1] - a[1]);
    return a.map((v, i) => v + (b[i] - v) * t);
  };
  for (let y = 0; y < Math.min(1.5, high * 0.45); y += 0.1) line.push(at(y));
  line.push(...rings.filter((r) => r[1] > line.at(-1)[1] + 0.12));
  line[0] = [line[0][0], -0.12, line[0][2], foot * 1.35];
  line.forEach(([x, y, z, r], k) => {
    for (let i = 0; i <= SIDES; i++) {
      const a = (i / SIDES) * 6.2832;
      P.push(x, y, z);
      N.push(Math.cos(a), 0, Math.sin(a));
      U.push(i / SIDES, y);
      C.push(r / foot, bark[0]);
      S.push(0.45 + 0.35 * Math.min(1, y / (0.3 * high)));
      if (k && i < SIDES) {
        const o = P.length / 3 - 1, low = o - SIDES - 1;
        I.push(low, o, low + 1, low + 1, o, o + 1);
      }
    }
  });
  const g = new THREE.BufferGeometry();
  for (const [name, list, size] of [['position', P, 3], ['normal', N, 3], ['uv', U, 2], ['core', C, 2], ['shade', S, 1]]) g.setAttribute(name, new THREE.BufferAttribute(Float32Array.from(list), size));
  g.setIndex(I);
  return g;
}

export class Trees {
  /** `plants` are those of woods.js; `pictures` come from loadTrees(). */
  constructor(plants, outdoors, { colour, shapes, about }, { lite = false } = {}) {
    this.object = new THREE.Group();
    this.kinds = [];
    this.uClear = { value: 0 }; // trees closer to the camera than this let the Jeep show through
    const material = outdoors.light(new THREE.MeshLambertMaterial({ map: colour, alphaTest: 0.35, side: THREE.DoubleSide, alphaToCoverage: true }), {
      vertexPars: `${PLACE.pars} attribute float shade; varying vec4 vTint; varying vec2 vCore;`,
      vertex: `vTint = vec4(look.x * vec3(0.95 + 0.2 * look.y, 1.0, 0.95 - 0.15 * look.y), shade); vCore = core; ${instanceLeans({ before: PLACE.parts + WIND })}`,
      uniforms: { uClear: this.uClear, uBark: { value: new THREE.Vector3(...Object.values(about)[0].bark.slice(1)) } },
      pars: 'varying vec4 vTint; varying vec2 vCore; uniform float uClear; uniform vec3 uBark;',
      colour: `
        if (length(vViewPosition) < uClear * (0.65 + 0.35 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))))) discard;
        if (vCore.x > 0.0) {
          vec2 strip = vec2(vMapUv.x * 2.0, -vMapUv.y * 1.4), inside = vec2(vCore.y, uBark.x) + (0.01 + 0.98 * fract(strip)) * uBark.yz;
          vec3 bark = textureGrad(map, inside, dFdx(strip) * uBark.yz, dFdy(strip) * uBark.yz).rgb;
          diffuseColor = vec4(bark * (0.9 + 0.5 * vTint.r), 1.0);
        } else {
          vec4 leaf = texture2D(map, vMapUv);
          vec2 px = vMapUv * vec2(textureSize(map, 0));
          float shrunk = max(0.0, 0.5 * log2(max(dot(dFdx(px), dFdx(px)), dot(dFdy(px), dFdy(px)))));
          diffuseColor = vec4(leaf.rgb * vTint.rgb, leaf.a * (1.0 + 0.3 * shrunk));
        }`,
      normal: 'normal = normalize(vNormal);',
      open: 'mix(0.5, 1.15, vTint.a)',
      after: `
        float through = pow(clamp(dot(-geometryViewDir, sunFrom), 0.0, 1.0), 5.0), facingSun = max(0.0, dot(normal, sunFrom));
        if (vCore.x == 0.0) reflectedLight.directDiffuse += sunHere * diffuseColor.rgb * RECIPROCAL_PI * vTint.a * (max(0.0, 0.5 - 0.42 * facingSun) + vec3(1.0, 0.92, 0.62) * through);`,
      key: 'trees',
    });
    const cut = (packing) => {
      const m = new THREE.MeshDepthMaterial({ depthPacking: packing, map: colour, alphaTest: 0.35, side: THREE.DoubleSide });
      m.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, outdoors.uniforms);
        s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${PLACE.pars} varying float vCore;`)
          .replace('#include <project_vertex>', `vCore = core.x;\n${instanceLeans({ lit: false, before: PLACE.parts + WIND })}\n#include <project_vertex>`);
        s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vCore;').replace('#include <map_fragment>', 'if (vCore == 0.0) diffuseColor *= texture2D(map, vMapUv);');
      };
      m.customProgramCacheKey = () => 'trees';
      return m;
    };
    const near = cut(THREE.RGBADepthPacking), far = cut(THREE.BasicDepthPacking);
    far.colorWrite = false;
    const m = new THREE.Matrix4(), v = new THREE.Vector3();
    for (const name in about) {
      const list = plants.filter((p) => p.shape === name);
      if (!shapes[name] || !list.length) continue;
      const own = about[name], g = whole(shapes[name], own), most = list.length;
      const lean = new THREE.InstancedBufferAttribute(new Float32Array(most * 4), 4), look = new THREE.InstancedBufferAttribute(new Float32Array(most * 4), 4);
      lean.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('lean', lean).setAttribute('look', look);
      const mesh = new THREE.InstancedMesh(g, material, most), shadow = new THREE.InstancedMesh(g, far, most);
      list.forEach((p, i) => {
        const size = p.high / own.high;
        mesh.setMatrixAt(i, m.makeRotationY(p.turn).scale(v.set(size, size, size)).setPosition(p.x, p.y, p.z));
        look.setXYZW(i, 1.25 + 0.5 * p.tone, p.warm, p.bare, p.thick / 2);
        lean.setW(i, 1);
        p.drawn = { kind: this.kinds.length, i };
      });
      shadow.instanceMatrix = mesh.instanceMatrix;
      mesh.receiveShadow = mesh.castShadow = true;
      mesh.customDepthMaterial = near;
      mesh.frustumCulled = shadow.frustumCulled = false;
      shadow.matrixAutoUpdate = mesh.matrixAutoUpdate = false;
      shadow.userData.solid = false;
      outdoors.casters.add(shadow);
      this.object.add(mesh);
      this.kinds.push({ mesh, lean });
    }
  }

  /** Bring one plant up to date. */
  move({ drawn, motion }) {
    const { lean } = this.kinds[drawn.kind];
    if (motion) lean.setXYZW(drawn.i, motion.lean[0], motion.lean[1], motion.stub, motion.bow);
    else lean.setXYZW(drawn.i, 0, 0, 0, 1);
    lean.needsUpdate = true;
  }
}
