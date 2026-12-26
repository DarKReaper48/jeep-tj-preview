// Draws the Jeep. Bodies are merged into one mesh per piece and appearance, and every frame
// each piece is placed from the suspension, steering and hinge positions. Every corner carries how
// much light from around reaches it (`shade`, filled in by JeepShade in light.js).
import * as THREE from 'three';
import { planeOf, readModel, readRig, verticesOf } from './model.js';
import { FINISH, GAUGES, NO_SHADOW, PARTS, SHELL, VEHICLE } from './config.js';
import { Tread } from './tread.js';

const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const ease = (t) => t * t * (3 - 2 * t);

// How far each assembly moves in the exploded view, on top of spreading from the middle.
const EXPLODE = {
  '01 Chassis': [0, 0, 0], '02 Suspension': [0, -0.32, 0], '03 Drivetrain': [0, 0.42, 0], '04 Wheels': [0, -0.32, 0],
  '05 Body': [0, 1.15, 0], '06 Armour': [0, 0.35, 0], '07 Interior': [0, 0.95, 0], '08 Lines + hoses': [0, 0.1, 0],
};
const LAMPS = ['headlight', 'tailLight', 'brakeLight', 'marker'];

export class Jeep {
  /** `outdoors` lights it (see light.js); `lite` trades fine detail for speed on phones. */
  static async load(buffer, outdoors, { lite = false } = {}) {
    const model = await readModel(buffer);
    const rig = readRig(model);
    if (!rig.wheels.frontL || !rig.wheels.rearL || rig.spec.front.links.length < 4 || rig.spec.rear.links.length < 4) {
      throw new Error('This export is missing: ' + rig.missing.join(', '));
    }
    return new Jeep(model, rig, outdoors, lite);
  }

  constructor(model, rig, outdoors, lite) {
    this.outdoors = outdoors;
    this.info = model.info;
    this.rig = rig;
    this.lite = lite;
    this.level = 0;
    this.cells = lite ? [0.01, 0.03] : [0.006, 0.024]; // metres, for the simpler meshes
    this.box = model.box;
    this.object = new THREE.Group();
    this.object.matrixAutoUpdate = false;
    this.pieces = [];
    this.materials = new Map();
    this.open = {}; // hinge id -> 0..1, eased toward target
    this.target = {};
    this.swing = {}; // free motion of open doors
    for (const id of [...Object.keys(rig.hinges), 'hardtop']) this.open[id] = this.target[id] = 0;
    this.explode = 0;
    this.xray = false;
    this.hidden = new Set();
    this._owners = new Map();
    this.wheels = [rig.wheels.frontL, rig.wheels.frontR, rig.wheels.rearL, rig.wheels.rearR]; // as the simulator has them
    this.tread = new Tread(this.wheels);
    this._ghost = ghostMaterial();
    // Drawn first, so only the nearest layer of the shell shows.
    this._ghostDepth = ghostMaterial();
    this._ghostDepth.colorWrite = false;
    this._ghostDepth.depthWrite = true;
    // A picked part is tinted, and shows faintly through whatever is in front of it.
    const blue = { color: 0x1d6fd8, transparent: true, depthWrite: false };
    this._mark = [
      new THREE.MeshBasicMaterial({ ...blue, opacity: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
      new THREE.MeshBasicMaterial({ ...blue, opacity: 0.22, depthTest: false }),
    ];
    this._build(model);
    this._prepare(model);
    this._headlights();
  }

  /**
   * Headlights that throw shadows: one for each lamp, or a single one for the pair on phones. They stay in
   * the scene when off, because adding a light would make every surface's shader build again.
   */
  _headlights() {
    this.beams = [];
    this.glows = [];
    const nose = this.pieces.reduce((x, p) => (/^(body|hood)$/.test(p.owner) ? Math.min(x, p.box.min.x) : x), Infinity);
    const at = this.lampAt, middle = at.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(at.length || 1);
    for (const p of this.lite ? [middle.setZ(0)] : at.length ? at : [middle]) {
      const beam = new THREE.SpotLight(0xffe2bd, 0, 70, SWEEP, 1, FADE);
      beam.map = beamTexture();
      beam.castShadow = true;
      beam.position.copy(p).setX(p.x - 0.1);
      beam.target.position.copy(p).setX(p.x - 10);
      const s = beam.shadow;
      s.mapSize.setScalar(this.lite ? 768 : 2048);
      // Starts beyond the bumper. A lamp is as wide as a hand is long, so what stands right in front of it only
      // dims the ground close by (see beamTexture) and draws no outline there.
      s.camera.near = Math.max(0.12, beam.position.x - nose);
      s.bias = -0.0005;
      s.normalBias = 0.03;
      s.radius = this.lite ? 1.6 : 3;
      s.autoUpdate = false;
      this.beams.push(beam);
      this.object.add(beam, beam.target);
    }
    for (const lens of this.lenses) this.glows.push(new Glare(lens));
    // The red the tail lamps leave on the ground behind.
    if (this.lite || !this.tailAt.length) return;
    const c = this.tailAt.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(this.tailAt.length);
    this.tail = new THREE.SpotLight(0xff1606, 0, 7, 1.2, 1, 2);
    this.tail.position.set(c.x + 0.05, c.y, 0);
    this.tail.target.position.set(c.x + 2, c.y - 0.9, 0);
    this.object.add(this.tail, this.tail.target);
  }

  /** The glare of the headlights, for the camera about to look at them. */
  glare(camera, dt) {
    for (const g of this.glows) g.update(camera, dt, this._lit ? this._dark : -1);
  }

  _material(source, lamp, wheel = -1) {
    const key = source.name + (lamp ? ':' + lamp : wheel < 0 ? '' : ':tire' + wheel);
    if (this.materials.has(key)) return this.materials.get(key);
    const f = FINISH[source.name] ?? {};
    const glass = source.transparent;
    const Kind = f.clearcoat ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
    const m = new Kind({
      name: key,
      color: source.color.clone(),
      metalness: source.metalness,
      roughness: Math.max(0.04, source.roughness),
    });
    for (const [k, v] of Object.entries(f)) k === 'color' ? m.color.setHex(v) : (m[k] = v);
    if (glass) {
      m.transparent = true;
      m.depthWrite = false;
      m.opacity = f.opacity ?? 0.35;
      m.envMapIntensity = 1.6;
    }
    if (lamp) {
      m.emissive = new THREE.Color({ headlight: 0xfff2d6, tailLight: 0xff1408, brakeLight: 0xff1408, marker: 0xff8a10 }[lamp]);
      m.emissiveIntensity = 0;
    }
    this.outdoors.light(m, { own: true, key: glass ? 'glass' : '' });
    if (wheel >= 0) {
      m.defines.TIRE = '';
      this.tread.bend(m, wheel);
    }
    this.materials.set(key, m);
    return m;
  }

  _build(model) {
    const groups = new Map();
    for (const b of model.bodies) {
      const owner = this.rig.owners.get(b);
      const key = owner + '|' + b.path;
      if (!groups.has(key)) groups.set(key, { owner, path: b.path, component: b.component, assembly: b.assembly, list: [] });
      groups.get(key).list.push(b);
    }
    const normal = new THREE.Matrix3(), n = new THREE.Vector3();
    for (const g of groups.values()) {
      const piece = { ...g, node: new THREE.Group(), bodies: [], meshes: [], box: new THREE.Box3() };
      piece.node.matrixAutoUpdate = false;
      piece.node.name = g.path;
      const byMaterial = new Map(), wheel = this.wheels.findIndex((w) => w.id === g.owner);
      for (const b of g.list) {
        const lamp = LAMPS.find((l) => PARTS[l].test(b.name));
        const m = this._material(b.material, lamp, PARTS.tire.test(b.name) ? wheel : -1);
        if (!byMaterial.has(m)) byMaterial.set(m, []);
        byMaterial.get(m).push(b);
        piece.box.union(b.box);
      }
      for (const [material, list] of byMaterial) {
        const verts = list.reduce((s, b) => s + b.geometry.attributes.position.count, 0);
        let position = new Float32Array(verts * 3), normals = new Int8Array(verts * 4), vo = 0;
        const more = { first: verts, position: [], normals: [] }; // corners only the simpler meshes have
        for (const b of list) {
          const nor = b.geometry.attributes.normal, idx = b.geometry.index, count = nor.count;
          position.set(verticesOf(b), vo * 3);
          normal.getNormalMatrix(b.matrix);
          const flip = b.matrix.determinant() < 0;
          for (let i = 0; i < count; i++) {
            n.fromBufferAttribute(nor, i).applyMatrix3(normal).normalize();
            normals[(vo + i) * 4] = n.x * 127;
            normals[(vo + i) * 4 + 1] = n.y * 127;
            normals[(vo + i) * 4 + 2] = n.z * 127;
          }
          const full = new Uint32Array(idx.count);
          for (let i = 0; i < idx.count; i += 3) {
            full[i] = vo + idx.getX(i);
            full[i + 1] = vo + idx.getX(i + (flip ? 2 : 1));
            full[i + 2] = vo + idx.getX(i + (flip ? 1 : 2));
          }
          const body = { name: b.name, mesh: piece.meshes.length, box: b.box, piece };
          body.index = [full, simplify(position, normals, full, vo, count, this.cells[0], more, true), simplify(position, normals, full, vo, count, this.cells[1], more)];
          piece.bodies.push(body);
          vo += count;
        }
        position = joined(position, more.position);
        normals = joined(normals, more.normals);
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
        for (let i = 3; i < normals.length; i += 4) normals[i] = 127;
        const packed = new THREE.InterleavedBuffer(normals, 4);
        geometry.setAttribute('normal', new THREE.InterleavedBufferAttribute(packed, 3, 0, true));
        geometry.setAttribute('shade', new THREE.InterleavedBufferAttribute(packed, 1, 3, true));
        geometry.computeBoundingSphere();
        const mesh = new THREE.Mesh(geometry, material);
        mesh.userData.solid = material;
        mesh.castShadow = !material.transparent && !NO_SHADOW.test(g.path);
        mesh.receiveShadow = !material.transparent;
        if (material.transparent) mesh.renderOrder = 2;
        if (wheel >= 0 && PARTS.tire.test(list[0].name)) mesh.customDepthMaterial = this.tread.shadow(wheel);
        // One index buffer holds every level; the draw range picks one just before each draw.
        mesh.onBeforeRender = () => this._use(mesh, this.level);
        mesh.onBeforeShadow = () => this._use(mesh, 2);
        piece.meshes.push(mesh);
        piece.node.add(mesh);
        this._reindex(piece, piece.meshes.length - 1);
      }
      // Exploded view: spread from the middle, then lift by assembly.
      const c = piece.box.getCenter(new THREE.Vector3());
      const lift = EXPLODE[g.assembly] ?? [0, 0.4, 0];
      piece.offset = new THREE.Vector3((c.x - 1.3) * 0.55 + lift[0], (c.y - 0.9) * 0.5 + lift[1], c.z * 0.75 + lift[2]);
      if (/^door/.test(g.owner)) piece.offset.z += Math.sign(c.z) * 0.55;
      if (g.owner === 'hood') piece.offset.y += 0.35;
      if (g.owner === 'hardtop' || g.owner === 'liftgate') piece.offset.y += 0.9;
      if (g.owner === 'carrier') piece.offset.x += 0.7;
      if (g.owner === 'tailgate') piece.offset.x += 0.35;
      this.pieces.push(piece);
      this.object.add(piece.node);
    }
  }

  /** Work out the fixed parts of every moving transform once. */
  _prepare(model) {
    const rig = this.rig;
    // Tie rod ends sit on the knuckle arms.
    if (rig.tieRod.length) {
      const b = rig.tieRod[0].box, c = b.getCenter(new THREE.Vector3());
      this._tie = { L: new THREE.Vector3(c.x, c.y, b.max.z - 0.03), R: new THREE.Vector3(c.x, c.y, b.min.z + 0.03) };
    }
    // Drag link: from the pitman arm tip to the passenger-side steering arm.
    if (rig.dragLink.length && rig.pitman.length) {
      const v = verticesOf(rig.dragLink[0]);
      const box = rig.dragLink[0].box;
      const endAt = (z) => {
        const sum = new THREE.Vector3();
        let k = 0;
        for (let i = 0; i < v.length; i += 3) if (Math.abs(v[i + 2] - z) < 0.035) { sum.add(new THREE.Vector3(v[i], v[i + 1], v[i + 2])); k++; }
        return sum.divideScalar(k);
      };
      const tip = endAt(box.max.z - 0.02), arm = endAt(box.min.z + 0.02);
      const p = rig.pitman[0].box, pc = p.getCenter(new THREE.Vector3());
      const far = Math.abs(p.min.x - tip.x) > Math.abs(p.max.x - tip.x) ? p.min.x + 0.03 : p.max.x - 0.03;
      this._drag = { tip, arm, pivot: new THREE.Vector3(far, pc.y, pc.z), length: tip.distanceTo(arm) };
    }
    // The steering column's axis is the flat direction of the wheel rim.
    const rim = rig.steeringWheel.find((b) => PARTS.steeringRim.test(b.name));
    if (rim) {
      const { centre, normal } = planeOf(verticesOf(rim));
      if (normal.x < 0) normal.negate(); // toward the driver
      this._column = { centre, normal };
    }
    const middles = (bodies) => bodies.map((b) => b.box.getCenter(new THREE.Vector3()));
    this.lenses = this.pieces.flatMap((p) => p.bodies).filter((b) => PARTS.headlightLens.test(b.name));
    this.lampAt = middles(this.lenses);
    this.tailAt = middles(model.bodies.filter((b) => PARTS.tailLight.test(b.name)));
    // Where the driver's eyes are: above the driver's seat cushion, behind the wheel.
    const seat = this.pieces.find((p) => PARTS.driverSeat.test(p.component) && p.box.getCenter(new THREE.Vector3()).z > 0);
    const s = seat ? seat.box : null;
    this.eye = s ? new THREE.Vector3(s.min.x * 0.35 + s.max.x * 0.65, Math.min(s.max.y + 0.02, 1.62), (s.min.z + s.max.z) / 2) : new THREE.Vector3(1.7, 1.58, 0.36);
    // Boxes other objects bump into.
    const span = (list) => list.reduce((b, p) => b.union(p.box), new THREE.Box3());
    const lower = span(this.pieces.filter((p) => ['body', 'hood', 'doorL', 'doorR', 'tailgate'].includes(p.owner) && /^0[156]/.test(p.assembly) && !/Tub|Windshield/.test(p.component)));
    const upper = span(this.pieces.filter((p) => p.owner === 'hardtop'));
    const spare = span(this.pieces.filter((p) => p.owner === 'carrier'));
    this.bumpers = [];
    const add = (b) => !b.isEmpty() && this.bumpers.push({ centre: b.getCenter(new THREE.Vector3()).toArray(), half: b.getSize(new THREE.Vector3()).multiplyScalar(0.5).toArray() });
    if (!lower.isEmpty()) {
      lower.min.y = Math.max(lower.min.y, 0.6);
      lower.max.y = Math.min(lower.max.y, 1.22);
      lower.min.z = Math.max(lower.min.z, -0.8);
      lower.max.z = Math.min(lower.max.z, 0.8);
      add(lower);
    }
    add(upper);
    add(spare);
  }

  get spec() {
    return this.rig.spec;
  }

  /** Names of features this export supports. */
  has(id) {
    return id === 'hardtop' ? this.pieces.some((p) => p.owner === 'hardtop') : id in this.rig.hinges;
  }

  /** Radians from closed including free swing, or metres of hardtop lift. */
  travel(id) {
    const h = this.rig.hinges[id];
    return (h ? Math.abs(h.open) : 1.7) * ease(this.open[id] ?? 0) + (this.swing[id]?.a ?? 0);
  }

  /** Ease hinges toward their targets. `kick` is the body's acceleration, so open doors swing. */
  animate(dt, kick = [0, 0, 0]) {
    const speeds = { hood: 1.5, doorL: 1.7, doorR: 1.7, carrier: 0.9, tailgate: 1.1, liftgate: 1.2, hardtop: 0.75 };
    for (const id in this.open) {
      let goal = this.target[id];
      // The tailgate waits for the tire carrier to be out of the way, and the other way round.
      if (id === 'tailgate' && goal && 'carrier' in this.open && this.open.carrier < 0.55) goal = 0;
      if (id === 'carrier' && !goal && this.open.tailgate > 0.05) goal = Math.max(goal, Math.min(1, this.open.carrier));
      if (id === 'liftgate' && goal && 'carrier' in this.open && this.open.carrier < 0.5) goal = 0;
      if (id === 'carrier' && !goal && this.open.liftgate > 0.35) goal = this.open.carrier;
      const d = goal - this.open[id];
      this.open[id] += Math.sign(d) * Math.min(Math.abs(d), dt * (speeds[id] ?? 1.2));
    }
    for (const id of ['doorL', 'doorR']) {
      const s = (this.swing[id] ??= { a: 0, v: 0 });
      const loose = this.open[id] > 0.98 ? 1 : 0;
      // Braking throws an open door forward and cornering pushes it about; the check strap pulls it back.
      const side = id === 'doorL' ? 1 : -1;
      const push = loose * (kick[0] * 0.5 - side * kick[2] * 0.22);
      s.v += (-26 * s.a - 3.2 * s.v + push) * dt;
      s.a = Math.min(0.22, Math.max(-0.45, s.a + s.v * dt)) * (loose || Math.exp(-dt * 9));
    }
  }

  /** Place every piece. `state` is the simulator, or anything with the same axles and wheels. */
  pose(state) {
    const M = this._owners;
    M.clear();
    const id = new THREE.Matrix4();
    M.set('body', id);
    const rig = this.rig;
    const axle = {};
    for (const end of ['front', 'rear']) {
      const a = state[end], R = a.R;
      axle[end] = new THREE.Matrix4().set(
        R[0], R[1], R[2], a.pos[0], R[3], R[4], R[5], a.pos[1], R[6], R[7], R[8], a.pos[2], 0, 0, 0, 1,
      ).multiply(new THREE.Matrix4().makeTranslation(-a.centre[0], -a.centre[1], -a.centre[2]));
      M.set('axle.' + end, axle[end]);
    }
    const knuckle = {};
    const fall = new THREE.Vector3(-state.R[3], -state.R[4], -state.R[5]);
    state.wheels.forEach((w, i) => {
      const end = i < 2 ? 'front' : 'rear', side = i % 2 ? 'R' : 'L';
      const spec = rig.wheels[end + side];
      let m = axle[end];
      if (end === 'front') {
        knuckle[side] = m.clone().multiply(turnAbout(V(spec.kingpin), Y, w.steer));
        m = knuckle[side];
        M.set('knuckle.' + side, m);
      }
      const placed = m.clone().multiply(turnAbout(V(spec.centre), Z, w.angle % (Math.PI * 2)));
      M.set(spec.id, placed);
      this.tread.read(i, w.tire, placed, fall);
    });
    if (this._tie) {
      M.set('tieRod', between(this._tie.L, this._tie.R, this._tie.L.clone().applyMatrix4(knuckle.L), this._tie.R.clone().applyMatrix4(knuckle.R)));
    }
    if (this._drag) {
      const { tip, arm, pivot, length } = this._drag;
      const goal = arm.clone().applyMatrix4(knuckle.R);
      // Turn the pitman arm until the drag link is its true length.
      const at = (a) => tip.clone().sub(pivot).applyAxisAngle(Y, a).add(pivot);
      let lo = -0.9, hi = 0.9;
      const f = (a) => at(a).distanceTo(goal) - length;
      if (f(lo) * f(hi) < 0) {
        const up = f(hi) > 0;
        for (let k = 0; k < 18; k++) {
          const mid = (lo + hi) / 2;
          if (f(mid) > 0 === up) hi = mid;
          else lo = mid;
        }
      } else lo = hi = 0;
      M.set('pitmanArm', turnAbout(pivot, Y, lo));
      M.set('dragLink', between(tip, arm, at(lo), goal));
    }
    if (this._column) M.set('steeringWheel', turnAbout(this._column.centre, this._column.normal, (state.steer ?? 0) * VEHICLE.steeringRatio));
    for (const [name, n] of Object.entries(rig.needles)) {
      const g = GAUGES[name], turn = Math.max(0, (state[name] ?? 0) - g.rest) * g.sweep;
      M.set(`needle.${name}`, turnAbout(n.pivot, n.normal, -turn * (Math.PI / 180)));
    }
    for (const l of rig.links) M.set(l.id, between(V(l.frame), V(l.axle), V(l.frame), V(l.axle).applyMatrix4(axle[l.end])));
    for (const s of rig.shocks) {
      const up = V(s.upper), low = V(s.lower), now = V(s.lower).applyMatrix4(axle[s.end]);
      M.set('shockShaft.' + s.name, between(up, low, up, now));
      M.set('shockBody.' + s.name, between(low, up, now, up));
    }
    for (const c of rig.coils) {
      const up = V(c.upper), low = V(c.lower).applyMatrix4(axle[c.end]);
      const d = up.clone().sub(low).divideScalar(c.upper[1] - c.lower[1]);
      const m = new THREE.Matrix4().makeBasis(X, d, Z);
      m.setPosition(low.sub(V(c.lower).applyMatrix4(m)));
      M.set(c.id, m);
      if (!c.foam) continue;
      // The bump stop in the coil hangs from the frame, and is squashed from below once its cup lands on the axle.
      const { id: foam, gap, length, top } = c.foam, squeeze = (c.upper[1] - c.lower[1]) * (1 - m.elements[5]) - gap;
      const left = Math.max(0.15, 1 - Math.max(0, squeeze) / length);
      M.set(foam, new THREE.Matrix4().makeScale(1, left, 1).setPosition(0, top * (1 - left), 0));
    }
    for (const s of rig.shafts) {
      const a = V(s.frame), b = V(s.axle), now = b.clone().applyMatrix4(axle[s.end]);
      const i = s.end === 'front' ? 0 : 2;
      const spin = ((state.wheels[i].angle + state.wheels[i + 1].angle) / 2) * VEHICLE.axleRatio;
      const turn = turnAbout(a, b.clone().sub(a).normalize(), spin % (Math.PI * 2));
      M.set('shaftCase.' + s.name, between(a, b, a, now).multiply(turn));
      M.set('shaftAxle.' + s.name, between(b, a, now, a).multiply(turn));
    }
    for (const [name, h] of Object.entries(rig.hinges)) {
      const angle = this.travel(name) * Math.sign(h.open);
      M.set(name, turnAbout(V(h.origin), V(h.axis), angle));
    }
    const off = ease(this.open.hardtop ?? 0);
    const lift = new THREE.Matrix4().makeTranslation(off * off * 0.8, off * 1.7, 0);
    M.set('hardtop', lift);
    if (M.has('liftgate')) M.set('liftgate', lift.clone().multiply(M.get('liftgate')));
    this.topGone = off > 0.995;

    const e = ease(this.explode);
    for (const p of this.pieces) {
      const m = M.get(p.owner) ?? id;
      p.node.matrix.copy(m);
      if (e > 0) {
        p.node.matrix.elements[12] += p.offset.x * e;
        p.node.matrix.elements[13] += p.offset.y * e;
        p.node.matrix.elements[14] += p.offset.z * e;
      }
      p.node.matrixWorldNeedsUpdate = true;
      const top = p.owner === 'hardtop' || p.owner === 'liftgate';
      p.node.visible = !(top && this.topGone && e < 0.01) && !(this.xray && p.assembly === '07 Interior');
    }
  }

  /** Position the whole Jeep from the simulator's body pose. */
  follow(sim) {
    const o = sim.origin();
    this.object.matrix.makeRotationFromQuaternion(new THREE.Quaternion(...sim.q)).setPosition(o[0], o[1], o[2]);
    this.object.matrixWorldNeedsUpdate = true;
  }

  /** Has any piece moved by a millimetre or so since this last said yes? */
  moved() {
    const all = [this.object, ...this.pieces.map((p) => p.node)], was = (this._was ??= new Float32Array(all.length * 16).fill(NaN));
    const moved = all.some(({ matrix }, i) => matrix.elements.some((v, k) => !(Math.abs(v - was[i * 16 + k]) < 0.0015)));
    if (moved) all.forEach(({ matrix }, i) => was.set(matrix.elements, i * 16));
    return moved;
  }

  setXray(on) {
    this.xray = on;
    for (const p of this.pieces) {
      if (!SHELL.test(p.assembly)) continue;
      for (const m of p.meshes) {
        m.material = on ? this._ghost : m.userData.solid;
        m.renderOrder = on ? 5 : m.userData.solid.transparent ? 2 : 0;
        if (on && !m.userData.depth) {
          const d = (m.userData.depth = new THREE.Mesh(m.geometry, this._ghostDepth));
          d.onBeforeRender = m.onBeforeRender;
          d.renderOrder = 4;
          p.node.add(d);
        }
        if (m.userData.depth) m.userData.depth.visible = on;
      }
    }
  }

  /** `dark` runs from 0 by day to 1 at night, when the same lamps look far brighter. */
  setLamps({ head, brake, dark = 0 }) {
    this._lit = head;
    this._dark = dark;
    for (const b of this.beams) {
      b.intensity = head ? (12 + 2000 * dark) * (this.lite ? 1.8 : 1) : 0;
      b.shadow.autoUpdate = head && dark > 0.02;
    }
    if (this.tail) this.tail.intensity = (brake ? 1.5 : head ? 0.22 : 0) * dark;
    const set = (lamp, v) => {
      for (const [k, m] of this.materials) if (k.endsWith(':' + lamp)) m.emissiveIntensity = v;
    };
    set('headlight', head ? 6 : 0);
    set('marker', head ? 1.6 : 0);
    set('tailLight', brake ? 1.5 : head ? 0.45 : 0);
    set('brakeLight', brake ? 1.5 : 0);
  }

  /** The body under a ray, or null. Skips hidden and see-through parts when `solidOnly`. */
  pick(ray) {
    let best = null, dist = Infinity;
    const inv = new THREE.Matrix4(), r = new THREE.Ray(), hit = new THREE.Vector3();
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (const p of this.pieces) {
      if (!p.node.visible || (this.xray && SHELL.test(p.assembly))) continue;
      r.copy(ray).applyMatrix4(inv.copy(p.node.matrixWorld).invert());
      if (!r.intersectsBox(p.box)) continue;
      for (const body of p.bodies) {
        if (this.hidden.has(body) || body.away || !r.intersectsBox(body.box)) continue;
        const pos = p.meshes[body.mesh].geometry.attributes.position.array, idx = body.index[0];
        for (let i = 0; i < idx.length; i += 3) {
          a.fromArray(pos, idx[i] * 3);
          b.fromArray(pos, idx[i + 1] * 3);
          c.fromArray(pos, idx[i + 2] * 3);
          if (!r.intersectTriangle(a, b, c, true, hit)) continue;
          // Distances compare across pieces because every matrix here is rigid.
          const d = hit.distanceTo(r.origin);
          if (d < dist) {
            dist = d;
            best = { body, point: hit.clone().applyMatrix4(p.node.matrixWorld) };
          }
        }
      }
    }
    return best;
  }

  /** Tint one body. Pass null to clear. */
  highlight(body) {
    this._glow?.forEach((m) => m.removeFromParent());
    this._glow = null;
    if (!body) return;
    const src = body.piece.meshes[body.mesh].geometry;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', src.attributes.position);
    g.setAttribute('normal', src.attributes.normal);
    g.setIndex(new THREE.BufferAttribute(body.index[0], 1));
    g.boundingSphere = src.boundingSphere;
    this._glow = this._mark.map((material) => new THREE.Mesh(g, material));
    this._glow.forEach((m) => (m.renderOrder = 8));
    body.piece.node.add(...this._glow);
  }

  setHidden(body, hide) {
    hide ? this.hidden.add(body) : this.hidden.delete(body);
    this._reindex(body.piece, body.mesh);
  }

  /** The end of the winch line is out at a tree or rock, or back at the bumper. */
  unreel(out) {
    if (out === Boolean(this.unreeled)) return;
    this.unreeled = out;
    for (const body of this.pieces.flatMap((p) => p.bodies)) {
      if (!PARTS.winchHook.test(body.name)) continue;
      body.away = out;
      this._reindex(body.piece, body.mesh);
    }
  }

  showAll() {
    const touched = new Set([...this.hidden].map((b) => b.piece));
    this.hidden.clear();
    for (const p of touched) p.meshes.forEach((_, i) => this._reindex(p, i));
  }

  /** Fill a mesh's index buffer with its visible bodies, once per level of detail. */
  _reindex(piece, i) {
    const mesh = piece.meshes[i];
    const keep = piece.bodies.filter((b) => b.mesh === i && !this.hidden.has(b) && !b.away);
    const out = new Uint32Array(keep.reduce((s, b) => s + b.index.reduce((t, x) => t + x.length, 0), 0));
    let o = 0;
    mesh.userData.ranges = [0, 1, 2].map((level) => {
      const start = o;
      for (const b of keep) {
        out.set(b.index[level], o);
        o += b.index[level].length;
      }
      return [start, o - start];
    });
    mesh.geometry.setIndex(new THREE.BufferAttribute(out, 1));
  }

  _use(mesh, level) {
    const [start, count] = mesh.userData.ranges[level];
    mesh.geometry.setDrawRange(start, count);
  }

  /** Drop to the simpler meshes once one screen pixel covers about as much as they give up. */
  setPixelSize(metres) {
    this.level = this.cells[0] < metres * (this.lite ? 2.4 : 1.1) ? 1 : 0;
  }

  dispose() {
    this.object.removeFromParent();
    for (const p of this.pieces) for (const m of p.meshes) m.geometry.dispose();
    for (const m of this.materials.values()) m.dispose();
    this.tread.dispose();
    for (const b of this.beams) b.dispose();
    for (const g of this.glows) g.dispose();
    this.tail?.dispose();
  }
}

function turnAbout(p, axis, angle) {
  const m = new THREE.Matrix4().makeRotationAxis(axis, angle);
  const q = p.clone().applyMatrix4(m);
  return m.setPosition(p.x - q.x, p.y - q.y, p.z - q.z);
}

/** Rigid move taking the line a-b onto the line from p toward q, with a landing on p. */
function between(a, b, p, q) {
  const from = b.clone().sub(a).normalize(), to = q.clone().sub(p).normalize();
  const m = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(from, to));
  const r = a.clone().applyMatrix4(m);
  return m.setPosition(p.x - r.x, p.y - r.y, p.z - r.z);
}

const SWEEP = 0.96; // radians from the middle of a beam to its edge
const FADE = 1.5; // light falls off a little slower than it really does, so near rock isn't bleached while far rock is dark
let beamMap;
/**
 * What a headlight throws on a wall: a bright middle, a wide spread below it and little above. It has faded away
 * before the edge of the picture on every side, so the ground shows no outline of the beam.
 */
function beamTexture() {
  if (beamMap) return beamMap;
  const n = 256, data = new Uint16Array(n * n * 4), reach = Math.tan(SWEEP), bump = (x, w) => Math.exp(-((x / w) ** 2));
  const half = THREE.DataUtils.toHalfFloat, one = half(1);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = ((i + 0.5) / n) * 2 - 1, y = ((j + 0.5) / n) * 2 - 1;
      const h = Math.atan(x * reach) * (180 / Math.PI), v = Math.atan(y * reach) * (180 / Math.PI);
      // The cut-off at the top steps up a little on the passenger side, and the ribbed lens leaves faint stripes.
      const cut = 1 / (1 + Math.exp((v - 0.4 - 1.1 / (1 + Math.exp(-h * 1.2))) * 1.6));
      const stripes = 1 + 0.07 * Math.sin(h * 2.1) + 0.05 * Math.sin(h * 5.3 + 1);
      const spot = bump(h - 0.8, 7) * bump(v + 1.8, 2.3), spread = 0.32 * bump(h, 20) * bump(v + 3.2, 4.2), near = 0.035 * bump(h, 27) * bump(v + 8, 11);
      const rim = Math.max(0, 1 - Math.hypot(x, y)) ** 0.7;
      const light = half(((spot + spread + near) * stripes * cut + 0.0015) * Math.min(1, rim * 1.6));
      data.set([light, light, light, one], (j * n + i) * 4);
    }
  }
  beamMap = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.HalfFloatType);
  beamMap.magFilter = beamMap.minFilter = THREE.LinearFilter;
  beamMap.needsUpdate = true;
  return beamMap;
}

/**
 * The glare around a lamp. It arises in the camera, not on the Jeep, so it's laid over the whole picture and is never
 * cut off by the body. It shows only while the camera can see the lamp: each frame the graphics card is asked
 * whether anything stands in front of a small unseen disc on the lens. The answer arrives a frame or two later.
 */
class Glare {
  constructor({ box, piece }) {
    const c = box.getCenter(new THREE.Vector3());
    this.sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(), color: 0xffe9c4, blending: THREE.AdditiveBlending, transparent: true, depthTest: false, depthWrite: false, fog: false,
    }));
    this.sprite.position.set(box.min.x, c.y, c.z);
    this.disc = new THREE.Mesh(new THREE.CircleGeometry(0.06, 12), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, transparent: true, fog: false }));
    this.disc.rotation.y = -Math.PI / 2; // faces the way the lamp shines
    this.disc.position.copy(this.sprite.position).x -= 0.006;
    this.sprite.renderOrder = this.disc.renderOrder = 9; // after glass
    this.disc.onBeforeRender = (renderer, _, camera) => this._ask(renderer.getContext(), camera);
    this.disc.onAfterRender = () => this._asked();
    this.sprite.visible = this.disc.visible = false;
    this.seen = false;
    this.shown = 0; // eased toward `seen`
    piece.node.add(this.disc, this.sprite);
  }

  /** `dark` runs from 0 by day to 1 at night, and is below 0 with the lamps off. It swells as the lamp points at the camera. */
  update(camera, dt, dark) {
    this.camera = camera;
    const { sprite, disc } = this;
    const eye = camera.position.clone().applyMatrix4(new THREE.Matrix4().copy(sprite.parent.matrixWorld).invert()).sub(sprite.position);
    const away = eye.length(), facing = dark < 0 ? 0 : Math.max(0, -eye.x / away) ** 3;
    disc.visible = facing > 0.01;
    if (!disc.visible) this.seen = false;
    disc.scale.setScalar(Math.max(1, away / 12)); // stays a few pixels wide from afar
    this._answer();
    this.shown += ((this.seen ? 1 : 0) - this.shown) * (1 - Math.exp(-dt * 16));
    sprite.visible = disc.visible && this.shown > 0.01;
    sprite.material.opacity = this.shown * facing * (0.22 + 0.6 * dark);
    sprite.scale.setScalar((0.6 + 0.8 * dark) * (0.5 + 0.5 * facing));
  }

  _ask(gl, camera) {
    if (this.waiting || camera !== this.camera) return;
    if (this.gl !== gl || !gl.isQuery(this.query)) [this.gl, this.query] = [gl, gl.createQuery()];
    gl.beginQuery(gl.ANY_SAMPLES_PASSED, this.query);
    this.asking = true;
  }

  _asked() {
    if (!this.asking) return;
    this.gl.endQuery(this.gl.ANY_SAMPLES_PASSED);
    this.asking = false;
    this.waiting = true;
  }

  _answer() {
    const { gl, query } = this;
    if (!this.waiting || !gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return;
    this.seen = !!gl.getQueryParameter(query, gl.QUERY_RESULT);
    this.waiting = false;
  }

  dispose() {
    this.gl?.deleteQuery(this.query);
    this.disc.geometry.dispose();
    this.disc.material.dispose();
    this.sprite.material.dispose();
  }
}

let glowMap;
/** A small bright middle in a wide, faint veil. Half floats, because eight bits show as rings against the night. */
function glowTexture() {
  if (glowMap) return glowMap;
  const n = 128, data = new Uint16Array(n * n * 4), mid = (n - 1) / 2, half = THREE.DataUtils.toHalfFloat;
  for (let i = 0; i < n * n; i++) {
    const r = Math.hypot((i % n) - mid, ((i / n) | 0) - mid) / mid;
    const v = half(Math.max(0, 1 - r) ** 2.5 * (0.18 / (1 + 6 * r) + 0.8 * Math.exp(-r * r * 45)));
    data.set([v, v, v, half(1)], i * 4);
  }
  glowMap = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.HalfFloatType);
  glowMap.magFilter = glowMap.minFilter = THREE.LinearFilter;
  glowMap.needsUpdate = true;
  return glowMap;
}

/** Frosted shell for the X-ray view: faint face on, bright at the edges. */
function ghostMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { color: { value: new THREE.Color(0xffffff) }, strength: { value: 1 } },
    vertexShader: `varying vec3 vN; varying vec3 vP;
      void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vP = p.xyz; gl_Position = projectionMatrix * p; }`,
    fragmentShader: `uniform vec3 color; uniform float strength; varying vec3 vN; varying vec3 vP;
      void main() { float f = 1.0 - abs(dot(normalize(vN), normalize(vP))); gl_FragColor = vec4(color, strength * (0.12 + 0.72 * pow(f, 2.4))); }`,
  });
}

const LONG = 3, TIP = 0.3; // a triangle this many cells long may not lean further than this from the surface it stands for

/**
 * A cheaper copy of a body, for far away and for shadows: corners that share a small cell
 * and face the same way become one, and triangles that vanish are dropped. A corner of a broad panel only joins one that
 * faces almost exactly its way. With the slope of a rounded edge it would put a bright patch across the whole panel.
 * Whichever way they face, all corners in a cell move to the same spot, or hairline gaps would open between them. Where
 * no corner that faces the right way stands on that spot, one is added to `more`. Where moving the corners would tip a
 * sliver of a triangle over, as along a rounded edge, they all stay where they are: it would show as a dark speck.
 */
export function simplify(position, normals, index, first, count, cell, more, sheets = false) {
  const cells = new Float64Array(count), side = new Uint8Array(count), sides = new Map(), spot = new Uint32Array(count), broad = new Uint8Array(count), sharp = new Set();
  for (let i = 0; i < count; i++) {
    const at = (k) => Math.round(position[(first + i) * 3 + k] / cell) + 2048, [x, y, z] = normals.subarray((first + i) * 4);
    const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
    cells[i] = (at(0) * 4096 + at(1)) * 4096 + at(2);
    side[i] = ax >= ay && ax >= az ? (x > 0 ? 0 : 1) : ay >= az ? (y > 0 ? 2 : 3) : z > 0 ? 4 : 5;
    sides.set(cells[i], sides.get(cells[i]) | (1 << side[i]));
  }
  const wide = (a, b, cells = 4) => {
    const x = position[a * 3] - position[b * 3], y = position[a * 3 + 1] - position[b * 3 + 1], z = position[a * 3 + 2] - position[b * 3 + 2];
    return x * x + y * y + z * z > (cells * cell) ** 2;
  };
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i], b = index[i + 1], c = index[i + 2];
    if (wide(a, b) || wide(b, c) || wide(c, a)) broad[a - first] = broad[b - first] = broad[c - first] = 1;
  }
  // Both faces of a thin sheet in one cell: with `sheets` they stay as far apart as they are, or one would show through the other.
  const thin = (v, of) => [0, 1, 2].map((k) => ((of >> (2 * k)) & 3) === 3 ? Math.round((position[v * 3 + k] / cell) * 8) : '').join();
  const settle = () => {
    const spots = new Map(), names = [];
    for (let i = 0; i < count; i++) {
      const v = first + i, of = sides.get(cells[i]), sheet = sheets && (of & (of >> 1)) & 21;
      const here = (names[i] = sharp.has(cells[i]) ? position.subarray(v * 3, v * 3 + 3).join() : sheet ? `${cells[i]} ${thin(v, of)}` : cells[i]), was = spots.get(here);
      // A broad panel stays in its own plane, and the small things on it move.
      if (was === undefined || broad[i] > broad[was - first]) spots.set(here, v);
    }
    for (let i = 0; i < count; i++) spot[i] = spots.get(names[i]);
  };
  settle();
  for (let tries = 0, before = -1; tries < 4 && sharp.size > before; tries++) {
    before = sharp.size;
    for (let i = 0; i < index.length; i += 3) {
      const a = index[i], b = index[i + 1], c = index[i + 2], A = spot[a - first], B = spot[b - first], C = spot[c - first];
      if (A === B || B === C || A === C || !(wide(A, B, LONG) || wide(B, C, LONG) || wide(C, A, LONG))) continue;
      if (faces(position, normals, A, B, C, a, b, c) < TIP && faces(position, normals, a, b, c, a, b, c) >= TIP) for (const v of [a, b, c]) sharp.add(cells[v - first]);
    }
    if (sharp.size > before) settle();
  }
  const slot = new Map(), swap = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    const v = first + i, to = spot[i], x = normals[v * 4], y = normals[v * 4 + 1], z = normals[v * 4 + 2];
    const key = to * 6 + side[i];
    if (!slot.has(key)) slot.set(key, []);
    const same = slot.get(key);
    let s = same.find((o) => !broad[i] || x * o.x + y * o.y + z * o.z > 0.995 * 127 * 127);
    if (!s) {
      let as = v;
      if ([0, 1, 2].some((k) => position[v * 3 + k] !== position[to * 3 + k])) {
        as = more.first + more.position.length / 3;
        more.position.push(position[to * 3], position[to * 3 + 1], position[to * 3 + 2]);
        more.normals.push(x, y, z, 127);
      }
      same.push((s = { x, y, z, as }));
    }
    swap[i] = s.as;
  }
  const out = new Uint32Array(index.length);
  let n = 0;
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] - first, b = index[i + 1] - first, c = index[i + 2] - first;
    if (spot[a] === spot[b] || spot[b] === spot[c] || spot[a] === spot[c]) continue;
    out[n++] = swap[a];
    out[n++] = swap[b];
    out[n++] = swap[c];
  }
  return out.slice(0, n);
}

/** How well a triangle from A to B to C lies along the surface that corners a, b and c came from: 1 is flat on it, below 0 is upside down. */
function faces(p, normals, A, B, C, a, b, c) {
  A *= 3; B *= 3; C *= 3; a *= 4; b *= 4; c *= 4;
  const ux = p[B] - p[A], uy = p[B + 1] - p[A + 1], uz = p[B + 2] - p[A + 2], vx = p[C] - p[A], vy = p[C + 1] - p[A + 1], vz = p[C + 2] - p[A + 2];
  const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
  const nx = normals[a] + normals[b] + normals[c], ny = normals[a + 1] + normals[b + 1] + normals[c + 1], nz = normals[a + 2] + normals[b + 2] + normals[c + 2];
  return (x * nx + y * ny + z * nz) / (Math.sqrt((x * x + y * y + z * z) * (nx * nx + ny * ny + nz * nz)) || 1);
}

/** A typed array with a plain list added at its end. */
function joined(array, list) {
  const all = new array.constructor(array.length + list.length);
  all.set(array);
  all.set(list, array.length);
  return all;
}
