// Reads the exported GLB and turns it into named, movable pieces plus the numbers the
// physics needs. Nothing here is specific to one export: parts are found by name (config.js)
// and every position comes from the file.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OUTLINE, PARTS } from './config.js';

const CM = 0.01;
/** Fusion point (cm, Z up) to model frame (m, Y up). */
const toModel = ([x, y, z]) => [x * CM, z * CM, -y * CM];
const dir = ([x, y, z]) => [x, z, -y];

/** Read a GLB into a flat list of bodies placed in the model frame. */
export async function readModel(buffer) {
  const gltf = await new GLTFLoader().parseAsync(buffer, '');
  const info = gltf.asset.extras?.fusion;
  if (!info) throw new Error('This GLB was not made by export_jeep_preview.py, so it has no joint data.');
  gltf.scene.updateMatrixWorld(true);

  // Flatten to a list of bodies with world matrices.
  const bodies = [];
  const occurrences = new Map();
  gltf.scene.traverse((node) => {
    if (!node.isMesh) return;
    const occ = node.parent;
    const path = occ.userData.path ?? '';
    const component = occ.userData.component ?? occ.userData.name ?? occ.name;
    const name = node.userData.name ?? node.name;
    const box = new THREE.Box3().copy(node.geometry.boundingBox ?? boundsOf(node.geometry)).applyMatrix4(node.matrixWorld);
    const body = { name, component, path, assembly: path.split(':')[0] || component, geometry: node.geometry, matrix: node.matrixWorld, material: node.material, box };
    bodies.push(body);
    if (!occurrences.has(path)) occurrences.set(path, { path, component, bodies: [], box: new THREE.Box3() });
    const o = occurrences.get(path);
    o.bodies.push(body);
    o.box.union(box);
  });
  return { info, bodies, occurrences, box: bodies.reduce((b, o) => b.union(o.box), new THREE.Box3()) };
}

function boundsOf(geometry) {
  geometry.computeBoundingBox();
  return geometry.boundingBox;
}

/** Exact world-space vertices of a body, as [x, y, z] triples. */
export function verticesOf(body) {
  const p = body.geometry.attributes.position;
  const out = new Float32Array(p.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) v.fromBufferAttribute(p, i).applyMatrix4(body.matrix).toArray(out, i * 3);
  return out;
}

/** Split a body into its separate lumps, each as a body of its own. */
function lumpsOf(body) {
  const { position, normal } = body.geometry.attributes, index = body.geometry.index;
  const parent = Array.from({ length: position.count }, (_, i) => i);
  const root = (i) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const seen = new Map();
  for (let i = 0; i < position.count; i++) {
    const key = [position.getX(i), position.getY(i), position.getZ(i)].map((v) => v.toFixed(6)).join();
    if (seen.has(key)) parent[root(i)] = root(seen.get(key));
    else seen.set(key, i);
  }
  for (let i = 0; i < index.count; i += 3) {
    parent[root(index.getX(i))] = root(index.getX(i + 1));
    parent[root(index.getX(i + 1))] = root(index.getX(i + 2));
  }
  const groups = new Map();
  for (let i = 0; i < index.count; i++) {
    const r = root(index.getX(i));
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(index.getX(i));
  }
  return [...groups.values()].map((list) => {
    const slot = new Map(), p = [], n = [];
    const idx = list.map((i) => {
      if (!slot.has(i)) {
        slot.set(i, slot.size);
        p.push(position.getX(i), position.getY(i), position.getZ(i));
        n.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      }
      return slot.get(i);
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    geometry.setIndex(idx);
    const lump = { ...body, geometry };
    lump.box = new THREE.Box3().setFromArray(verticesOf(lump));
    return lump;
  });
}

/** Centre and normal of a flat set of points, given as [x, y, z] triples. */
export function planeOf(v) {
  const c = new THREE.Vector3(), n = v.length / 3;
  for (let i = 0; i < v.length; i += 3) c.add(new THREE.Vector3(v[i], v[i + 1], v[i + 2]));
  c.divideScalar(n);
  let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0;
  for (let i = 0; i < v.length; i += 3) {
    const x = v[i] - c.x, y = v[i + 1] - c.y, z = v[i + 2] - c.z;
    xx += x * x; xy += x * y; xz += x * z; yy += y * y; yz += y * z; zz += z * z;
  }
  // Smallest-variance direction, by power iteration on (trace I - covariance).
  const t = xx + yy + zz;
  const d = new THREE.Vector3(1, 0.4, 0.1);
  for (let k = 0; k < 60; k++) {
    d.set((t - xx) * d.x - xy * d.y - xz * d.z, -xy * d.x + (t - yy) * d.y - yz * d.z, -xz * d.x - yz * d.y + (t - zz) * d.z).normalize();
  }
  return { centre: c, normal: d };
}

const centreOf = (box) => box.getCenter(new THREE.Vector3()).toArray();
const unionOf = (list) => list.reduce((b, o) => b.union(o.box), new THREE.Box3());

/**
 * Work out what moves and how, from joint and part names.
 * Returns {spec, owners, hinges, found, missing}: spec feeds the physics; owners maps
 * each body to a moving part; hinges are axis lines for doors and lids.
 */
export function readRig(model) {
  const { info, bodies, occurrences } = model;
  const needles = splitNeedles(bodies);
  const joints = new Map(info.joints.map((j) => [j.name, { ...j, p: j.origin && toModel(j.origin), axis: j.axis && dir(j.axis) }]));
  const found = [], missing = [];
  const note = (label, ok) => (ok ? found : missing).push(label);
  const owners = new Map(); // body -> owner id
  const byComponent = (re) => bodies.filter((b) => re.test(b.component));
  const byName = (re, list = bodies) => list.filter((b) => re.test(b.name));
  const own = (list, id) => list.forEach((b) => owners.set(b, id));
  const occ = (path) => occurrences.get(path);

  // Axles.
  const axleOf = { front: byComponent(PARTS.frontAxle), rear: byComponent(PARTS.rearAxle) };
  own(axleOf.front, 'axle.front');
  own(axleOf.rear, 'axle.rear');
  note('front and rear axles', axleOf.front.length && axleOf.rear.length);

  // Wheels: every "Roll" joint carries a hub; the wheel that sits on it rides along.
  const wheelOccs = [...occurrences.values()].filter((o) => PARTS.wheel.test(o.component));
  const wheels = {};
  for (const [name, j] of joints) {
    const m = /^Roll ([FR])([LR])$/.exec(name);
    if (!m || !j.p) continue;
    const end = m[1] === 'F' ? 'front' : 'rear', side = m[2];
    const hub = occ(j.a);
    const near = wheelOccs
      .map((o) => ({ o, d: new THREE.Vector3(...centreOf(o.box)).distanceTo(new THREE.Vector3(...j.p)) }))
      .sort((a, b) => a.d - b.d)[0];
    const id = `wheel.${end}.${side}`;
    if (hub) own(hub.bodies, id);
    const tire = near && near.d < 0.4 ? near.o : null;
    if (tire) own(tire.bodies, id);
    const tread = tire ? unionOf(byName(PARTS.tire, tire.bodies).length ? byName(PARTS.tire, tire.bodies) : tire.bodies) : hub.box;
    const size = tread.getSize(new THREE.Vector3());
    wheels[end + side] = {
      id,
      centre: [j.p[0], j.p[1], centreOf(tread)[2]],
      radius: Math.max(size.x, size.y) / 2,
      width: size.z,
    };
  }
  note('4 rolling wheels', Object.keys(wheels).length === 4);

  // Steering: each front knuckle turns about its axle U-joint.
  const front = axleOf.front;
  for (const side of ['L', 'R']) {
    own(byName(PARTS.knuckle, front).filter((b) => b.name.endsWith(' ' + side)), `knuckle.${side}`);
    const u = byName(PARTS.kingpin, front).find((b) => b.name.endsWith(' ' + side));
    if (wheels['front' + side]) {
      const c = wheels['front' + side].centre;
      wheels['front' + side].kingpin = u ? centreOf(u.box) : [c[0], c[1], c[2] * 0.79];
    }
  }
  own(byName(PARTS.tieRod, front), 'tieRod');
  const dragLink = byComponent(PARTS.dragLink);
  own(dragLink, 'dragLink');
  const pitman = byName(PARTS.pitmanArm);
  own(pitman, 'pitmanArm');
  const steeringWheel = byName(PARTS.steeringWheel);
  own(steeringWheel, 'steeringWheel');
  note('steering knuckles, tie rod and drag link', byName(PARTS.knuckle, front).length >= 2 && byName(PARTS.tieRod, front).length && dragLink.length);
  note('steering wheel', steeringWheel.length > 0);

  // Links.
  const ends = { front: { links: [], shocks: [], coils: [] }, rear: { links: [], shocks: [], coils: [] } };
  const endOf = (path) => (PARTS.frontAxle.test(occ(path)?.component ?? '') ? 'front' : PARTS.rearAxle.test(occ(path)?.component ?? '') ? 'rear' : null);
  const links = [];
  for (const [name, j] of joints) {
    const m = /^(.*) @ axle$/.exec(name);
    if (!m) continue;
    const f = joints.get(`${m[1]} @ frame`);
    const end = endOf(j.b);
    if (!f || !end) continue;
    const id = `link.${m[1]}`;
    if (occ(j.a)) own(occ(j.a).bodies, id);
    const link = { id, name: m[1], frame: f.p, axle: j.p };
    ends[end].links.push(link);
    links.push({ ...link, end });
  }
  note(`${links.length} suspension links`, ends.front.links.length >= 4 && ends.rear.links.length >= 4);

  // Shocks.
  const shocks = [];
  for (const [name, j] of joints) {
    const m = /^(.*) lower$/.exec(name);
    if (!m) continue;
    const up = joints.get(`${m[1]} upper`), slide = joints.get(`${m[1]} travel`);
    const end = endOf(j.b);
    if (!up || !end) continue;
    if (occ(j.a)) own(occ(j.a).bodies, `shockBody.${m[1]}`);
    if (occ(up.a)) own(occ(up.a).bodies, `shockShaft.${m[1]}`);
    const shock = { name: m[1], upper: up.p, lower: j.p, travel: (slide?.slide ?? [-10, 10]).map((v) => v * CM) };
    ends[end].shocks.push(shock);
    shocks.push({ ...shock, end });
  }
  note(`${shocks.length} shocks`, shocks.length === 4);

  // Coils have no joint in Fusion; their own bounds give the perches.
  const coils = [];
  for (const b of byName(PARTS.coil)) {
    const end = b.name.startsWith('Front') ? 'front' : 'rear';
    const [x, , z] = centreOf(b.box);
    const coil = { id: `coil.${b.name}`, upper: [x, b.box.max.y, z], lower: [x, b.box.min.y, z] };
    own([b], coil.id);
    // The foam inside it hangs from the frame, a little above the seat of the coil.
    const same = (list) => list.find((f) => f.name.endsWith(b.name.slice(-1)) && f.name.startsWith(b.name.split(' ')[0]));
    const foam = same(byName(PARTS.foam)), cup = same(byName(PARTS.foamCup));
    if (foam) {
      coil.foam = { id: `foam.${b.name}`, gap: foam.box.min.y - b.box.min.y, length: (cup ? cup.box.min.y : foam.box.max.y) - foam.box.min.y, width: foam.box.max.x - foam.box.min.x };
      coil.foam.top = foam.box.min.y + coil.foam.length;
      own([foam], coil.foam.id);
    }
    ends[end].coils.push(coil);
    coils.push({ ...coil, end });
  }
  note(`${coils.length} coil springs`, coils.length === 4);

  // Driveshafts: two halves that slide on each other between the CV and the axle U-joint.
  const shafts = [];
  for (const [name, j] of joints) {
    const m = /^(.*) CV$/.exec(name);
    if (!m) continue;
    const u = joints.get(`${m[1]} U-joint`);
    const end = u && endOf(u.b);
    if (!end) continue;
    if (occ(j.a)) own(occ(j.a).bodies, `shaftCase.${m[1]}`);
    if (occ(u.a)) own(occ(u.a).bodies, `shaftAxle.${m[1]}`);
    shafts.push({ name: m[1], end, frame: j.p, axle: u.p });
  }
  note(`${shafts.length} driveshafts`, shafts.length === 2);

  // Lids and doors. Hinge lines come from the hinge bodies.
  const hinges = {};
  const hinge = (id, list, pins, out, pick) => {
    if (!list.length || !pins.length) return note(id, false);
    own(list, id);
    const all = unionOf(list), h = pick(unionOf(pins), all);
    // Turn whichever way carries the part's middle in the `out` direction.
    const arm = new THREE.Vector3(...centreOf(all)).sub(new THREE.Vector3(...h.origin));
    const way = new THREE.Vector3(...h.axis).cross(arm).dot(new THREE.Vector3(...out));
    h.open = Math.abs(h.open) * (way < 0 ? -1 : 1);
    hinges[id] = h;
    note(id, true);
  };
  const hood = byComponent(PARTS.hood);
  hinge('hood', hood, byName(PARTS.hoodHinge, hood), [0, 1, 0], (p) => ({ origin: [p.max.x, p.min.y + 0.01, 0], axis: [0, 0, 1], open: 0.95 }));
  for (const side of ['L', 'R']) {
    const door = byComponent(PARTS['door' + side]);
    hinge('door' + side, door, byName(PARTS.doorHinge, door), [0, 0, side === 'L' ? 1 : -1], (p) => ({
      origin: [p.min.x + 0.012, 0, side === 'L' ? p.max.z - 0.012 : p.min.z + 0.012], axis: [0, 1, 0], open: 1.15,
    }));
  }
  const carrier = [...occurrences.values()].filter((o) => o.path.split('+').some((s) => PARTS.carrier.test(s.replace(/:\d+$/, '')))).flatMap((o) => o.bodies);
  hinge('carrier', carrier, byName(PARTS.carrierHinge, carrier), [1, 0, 0], (p) => ({ origin: [centreOf(p)[0], 0, centreOf(p)[2]], axis: [0, 1, 0], open: 1.95 }));
  // The hinge and latch brackets stay on the body.
  own(byName(/^Carrier (hinge|latch) bracket/, carrier), 'body');
  const gate = byComponent(PARTS.tailgate);
  hinge('tailgate', gate, byName(PARTS.tailgateHinge, gate), [1, 0, 0], (p, all) => ({ origin: [all.max.x - 0.012, 0, p.min.z + 0.02], axis: [0, 1, 0], open: 1.5 }));
  const top = byComponent(PARTS.hardtop);
  own(top, 'hardtop');
  note('hardtop', top.length > 0);
  hinge('liftgate', byName(PARTS.liftgate, top), byName(PARTS.liftgateHinge, top), [1, 0, 0], (p) => ({ origin: [centreOf(p)[0], p.max.y - 0.01, 0], axis: [0, 0, 1], open: 1.25 }));

  for (const [name, n] of Object.entries(needles)) owners.set(n.body, `needle.${name}`);
  note('speedometer and tachometer needles', needles.tach && needles.speedo);

  for (const b of bodies) if (!owners.has(b)) owners.set(b, 'body');

  // Low points of the chassis and axles, for scraping over rocks and rolling over.
  const hull = contactPoints(bodies.filter((b) => ['body', 'hardtop', 'carrier'].includes(owners.get(b)) && !/Antenna/.test(b.name)));
  const housing = (list, cx) => {
    const boxes = list.filter((b) => owners.get(b).startsWith('axle.'));
    const pts = [];
    for (const z of [-0.55, -0.25, 0, 0.25, 0.55]) {
      let low = null;
      for (const b of boxes) {
        if (b.box.max.z < z - 0.12 || b.box.min.z > z + 0.12) continue;
        const v = b._v || (b._v = verticesOf(b));
        for (let i = 0; i < v.length; i += 3) if (Math.abs(v[i + 2] - z) < 0.12 && Math.abs(v[i] - cx) < 0.12 && (!low || v[i + 1] < low[1])) low = [v[i], v[i + 1], v[i + 2]];
      }
      if (low) pts.push(low);
    }
    boxes.forEach((b) => delete b._v);
    return pts;
  };

  // The line of the winch runs out between the rollers of its fairlead.
  const rollers = byName(PARTS.fairlead)[0], fairlead = rollers && [rollers.box.min.x, centreOf(rollers.box)[1], centreOf(rollers.box)[2]];
  const drum = byName(PARTS.winchDrum)[0]; // and off the top of the drum
  note('winch', Boolean(rollers));

  // No opening is drawn in the air box, so its bottom counts as the place where water gets in.
  const [box] = byName(PARTS.airBox), intake = box && [centreOf(box.box)[0], box.box.min.y, centreOf(box.box)[2]];
  note('air box', Boolean(box));

  const spec = { intake, fairlead, drum: drum && [centreOf(drum.box)[0], drum.box.max.y - 0.015, centreOf(drum.box)[2]], hull, shell: shellOf(bodies, carrier, top), top: top.length ? centreOf(unionOf(top)) : null };
  for (const end of ['front', 'rear']) {
    const L = wheels[end + 'L'], R = wheels[end + 'R'];
    const centre = [(L.centre[0] + R.centre[0]) / 2, (L.centre[1] + R.centre[1]) / 2, (L.centre[2] + R.centre[2]) / 2];
    spec[end] = { centre, ...ends[end], wheels: { L, R }, housing: housing(axleOf[end], centre[0]) };
  }
  return { spec, owners, hinges, joints, links, shocks, coils, shafts, wheels, needles, dragLink, pitman, steeringWheel, tieRod: byName(PARTS.tieRod, front), found, missing };
}

/**
 * All the gauge needles are one body in Fusion. Take the two longest out of it, so the
 * speedometer and tachometer can work, and pair each with the hub it turns on.
 */
function splitNeedles(bodies) {
  const at = bodies.findIndex((b) => PARTS.needles.test(b.name));
  const hubs = bodies.find((b) => PARTS.needleHubs.test(b.name));
  if (at < 0 || !hubs) return {};
  const normal = planeOf(verticesOf(bodies[at])).normal;
  if (normal.x < 0) normal.negate(); // toward the driver
  const size = (b) => b.box.getSize(new THREE.Vector3()).length();
  const lumps = lumpsOf(bodies[at]).sort((a, b) => size(b) - size(a));
  if (lumps.length < 2) return {};
  bodies.splice(at, 1, ...lumps);
  const pivots = lumpsOf(hubs).map((h) => h.box.getCenter(new THREE.Vector3()));
  const pair = lumps.slice(0, 2).map((body) => {
    const c = body.box.getCenter(new THREE.Vector3());
    const pivot = pivots.reduce((a, p) => (p.distanceTo(c) < a.distanceTo(c) ? p : a));
    return { body, pivot, normal };
  }).sort((a, b) => b.pivot.z - a.pivot.z);
  return { tach: pair[0], speedo: pair[1] };
}

/** The Jeep's outline as a few boxes, for the plants it pushes against. */
function shellOf(bodies, carrier, top) {
  const shell = [];
  const add = (name, list, { min = [-9, -9, -9], max = [9, 9, 9] } = {}) => {
    if (!list.length) return;
    const b = unionOf(list);
    shell.push({ name, min: b.min.toArray().map((v, k) => Math.max(v, min[k])), max: b.max.toArray().map((v, k) => Math.min(v, max[k])) });
  };
  for (const [name, pattern, trim] of OUTLINE) add(name, bodies.filter((b) => pattern.test(b.component)), trim);
  add('top', top, { min: [-9, 1.2, -9] });
  add('spare', carrier.filter((b) => !/bracket|plate/i.test(b.name)), { min: [-9, -9, -0.47], max: [9, 9, 0.47] });
  for (const b of bodies) if (PARTS.mirror.test(b.name)) add('mirror', [b]);
  return shell;
}

/** A few dozen extreme points of the fixed bodywork: lowest per floor cell, plus the outline. */
function contactPoints(list) {
  const cell = 0.42;
  const low = new Map();
  const extremes = [];
  const dirs = [];
  for (let a = 0; a < 12; a++) for (const e of [0.12, 0.55, 1.05]) dirs.push([Math.cos(a * Math.PI / 6) * Math.cos(e), Math.sin(e), Math.sin(a * Math.PI / 6) * Math.cos(e)]);
  const best = dirs.map(() => [-Infinity, null]);
  for (const b of list) {
    const v = verticesOf(b);
    for (let i = 0; i < v.length; i += 3) {
      const x = v[i], y = v[i + 1], z = v[i + 2];
      const key = Math.round(x / cell) * 100 + Math.round(z / cell);
      const c = low.get(key);
      if (!c || y < c[1]) low.set(key, [x, y, z]);
      for (let d = 0; d < dirs.length; d++) {
        const s = (x - 1.3) * dirs[d][0] + (y - 0.9) * dirs[d][1] + z * dirs[d][2];
        if (s > best[d][0]) best[d] = [s, [x, y, z]];
      }
    }
  }
  for (const [, p] of best) if (p && !extremes.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 0.12)) extremes.push(p);
  return [...low.values(), ...extremes];
}

