// How outdoor light falls on things. Close to the Jeep the sun casts live, sharp shadows; farther out a
// second shadow map covers the whole hilltop and is redrawn only when the sun moves. Soft light from the
// sky is dimmed wherever rocks, plants or the Jeep hide part of it.
// In open country (`wide`) that second map follows the Jeep instead, and two coarser ones reach farther.
import * as THREE from 'three';

/** The live shadow window that follows the Jeep: half its width, and how deep it looks, in metres. */
const NEAR = 5.4, REACH = 109;
const DUST = [0.3, 0.2, 0.12]; // what the trail leaves on the Jeep
/** Ground covered by the open-sky map: its middle and its half sizes in metres. */
export const OPEN = { at: [0, -27], x: 48, z: 64 };
/** Ground around the Jeep covered by its own soft shadow, in the model frame. */
const PATCH = { x: 1.35, w: 3.6, h: 2.5 };

const replaceOnce = (text, from, to) => {
  if (!text.includes(from)) throw new Error(`Shader text not found: ${from.slice(0, 60)}`);
  return text.replace(from, () => to);
};

// The filmic curve turns whatever is dark and in the shade plain black: tires, the frame, black trim. This lifts
// its low end the way a camera's shadow setting does, and leaves the rest of the curve as it is.
THREE.ShaderChunk.tonemapping_pars_fragment = replaceOnce(THREE.ShaderChunk.tonemapping_pars_fragment,
  'vec3 a = v * ( v + 0.0245786 ) - 0.000090537;', 'vec3 a = v * ( v + 0.0245786 + 0.08 * exp( - 22.0 * v ) );');

// Softer, cheaper shadows than the built-in filters: a spiral of samples, turned a little for every pixel.
// A negative radius asks for a real sun's shadow, sharp where it starts and softer the farther it falls.
THREE.ShaderChunk.shadowmap_pars_fragment = THREE.ShaderChunk.shadowmap_pars_fragment.replace(
  /#if defined\( SHADOWMAP_TYPE_PCF \)[\s\S]*?#elif defined\( SHADOWMAP_TYPE_PCF_SOFT \)/,
  `#if defined( SHADOWMAP_TYPE_PCF )
    #ifdef SHADOW_TAPS
      float taps = min(float(SHADOW_TAPS), uTaps);
    #else
      #define SHADOW_TAPS 6
      float taps = 6.0;
    #endif
    float turn = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), spread = shadowRadius;
    if (shadowRadius < 0.0 && taps < 7.0) spread = 1.7;
    else if (shadowRadius < 0.0) {
      float gap = 0.0, found = 0.0;
      for (int k = 0; k < 8; k++) {
        float a = turn + float(k) * 2.3999632, d = unpackRGBAToDepth(texture2D(shadowMap, shadowCoord.xy + vec2(cos(a), sin(a)) * sqrt(float(k) + 0.5) * 3.2 / shadowMapSize));
        if (d < shadowCoord.z) { gap += shadowCoord.z - d; found += 1.0; }
      }
      if (found == 0.0) return 1.0;
      spread = clamp(gap / found * ${((REACH * 0.0046 * 2048) / (2 * NEAR)).toFixed(1)}, -shadowRadius, 9.0);
    }
    shadow = 0.0;
    for (int k = 0; k < SHADOW_TAPS; k++) {
      if (float(k) >= taps) break;
      float a = turn + float(k) * 2.3999632;
      shadow += texture2DCompare(shadowMap, shadowCoord.xy + vec2(cos(a), sin(a)) * sqrt((float(k) + 0.5) / taps) * spread / shadowMapSize, shadowCoord.z);
    }
    shadow /= taps;
  #elif defined( SHADOWMAP_TYPE_PCF_SOFT )`);

/** GLSL: how much of the sun gets past what is in a far shadow map. Smoother where the pixels to spare are, so leaves don't fall as squares. */
const LIT = `
uniform float uTaps; // samples taken of a shadow: fewer on a slow graphics card, which also leaves out the finest work on the ground
float lit(highp sampler2DShadow map, vec3 q, float t) {
#if SHADOW_TAPS > 6
  if (uTaps > 6.5) {
    float s = 0.0;
    for (int k = 0; k < 9; k++) {
      vec2 o = vec2(k % 3, k / 3) - 1.0;
      s += (2.0 - abs(o.x)) * (2.0 - abs(o.y)) * texture(map, q + vec3(o * 1.5 * t, 0.0));
    }
    return s / 16.0;
  }
#endif
  return 0.25 * (texture(map, q + vec3(-0.6 * t, -1.1 * t, 0.0)) + texture(map, q + vec3(1.1 * t, -0.6 * t, 0.0))
    + texture(map, q + vec3(-1.1 * t, 0.6 * t, 0.0)) + texture(map, q + vec3(0.6 * t, 1.1 * t, 0.0)));
}`;

const HILLTOP = `
varying vec3 vWorld;
uniform vec3 uSH[9], uHaze;
uniform highp sampler2DShadow uFar;
uniform mat4 uFarMatrix;
uniform float uFarTexel;
uniform sampler2D uOpen;
${LIT}
vec3 softLight(vec3 n) { return max(shGetIrradianceAt(n, uSH), vec3(0.0)); }
/** Sun reaching a point facing n, from the shadow map of the whole hilltop. */
float farSun(vec3 p, vec3 n) {
  vec3 q = (uFarMatrix * vec4(p + n * 0.05, 1.0)).xyz;
  vec2 e = abs(q.xy - 0.5) * 2.0;
  float out_ = smoothstep(0.9, 0.99, max(e.x, e.y));
  if (out_ >= 1.0 || q.z > 1.0) return 1.0;
  return mix(lit(uFar, q, uFarTexel), 1.0, out_);
}
/** Share of the sky that can be seen from the ground here. */
float openGround(vec3 p) {
  vec2 uv = (p.xz - vec2(${OPEN.at.map((v) => v.toFixed(1)).join(', ')})) / vec2(${(2 * OPEN.x).toFixed(1)}, ${(2 * OPEN.z).toFixed(1)}) + 0.5;
  vec2 e = abs(uv - 0.5) * 2.0;
  return mix(texture2D(uOpen, uv).r, 1.0, smoothstep(0.92, 1.0, max(e.x, e.y)));
}`;

const WIDE = `
varying vec3 vWorld;
uniform vec3 uSH[9], uHaze, uBounce;
uniform highp sampler2DShadow uFar, uMiddle, uWide;
uniform mat4 uFarMatrix, uMiddleMatrix, uWideMatrix;
uniform vec3 uFarTexel;
uniform sampler2D uOpen;
${LIT}
vec3 softLight(vec3 n) { return max(shGetIrradianceAt(n, uSH), vec3(0.0)); }
float edgeOf(vec3 q) { vec2 e = abs(q.xy - 0.5) * 2.0; return max(e.x, e.y); }
/** Sun reaching a point facing n: a sharp map around the Jeep, a coarser one round that, then the whole canyon. */
float farSun(vec3 p, vec3 n) {
  float s = 1.0, off = 0.04 + 0.0025 * distance(p, cameraPosition);
  vec3 q = (uFarMatrix * vec4(p + n * off, 1.0)).xyz;
  float e = edgeOf(q);
  if (e < 0.98) s = lit(uFar, q, uFarTexel.x);
  if (e > 0.88) {
    vec3 m = (uMiddleMatrix * vec4(p + n * (0.6 + off), 1.0)).xyz;
    float e2 = edgeOf(m), t = 1.0;
    if (e2 < 0.98) t = lit(uMiddle, m, uFarTexel.y);
    if (e2 > 0.9) {
      vec3 w = (uWideMatrix * vec4(p + n * 5.0, 1.0)).xyz;
      t = mix(t, edgeOf(w) < 0.99 ? lit(uWide, w, uFarTexel.z) : 1.0, smoothstep(0.9, 0.98, e2));
    }
    s = mix(s, t, smoothstep(0.88, 0.98, e));
  }
  return s;
}
/** Share of the sky that can be seen from the ground here. */
float openGround(vec3 p) { return texture2D(uOpen, clamp(p.xz / 6144.0 + 0.5, 0.001, 0.999)).r; }`;

/** The same for anything on the ground, which the Jeep standing over it can hide as well. */
const SHADED = `
uniform sampler2D uPatch;
uniform mat4 uJeep;
uniform float uUnder;
float openSky(vec3 p) {
  float open = openGround(p);
  vec3 q = (uJeep * vec4(p, 1.0)).xyz;
  vec2 j = (q.xz - vec2(${PATCH.x}, 0.0)) / vec2(${(2 * PATCH.w).toFixed(1)}, ${(2 * PATCH.h).toFixed(1)}) + 0.5;
  if (uUnder > 0.0 && j.x > 0.0 && j.x < 1.0 && j.y > 0.0 && j.y < 1.0)
    open *= mix(1.0, texture2D(uPatch, j).r, uUnder * smoothstep(1.3, 0.25, q.y) * smoothstep(-1.4, -0.3, q.y));
  return open;
}`;

/** The Jeep's own shading comes with its corners instead (see JeepShade). Dust gathers low down on it. */
const OWN = `
uniform vec3 uDirt;
varying float vShade;
varying vec3 vRest;
uniform mat4 uJeep;
uniform float uDust;
uniform sampler2D uSplat;
uniform vec4 uStuck; // mud on the tires, on the body, snow on the tires, on the body
uniform vec2 uSoaked; // water on the tires, and on the body
/** How wet this spot is: all of the tires, and what the spray reaches low on the body. */
float soaked() {
  #ifdef TIRE
    return uSoaked.x;
  #else
    return uSoaked.y > 0.01 ? uSoaked.y * smoothstep(0.95, 0.5, (uJeep * vec4(vWorld, 1.0)).y + 0.25 * texture2D(uSplat, vRest.xy * 0.9 + vRest.z).b) : 0.0;
  #endif
}
/** How much of this spot is under mud, and under snow: splashed up from below, most of it behind the wheels. */
vec2 stuck(vec3 up) {
  if (uStuck.x + uStuck.y + uStuck.z + uStuck.w < 0.01) return vec2(0.0);
  vec2 p = vRest.xy + vRest.z * vec2(0.71, 0.53);
  vec4 a = texture2D(uSplat, p * 0.62), b = texture2D(uSplat, p * 1.9 + 0.4);
  float n = 0.3 * a.r + 0.32 * a.b + 0.2 * b.b + 0.18 * b.a;
  #ifdef TIRE
    // The gaps of the tread fill up first.
    n = 0.6 * n + 0.4 * vShade;
    return smoothstep(-0.05, 0.05, uStuck.xz * vec2(0.8, 0.72) - n + 0.04) * step(0.02, uStuck.xz);
  #else
    vec3 q = (uJeep * vec4(vWorld, 1.0)).xyz;
    float low = smoothstep(1.2, 0.35, q.y), behind = (exp(-pow((q.x - 0.62) / 0.4, 2.0)) + exp(-pow((q.x - 3.05) / 0.45, 2.0))) * smoothstep(1.35, 0.8, q.y);
    float outside = max(smoothstep(0.14, 0.32, vShade), smoothstep(0.7, 0.6, q.y)); // not on the seats
    vec2 amount = uStuck.yw * vec2(0.16 + 0.66 * low + 0.34 * behind, 0.12 + 0.5 * low + 0.24 * behind) + vec2(0.0, 0.1 * uStuck.w * smoothstep(0.6, 0.95, up.y));
    return outside * smoothstep(-0.035, 0.035, amount - n * 0.95 + 0.06) * step(0.02, uStuck.yw);
  #endif
}
float dusty(vec3 up) {
  float y = (uJeep * vec4(vWorld, 1.0)).y;
  float patchy = 0.75 + 0.25 * sin(vRest.x * 11.0 + 2.0 * sin(vRest.y * 7.0)) * sin(vRest.z * 9.0 + 2.0 * sin(vRest.x * 5.0));
  return uDust * patchy * (0.5 * smoothstep(1.05, 0.1, y) + 0.12 * smoothstep(0.5, 1.0, up.y));
}
float openSky(vec3 p) { return mix(0.07, 1.0, vShade) * mix(1.0, openGround(p), WALLS_SHOWN); }
vec3 bounced(float open, vec3 c) {
  // Light bouncing about in a corner takes on the colour of the paint.
  vec3 a = 2.0404 * c - 0.3324, b = -4.7951 * c + 0.6417, d = 2.7552 * c + 0.6903;
  // and of the sunlit dirt outside.
  return max(vec3(open), ((open * a + b) * open + d) * open) * mix(vec3(1.25, 1.0, 0.72), vec3(1.0), open);
}`;

/**
 * three's light loop, with the sun also dimmed by the shadows of the hilltop. Headlights stay off whatever is outside
 * their picture, and rock right in front of them isn't bleached white.
 */
const LIGHTS = replaceOnce(THREE.ShaderChunk.lights_fragment_begin, 'inSpotLightMap ? directLight.color * spotColor.rgb : directLight.color;',
  'inSpotLightMap ? directLight.color * spotColor.rgb : vec3( 0.0 ); directLight.color /= 1.0 + 0.03 * directLight.color.r;\n\t\t\t// A lamp that is off, or doesn\'t reach this far, needs no shadow.\n\t\t\tdirectLight.visible = directLight.visible && directLight.color.r > 0.0001;');
const SUNLIGHT = replaceOnce(
  replaceOnce(LIGHTS, 'getDirectionalLightInfo( directionalLight, directLight );', `getDirectionalLightInfo( directionalLight, directLight );
    if (directLight.visible) directLight.color *= farSun(vWorld, inverseTransformDirection(nonPerturbedNormal, viewMatrix));`),
  `vDirectionalShadowCoord[ i ] ) : 1.0;
		#endif`, `vDirectionalShadowCoord[ i ] ) : 1.0;
		#endif
    sunHere = directLight.color; sunFrom = directLight.direction;`);

export class Outdoors {
  /** `wide` is for country bigger than one shadow map: { colour: dirt on the Jeep, open: map of the open sky }. */
  constructor(renderer, daylight, { lite = false, wide = null } = {}) {
    this.renderer = renderer;
    this.daylight = daylight;
    this.lite = lite;
    this.wide = wide;
    this.casters = new THREE.Scene(); // everything fixed, for the far shadows and the open-sky map
    this.casters.matrixWorldAutoUpdate = false;
    this.hide = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 4 });
    const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    white.needsUpdate = true;
    const black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    black.needsUpdate = true;
    this.far = new Sweep(renderer, lite ? 2048 : 4096);
    this.reach = wide ? (lite ? 52 : 60) : lite ? 72 : 78;
    this.uniforms = {
      uTaps: { value: lite ? 6 : 14 }, uSH: { value: daylight.sh }, uHaze: { value: daylight.haze }, uFar: { value: this.far.depth }, uFarMatrix: { value: this.far.matrix }, uFarTexel: { value: 1 / this.far.size },
      uOpen: { value: white }, uPatch: { value: white }, uJeep: { value: new THREE.Matrix4() }, uUnder: { value: 1 }, uTime: { value: 0 }, uDust: { value: 0 }, uSplat: { value: white }, uStuck: { value: new THREE.Vector4(0, 0, 0, 0) }, uSoaked: { value: new THREE.Vector2() }, uWet: { value: black }, uWetAt: { value: new THREE.Vector4(0, 0, 1, 1) }, uDirt: { value: new THREE.Vector3(...(wide?.dirt ?? DUST)) },
    };
    if (wide) {
      this.middle = new Sweep(renderer, lite ? 1536 : 4096);
      this.whole = new Sweep(renderer, lite ? 1536 : 3072);
      this.country = new THREE.Scene(); // the whole canyon, coarsely
      this.country.matrixWorldAutoUpdate = false;
      this.centres = [new THREE.Vector3(1e9, 0, 0), new THREE.Vector3(1e9, 0, 0)];
      const u = this.uniforms;
      u.uOpen.value = wide.open;
      u.uBounce = { value: daylight.bounce };
      u.uMiddle = { value: this.middle.depth };
      u.uMiddleMatrix = { value: this.middle.matrix };
      u.uWide = { value: this.whole.depth };
      u.uWideMatrix = { value: this.whole.matrix };
      u.uFarTexel.value = new THREE.Vector3(1 / this.far.size, 1 / this.middle.size, 1 / this.whole.size);
    }
    const sun = (this.sun = new THREE.DirectionalLight(0xffffff, 1));
    sun.castShadow = true;
    const s = sun.shadow;
    s.mapSize.setScalar(lite ? 1024 : 2048);
    Object.assign(s.camera, { left: -NEAR, right: NEAR, top: NEAR, bottom: -NEAR, near: 1, far: 1 + REACH });
    s.bias = -0.00012;
    s.normalBias = lite ? 0.016 : 0.01;
    s.radius = lite ? 1.7 : -1.3;
    this.object = new THREE.Group();
    this.object.add(sun, sun.target);
    this.drawn = new THREE.Vector3(); // sun direction the far shadows were drawn for
  }

  /**
   * Give a material this light. Options are GLSL: `vertex` runs once the position is known, `colour` sets
   * diffuseColor, `rough` scales the roughness, `normal` may bend `normal`, `open` scales how much sky
   * is seen and `after` can add to reflectedLight. `own` is for the Jeep, whose corners carry their own soft shading.
   */
  light(material, { pars = '', vertexPars = '', vertex = '', project = '', colour, rough, normal = '', open, after = '', uniforms = {}, own = false, key = '' } = {}) {
    const standard = material.isMeshStandardMaterial, shiny = material.isMeshPhysicalMaterial && material.clearcoat > 0;
    if (own) {
      vertexPars = 'attribute float shade; varying float vShade; varying vec3 vRest;';
      vertex = 'vShade = shade; vRest = transformed;';
      if (!material.transparent) {
        colour = `
          vec3 upward = inverseTransformDirection(normalize(vNormal), viewMatrix);
          vec2 caked = stuck(upward);
          diffuseColor.rgb = mix(diffuseColor.rgb, uDirt, dusty(upward));
          diffuseColor.rgb = mix(mix(diffuseColor.rgb, vec3(0.16, 0.105, 0.066) * (0.6 + 0.9 * texture2D(uSplat, vRest.xy * 0.9 + vRest.z).b), caked.x), vec3(0.8, 0.82, 0.85), caked.y);
          float soak = soaked();
          diffuseColor.rgb *= 1.0 - 0.45 * soak;`;
        rough = 'mix(mix(mix(1.0, 1.6, min(1.0, dusty(vec3(0.0)))), 0.62 / roughness, max(caked.x, caked.y)), min(1.0, 0.3 / roughness), 0.85 * soak)';
      }
    }
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms, uniforms);
      let v = replaceOnce(shader.vertexShader, '#include <common>', `#include <common>\nvarying vec3 vWorld; ${vertexPars}`);
      v = replaceOnce(v, '#include <project_vertex>', `${vertex}\n#include <project_vertex>
        { vec4 w = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            w = instanceMatrix * w;
          #endif
          vWorld = (modelMatrix * w).xyz; }
        ${project}`);
      let f = replaceOnce(shader.fragmentShader, '#include <normal_pars_fragment>', `#include <normal_pars_fragment>\n${this.wide ? WIDE : HILLTOP}\n${own ? OWN : SHADED}\n${pars}`);
      if (colour) f = replaceOnce(f, '#include <map_fragment>', colour);
      if (rough) f = replaceOnce(f, '#include <roughnessmap_fragment>', `float roughnessFactor = roughness * (${rough});`);
      f = replaceOnce(f, '#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${normal}`);
      f = replaceOnce(f, '#include <lights_fragment_begin>', `vec3 sunHere = vec3(0.0), sunFrom = vec3(0.0); float sky = openSky(vWorld)${open ? ` * ${open}` : ''};\n${SUNLIGHT}`);
      if (own && !material.transparent) {
        f = replaceOnce(f, '#include <metalnessmap_fragment>', 'float metalnessFactor = metalness * (1.0 - max(caked.x, caked.y));');
        if (shiny) f = replaceOnce(f, '#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.clearcoat *= 1.0 - max(caked.x, caked.y);');
      }
      if (standard) {
        // In the canyon the Jeep takes the same soft light as the ground it stands on. The reflections alone hold half of it.
        if (this.wide) f = replaceOnce(f, '#include <lights_fragment_maps>', `#include <lights_fragment_maps>
          iblIrradiance = softLight(inverseTransformDirection(normal, viewMatrix)) + uBounce * (1.0 - openGround(vWorld));`);
        f = replaceOnce(f, '#include <aomap_fragment>', `
          reflectedLight.indirectDiffuse *= ${own ? 'bounced(sky, material.diffuseColor)' : 'sky'};
          float mirrored = computeSpecularOcclusion(saturate(dot(geometryNormal, geometryViewDir)), sky, material.roughness);
          reflectedLight.indirectSpecular *= mirrored;
          ${shiny ? 'clearcoatSpecularIndirect *= mirrored;' : ''}`);
      } else f = replaceOnce(f, '#include <lights_fragment_maps>', `irradiance += softLight(inverseTransformDirection(normal, viewMatrix)) * sky${this.wide ? ' + uBounce * (1.0 - openGround(vWorld)) * min(1.0, 1.3 * sky)' : ''};`);
      f = replaceOnce(f, '#include <lights_fragment_end>', `#include <lights_fragment_end>\n${after}`);
      // Far things fade a little into the haze.
      f = replaceOnce(f, '#include <opaque_fragment>', 'outgoingLight = mix(outgoingLight, uHaze, 1.0 - exp(-length(vViewPosition) * HAZE));\n#include <opaque_fragment>');
      shader.vertexShader = v;
      shader.fragmentShader = f;
    };
    material.customProgramCacheKey = () => `outdoors ${Boolean(this.wide)} ${own} ${key}`;
    material.defines = { ...material.defines, SHADOW_TAPS: this.lite ? 6 : 14, HAZE: this.wide ? '0.00004' : '0.0009', WALLS_SHOWN: this.wide ? '0.3' : '0.6' };
    return material;
  }

  /**
   * Save on every dot of the picture: fewer samples in the shadows and fewer photographs mixed on the ground, and
   * `pictures` read with less care where the ground is seen at a slant. Harder to see than fewer dots.
   */
  ease(on = true, pictures = []) {
    this.uniforms.uTaps.value = on || this.lite ? 6 : 14;
    const { renderer } = this, gl = renderer.getContext(), can = gl.getExtension('EXT_texture_filter_anisotropic');
    for (const t of pictures) {
      const full = (t.userData.anisotropy ??= t.anisotropy), most = on ? Math.min(2, full) : full, there = renderer.properties.get(t).__webglTexture;
      if (t.anisotropy === most) continue;
      t.anisotropy = most;
      if (!there || !can) continue; // it will be when it gets to the graphics card
      const kind = t.isDataArrayTexture ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D;
      renderer.state.bindTexture(kind, there);
      gl.texParameterf(kind, can.TEXTURE_MAX_ANISOTROPY_EXT, most);
    }
  }

  /** A live shadow with a quarter of the dots, which is quicker to draw every frame. */
  coarse(on = true) {
    const s = this.sun.shadow, size = on || this.lite ? 1024 : 2048;
    if (s.mapSize.x === size) return;
    s.mapSize.setScalar(size);
    s.normalBias = size < 2048 ? 0.016 : 0.01;
    s.map?.dispose();
    s.map = null; // three makes a new one
  }

  /** Something fixed that casts shadows across the hilltop. `cut` is a material with holes, for plants. */
  cast(geometry, { solid = true, material = this.hide } = {}) {
    const m = new THREE.Mesh(geometry, material);
    m.matrixAutoUpdate = false;
    m.userData.solid = solid;
    this.casters.add(m);
    return m;
  }

  /** Match the light to the clock. Returns true if the far shadows were redrawn. */
  follow(force = false) {
    const { sun, daylight, uniforms: u } = this;
    sun.color.copy(daylight.colour);
    sun.intensity = daylight.strength;
    const moved = force || this.drawn.dot(daylight.direction) <= 0.9999985; // about a tenth of a degree
    if (this.wide) return this._followWide(moved);
    if (!moved) return false;
    this.drawn.copy(daylight.direction);
    this.far.look(this.casters, new THREE.Vector3(OPEN.at[0], -1, OPEN.at[1]), this.reach, daylight.direction, 150);
    u.uFarMatrix.value = this.far.matrix;
    return true;
  }

  /** Draw the sharpest far shadows afresh next time: something has changed close by. */
  again() {
    this.centres[0].set(1e9, 0, 0);
  }

  /** The three far shadow maps of open country: redrawn when the sun has moved, or the Jeep has gone far enough. */
  _followWide(moved) {
    const { focus, centres, daylight } = this, d = daylight.direction;
    if (!focus) return false;
    if (moved) {
      this.drawn.copy(d);
      this.whole.look(this.country, new THREE.Vector3(), 4400, d, 5200);
    }
    if (moved || centres[1].distanceTo(focus) > 90) this.middle.look(this.casters, centres[1].copy(focus), 420, d, 1500, { snap: true });
    if (moved || centres[0].distanceTo(focus) > 14) {
      this.far.look(this.casters, centres[0].copy(focus), this.reach, d, 900, { snap: true });
      return true;
    }
    return moved;
  }

  /** Keep the live shadow window on the Jeep, moving in whole texels so edges don't crawl. */
  update(jeep, focus) {
    this.focus = (this.focus ?? new THREE.Vector3()).copy(focus);
    this.uniforms.uJeep.value.copy(jeep).invert();
    const s = this.sun, d = this.daylight.direction, size = (NEAR * 2) / s.shadow.mapSize.x;
    const right = new THREE.Vector3(0, 1, 0).cross(d).normalize(), up = new THREE.Vector3().crossVectors(d, right);
    const snap = (v) => Math.round(v / size) * size;
    s.target.position.set(0, 0, 0).addScaledVector(right, snap(focus.dot(right))).addScaledVector(up, snap(focus.dot(up))).addScaledVector(d, focus.dot(d));
    s.position.copy(s.target.position).addScaledVector(d, 60);
  }

  /** Work out how much sky each piece of ground can see. Once, when the scene is built. */
  bakeSky() {
    const { renderer } = this, W = this.lite ? 768 : 1152, H = Math.round((W * OPEN.z) / OPEN.x), n = this.lite ? 20 : 32;
    const sweep = new Sweep(renderer, this.lite ? 1024 : 2048), top = new Sweep(renderer, this.lite ? 1024 : 2048, { compare: false }), middle = new THREE.Vector3(OPEN.at[0], 0, OPEN.at[1]);
    // Seen from straight above, for the height of the ground and the rocks on it.
    const plants = this.casters.children.filter((m) => !m.userData.solid);
    for (const p of plants) p.visible = false;
    top.look(this.casters, middle, Math.max(OPEN.x, OPEN.z), new THREE.Vector3(0, 1, 0), 40);
    for (const p of plants) p.visible = true;
    const target = new THREE.WebGLRenderTarget(W, H, { depthBuffer: false });
    const pass = new Accumulate(renderer, target, `
      uniform sampler2D uTop; uniform mat4 uTopBack; uniform vec2 uHalf;
      vec3 place(vec2 uv) {
        vec4 t = uTopMatrix * vec4(${OPEN.at[0].toFixed(1)} + (uv.x - 0.5) * 2.0 * uHalf.x, 0.0, ${OPEN.at[1].toFixed(1)} + (uv.y - 0.5) * 2.0 * uHalf.y, 1.0);
        return (uTopBack * vec4(t.xy, texture2D(uTop, t.xy).r, 1.0)).xyz + vec3(0.0, 0.05, 0.0);
      }`, { uTop: { value: top.depth }, uTopMatrix: { value: top.matrix }, uTopBack: { value: top.matrix.clone().invert() }, uHalf: { value: new THREE.Vector2(OPEN.x, OPEN.z) } }, 'uniform mat4 uTopMatrix;');
    const dirs = [];
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const y = Math.sqrt((i + 0.7) / (n + 0.4)), r = Math.sqrt(1 - y * y), a = i * 2.399963;
      dirs.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r));
      sum += 1;
    }
    for (const d of dirs) {
      sweep.look(this.casters, new THREE.Vector3(OPEN.at[0], -1, OPEN.at[1]), 78, d, 150);
      pass.add(sweep, 1 / sum);
    }
    pass.dispose();
    sweep.dispose();
    top.dispose();
    this.uniforms.uOpen.value = target.texture;
    this.openTarget = target;
  }

  dispose() {
    for (const s of [this.far, this.middle, this.whole, this.openTarget]) s?.dispose();
    this.sun.shadow.dispose();
    for (const m of [...this.casters.children, ...(this.country?.children ?? [])]) m.geometry.dispose();
    this.hide.dispose();
  }
}

/** Depth seen along one direction, as a shadow map that shaders can ask "is this point lit?" */
class Sweep {
  constructor(renderer, size, { compare = true } = {}) {
    this.renderer = renderer;
    this.size = size;
    this.depth = new THREE.DepthTexture(size, size, THREE.UnsignedIntType);
    if (compare) this.depth.compareFunction = THREE.LessEqualCompare;
    this.depth.magFilter = this.depth.minFilter = compare ? THREE.LinearFilter : THREE.NearestFilter;
    this.target = new THREE.WebGLRenderTarget(size, size, { depthTexture: this.depth, generateMipmaps: false });
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 2);
    this.matrix = new THREE.Matrix4();
  }

  /** `snap` moves the centre by whole texels only, so shadow edges stay put as it follows something. */
  look(scene, centre, radius, direction, depth, { snap = false } = {}) {
    const c = this.camera, r = this.renderer;
    c.left = c.bottom = -radius;
    c.right = c.top = radius;
    c.near = 0;
    c.far = depth * 2;
    c.position.copy(centre).addScaledVector(direction, depth);
    c.up.set(Math.abs(direction.y) > 0.99 ? 1 : 0, Math.abs(direction.y) > 0.99 ? 0 : 1, 0);
    c.lookAt(centre);
    if (snap) {
      const t = (2 * radius) / this.size, x = new THREE.Vector3(1, 0, 0).applyQuaternion(c.quaternion), y = new THREE.Vector3(0, 1, 0).applyQuaternion(c.quaternion);
      const a = centre.dot(x), b = centre.dot(y);
      c.position.addScaledVector(x, Math.round(a / t) * t - a).addScaledVector(y, Math.round(b / t) * t - b);
    }
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    const was = r.getRenderTarget(), clear = r.autoClear;
    r.autoClear = true;
    r.setRenderTarget(this.target);
    r.render(scene, c);
    r.setRenderTarget(was);
    r.autoClear = clear;
  }

  dispose() {
    this.target.dispose();
    this.depth.dispose();
  }
}

/** Adds up, over many directions, whether each texel's place can be reached by light. */
class Accumulate {
  constructor(renderer, target, place, uniforms, pars = '') {
    this.renderer = renderer;
    this.target = target;
    this.material = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, toneMapped: false,
      uniforms: { uFar: { value: null }, uFarMatrix: { value: null }, uShare: { value: 0 }, ...uniforms },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `varying vec2 vUv; uniform highp sampler2DShadow uFar; uniform mat4 uFarMatrix; uniform float uShare; ${pars} ${place}
        void main() { vec3 q = (uFarMatrix * vec4(place(vUv), 1.0)).xyz; q.z -= 0.0008; gl_FragColor = vec4(vec3(texture(uFar, q) * uShare), 1.0); }`,
    });
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material));
    this.scene.children[0].frustumCulled = false;
    this.camera = new THREE.Camera();
    this.fresh = true;
  }

  add(sweep, share) {
    const r = this.renderer, was = r.getRenderTarget(), clear = r.autoClear, colour = r.getClearColor(new THREE.Color()), alpha = r.getClearAlpha();
    this.material.uniforms.uFar.value = sweep.depth;
    this.material.uniforms.uFarMatrix.value = sweep.matrix;
    this.material.uniforms.uShare.value = share;
    r.setRenderTarget(this.target);
    r.autoClear = false;
    if (this.fresh) {
      r.setClearColor(0, 1);
      r.clear();
      r.setClearColor(colour, alpha);
      this.fresh = false;
    }
    r.render(this.scene, this.camera);
    r.setRenderTarget(was);
    r.autoClear = clear;
  }

  dispose() {
    this.material.dispose();
    this.scene.children[0].geometry.dispose();
  }
}

/**
 * Soft shading of the Jeep on itself: how much light from around reaches every corner of it, and the
 * dark patch it leaves on the ground. Worked out a few directions per frame, again whenever a door,
 * the hood or the top has moved.
 *
 * Every corner is one pixel of a picture, and its place and facing are read from two more pictures. (Drawing
 * the corners as points that look up the shadow map themselves made an AMD driver on Windows reset.)
 */
export class JeepShade {
  constructor(outdoors, jeep) {
    this.outdoors = outdoors;
    this.renderer = outdoors.renderer;
    this.jeep = jeep;
    this.lite = outdoors.lite;
    const parts = (this.parts = []);
    let verts = 0, count = 0;
    for (const piece of jeep.pieces) {
      piece.meshes.forEach((mesh, i) => {
        if (mesh.userData.solid.transparent) return;
        const position = mesh.geometry.attributes.position.array, shade = mesh.geometry.attributes.shade.data;
        const index = piece.bodies.filter((b) => b.mesh === i).map((b) => b.index[1]);
        const part = { piece, mesh, position, shade, index, first: verts, verts: position.length / 3 };
        part.start = count;
        count += index.reduce((s, x) => s + x.length, 0);
        verts += part.verts;
        parts.push(part);
      });
    }
    this.verts = verts;
    this.W = 2048;
    this.H = Math.ceil(verts / this.W);
    this.position = new Float32Array(this.W * this.H * 4);
    const facing = new Uint8Array(this.W * this.H * 4).fill(128), index = new Uint32Array(count);
    for (const p of parts) {
      for (let i = 0, o = p.first * 4; i < p.verts * 4; i++) facing[o + i] = p.shade.array[i] + 128;
      let o = p.start;
      for (const x of p.index) for (let i = 0; i < x.length; i++) index[o++] = x[i] + p.first;
      p.index = null;
      p.end = o;
    }
    this.at = new THREE.InterleavedBuffer(this.position, 4);
    this.solid = new THREE.BufferGeometry().setAttribute('position', new THREE.InterleavedBufferAttribute(this.at, 3, 0));
    this.fullIndex = index;
    this.solid.setIndex(new THREE.BufferAttribute(index.slice(), 1));
    this.places = new THREE.DataTexture(this.position, this.W, this.H, THREE.RGBAFormat, THREE.FloatType);
    this.facing = new THREE.DataTexture(facing, this.W, this.H);
    this.facing.needsUpdate = true;
    this.target = new THREE.WebGLRenderTarget(this.W, this.H, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    // The ground's patch is worked out in the second of these and shown once it is finished.
    this.patches = [0, 1].map(() => new THREE.WebGLRenderTarget(144, 100, { depthBuffer: false }));
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.Mesh(this.solid, new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide })));
    this.scene.children[0].frustumCulled = false;
    this.sweep = new Sweep(this.renderer, this.lite ? 768 : 1024);
    this.material = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, toneMapped: false,
      uniforms: { uFar: { value: this.sweep.depth }, uFarMatrix: { value: this.sweep.matrix }, uFrom: { value: new THREE.Vector3() }, uFloor: { value: 0 }, uPlaces: { value: this.places }, uFacing: { value: this.facing } },
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `uniform highp sampler2D uPlaces, uFacing; uniform highp sampler2DShadow uFar; uniform mat4 uFarMatrix; uniform vec3 uFrom; uniform float uFloor;
        void main() {
          ivec2 corner = ivec2(gl_FragCoord.xy);
          vec3 p = texelFetch(uPlaces, corner, 0).xyz, n = normalize(texelFetch(uFacing, corner, 0).xyz * 255.0 - 127.99); // never quite zero
          float facingIt = max(0.0, dot(n, uFrom));
          float open = textureLod(uFar, (uFarMatrix * vec4(p + n * 0.012 + uFrom * 0.006, 1.0)).xyz, 0.0);
          if (uFrom.y < 0.0) {
            // Light from below has bounced off the ground, which is dark under the Jeep.
            vec3 hit = p + uFrom * (max(0.0, p.y - uFloor) / -uFrom.y);
            vec2 q = max(abs(hit.xz - vec2(1.3, 0.0)) - vec2(1.75, 0.6), 0.0);
            open *= mix(0.12, 1.0, smoothstep(0.0, 1.3, length(q)));
          }
          gl_FragColor = vec4(vec2(facingIt * open, facingIt) * ${(18 / 255).toFixed(6)}, 0.0, 1.0);
        }`,
    });
    this.corners = new THREE.Scene();
    this.corners.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material));
    this.corners.children[0].frustumCulled = false;
    this.camera = new THREE.Camera();
    // Directions all round. 52 of them add up to a quarter of that times 18, just inside one byte.
    this.dirs = Array.from({ length: 52 }, (_, i) => {
      const y = 1 - (2 * (i + 0.5)) / 52, r = Math.sqrt(1 - y * y), a = i * 2.399963;
      return new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
    });
    this.skyShare = 1 / this.dirs.filter((d) => d.y > 0).reduce((s, d) => s + d.y, 0);
    this.next = -1;
    this.ready = false; // true once the first shading is on the model
  }

  /** What decides the shading: which doors are open and what is taken off or pulled apart. */
  key() {
    const { open, explode, topGone } = this.jeep, r = (v) => Math.round(v * 20);
    return [...Object.values(open).map(r), r(explode * 0.5), topGone].join();
  }

  /** Call every frame. Starts over once things have stopped moving; `hurry` when a new model has no shading yet. */
  update(hurry = false) {
    const key = this.key();
    if (key !== this.seen) {
      this.seen = key;
      this.still = 0;
      if (!hurry) return;
    }
    if (this.busy) return;
    if (this.next < 0) {
      if (this.done === key || (!hurry && ++this.still < 8)) return;
      this._begin();
      this.for = key;
    }
    const until = Math.min(this.dirs.length, this.next + (this.lite ? 2 : 4) * (hurry ? 4 : 1));
    while (this.next < until) this._look(this.dirs[this.next++]);
    if (this.next < this.dirs.length) return;
    this.next = -1;
    this.done = this.for;
    this._finish();
  }

  /** Gather every piece where it is now, in the model's frame. */
  _begin() {
    const p = this.position, ix = this.solid.index.array;
    let low = 1e9;
    for (const part of this.parts) {
      const e = part.piece.node.matrix.elements, s = part.position, gone = !part.piece.node.visible && part.piece.owner !== 'body';
      for (let i = 0, o = part.first * 4; i < s.length; i += 3, o += 4) {
        const x = s[i], y = s[i + 1], z = s[i + 2];
        p[o] = e[0] * x + e[4] * y + e[8] * z + e[12];
        p[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
        p[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
        if (p[o + 1] < low) low = p[o + 1];
      }
      if (gone) ix.fill(part.first, part.start, part.end);
      else ix.set(this.fullIndex.subarray(part.start, part.end), part.start);
    }
    this.at.needsUpdate = this.places.needsUpdate = true;
    this.solid.index.needsUpdate = true;
    this.floor = this.jeep.explode > 0.02 ? low : Math.max(-0.4, low);
    this.material.uniforms.uFloor.value = this.floor;
    this.under = new Accumulate(this.renderer, this.patches[1], `vec3 place(vec2 uv) { return vec3(${PATCH.x} + (uv.x - 0.5) * ${2 * PATCH.w}, ${(this.floor + 0.02).toFixed(3)}, (uv.y - 0.5) * ${(2 * PATCH.h).toFixed(1)}); }`, {});
    const r = this.renderer, was = r.getRenderTarget(), c = r.getClearColor(new THREE.Color()), a = r.getClearAlpha();
    r.setRenderTarget(this.target);
    r.setClearColor(0, 1);
    r.clear();
    r.setClearColor(c, a);
    r.setRenderTarget(was);
    this.next = 0;
  }

  _look(d) {
    const r = this.renderer, wide = this.jeep.explode > 0.02 ? 5.2 : 3.1;
    this.sweep.look(this.scene, new THREE.Vector3(1.35, 0.95 + (wide > 4 ? 0.8 : 0), 0), wide, d, 8);
    this.material.uniforms.uFrom.value.copy(d);
    const was = r.getRenderTarget(), clear = r.autoClear;
    r.setRenderTarget(this.target);
    r.autoClear = false;
    r.render(this.corners, this.camera);
    r.setRenderTarget(was);
    r.autoClear = clear;
    if (d.y > 0) this.under.add(this.sweep, d.y * this.skyShare);
  }

  async _finish() {
    this.under.dispose();
    this.patches.reverse();
    this.outdoors.uniforms.uPatch.value = this.patches[0].texture;
    this.busy = true;
    const out = new Uint8Array(this.W * this.H * 4);
    try {
      await this.renderer.readRenderTargetPixelsAsync(this.target, 0, 0, this.W, this.H, out);
    } catch {
      // The graphics card has reset. The page carries on with the shading it has.
      this.ready = true;
      return;
    } finally {
      this.busy = false;
    }
    if (this.gone) return;
    this.ready = true;
    for (const part of this.parts) {
      const a = part.shade.array;
      for (let i = 0; i < part.verts; i++) {
        const o = (part.first + i) * 4;
        a[i * 4 + 3] = 127 * Math.min(1, out[o + 1] ? out[o] / out[o + 1] : 1);
      }
      part.shade.needsUpdate = true;
    }
  }

  dispose() {
    this.gone = true;
    this.solid.dispose();
    this.corners.children[0].geometry.dispose();
    this.places.dispose();
    this.facing.dispose();
    this.sweep.dispose();
    this.target.dispose();
    for (const p of this.patches) p.dispose();
    this.material.dispose();
  }
}
