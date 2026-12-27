// Draws the winch line, the hook, and the strap round the tree or rock.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { M8000 } from './winch.js';

const RINGS = 112, SIDES = 6, EDGE = 40; // corners along the line, round it, and along the strap
const BAND = 0.07; // m, how wide the strap is
const UP = new THREE.Vector3(0, 1, 0);

export class WinchView {
  constructor(outdoors) {
    this.object = new THREE.Group();
    this.object.visible = false;
    const strip = (rows, columns) => {
      const g = new THREE.BufferGeometry(), index = [], n = columns + 1;
      for (const name of ['position', 'normal']) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(rows * n * 3), 3).setUsage(THREE.DynamicDrawUsage));
      for (let k = 1; k < rows; k++) {
        for (let i = 0; i < columns; i++) {
          const o = k * n + i, low = o - n;
          index.push(low, o, low + 1, low + 1, o, o + 1);
        }
      }
      return g.setIndex(index);
    };
    const add = (geometry, material, key) => {
      const mesh = new THREE.Mesh(geometry, outdoors.light(material, { key }));
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.object.add(mesh);
      return mesh;
    };
    this.line = add(strip(RINGS, SIDES), new THREE.MeshStandardMaterial({ color: 0x8b8f92, roughness: 0.45, metalness: 0.5 }), 'winch line');
    this.strap = add(strip(EDGE + 1, 1), new THREE.MeshLambertMaterial({ color: 0xb9a468, side: THREE.DoubleSide }), 'winch strap');
    // The hook, with the eye of the line on one side and the shackle of the strap on the other. It points along +Y.
    const parts = [
      new THREE.TorusGeometry(0.032, 0.01, 8, 18, 4.6).rotateZ(-0.7).translate(0, 0.075, 0), new THREE.CylinderGeometry(0.011, 0.014, 0.05, 10).translate(0, 0.018, 0),
      new THREE.TorusGeometry(0.019, 0.007, 8, 14).translate(0, -0.02, 0), new THREE.TorusGeometry(0.03, 0.009, 8, 16, Math.PI).rotateY(1.2).translate(0, 0.095, 0),
    ];
    this.hook = add(mergeGeometries(parts), new THREE.MeshStandardMaterial({ color: 0x9c2414, roughness: 0.5, metalness: 0.3 }), 'winch hook');
  }

  /** `pixel` is how wide a pixel of the picture is at one metre from the camera. */
  update(winch, jeep, eye, pixel) {
    const on = (this.object.visible = Boolean(winch?.anchor));
    jeep.unreel(on);
    if (!on) return;
    const path = this._hang(winch, jeep), P = this.line.geometry.attributes.position, N = this.line.geometry.attributes.normal;
    const way = new THREE.Vector3(), side = new THREE.Vector3(), over = new THREE.Vector3(), n = new THREE.Vector3();
    path.forEach((p, k) => {
      way.subVectors(path[Math.min(RINGS - 1, k + 1)], path[Math.max(0, k - 1)]).normalize();
      side.crossVectors(way, UP).normalize();
      over.crossVectors(side, way);
      // From far away it would be thinner than a pixel and flicker.
      const r = Math.max(M8000.thick / 2, 0.55 * pixel * p.distanceTo(eye));
      for (let i = 0; i <= SIDES; i++) {
        const a = (i / SIDES) * 2 * Math.PI, o = k * (SIDES + 1) + i;
        n.copy(side).multiplyScalar(Math.cos(a)).addScaledVector(over, Math.sin(a));
        N.setXYZ(o, n.x, n.y, n.z);
        P.setXYZ(o, p.x + n.x * r, p.y + n.y * r, p.z + n.z * r);
      }
    });
    P.needsUpdate = N.needsUpdate = true;
    const end = path.at(-1);
    this.hook.position.copy(end).addScaledVector(way.subVectors(end, path.at(-3)).normalize(), -0.02);
    this.hook.quaternion.setFromUnitVectors(UP, way);
    this._strap(winch, end.clone().addScaledVector(way, 0.09));
  }

  /** Points along the line. A slack one hangs through and lies on the ground. */
  _hang({ path, out, length, smooth, terrain }, jeep) {
    const top = (x, z) => (terrain.top ? terrain.top(x, z) : terrain.heightAt(x, z));
    const V = path.map((p) => new THREE.Vector3(...p)), spans = V.slice(1).map((p, i) => p.distanceTo(V[i])), all = spans.reduce((a, b) => a + b, 0);
    const longest = Math.max(...spans), slack = Math.max(0, out - length), sag = Math.sqrt((3 * longest * slack) / 8) + (M8000.weight * 9.81 * longest ** 2) / (8 * Math.max(200, smooth));
    // Every corner gets a point, or the line would cut through what it bends round. The long pieces share the rest.
    const spare = RINGS - 1 - V.length, each = spans.map((l) => Math.floor((spare * l) / all)), points = [];
    each[spans.indexOf(longest)] += spare - each.reduce((a, b) => a + b, 0);
    each.forEach((n, i) => {
      for (let k = 0; k <= n; k++) {
        const t = k / (n + 1), p = V[i].clone().lerp(V[i + 1], t), low = p.y - 4 * sag * (spans[i] / longest) ** 2 * t * (1 - t);
        if (low < p.y) p.y = Math.min(p.y, Math.max(low, top(p.x, p.z) + 0.012));
        points.push(p);
      }
    });
    points.push(V.at(-1).clone());
    const { drum, fairlead } = jeep.spec;
    points.unshift(new THREE.Vector3(...(drum ?? fairlead)).applyMatrix4(jeep.object.matrix));
    return points;
  }

  /** Round the back of the anchor, and both ends to the hook. */
  _strap(winch, hook) {
    const [x, y, z] = winch.middle(), hx = hook.x - x, hz = hook.z - z, far = Math.hypot(hx, hz), front = Math.atan2(hz, hx);
    const loop = [];
    for (let i = 0; i <= EDGE; i++) {
      const a = (i / EDGE) * 2 * Math.PI, dx = Math.cos(front + a), dz = Math.sin(front + a), r = winch.edge(dx, dz) + 0.008;
      // Near the hook the strap leaves the anchor and runs straight to it.
      const off = Math.min(a, 2 * Math.PI - a), leaves = Math.acos(Math.min(1, r / far));
      const reach = off < leaves ? r / Math.cos(leaves - off) : r, t = off < leaves ? (1 - off / leaves) ** 2 : 0;
      loop.push([x + dx * reach, y + (hook.y - y) * t, z + dz * reach, dx, dz, BAND * (1 - 0.75 * t)]);
    }
    const P = this.strap.geometry.attributes.position, N = this.strap.geometry.attributes.normal;
    loop.forEach(([px, py, pz, dx, dz, wide], k) => {
      for (const i of [0, 1]) {
        P.setXYZ(k * 2 + i, px, py + (i - 0.5) * wide, pz);
        N.setXYZ(k * 2 + i, dx, 0, dz);
      }
    });
    P.needsUpdate = N.needsUpdate = true;
  }

  dispose() {
    this.object.removeFromParent();
    for (const { geometry, material } of this.object.children) {
      geometry.dispose();
      material.dispose();
    }
  }
}
