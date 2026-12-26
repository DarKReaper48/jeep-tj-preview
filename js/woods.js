// Where the young firs and pines of the hilltop stand: a tight stretch of the second loop between the mud pit and the
// snow, a few to push over beside it, and more down the hillside. All made up. The thickness decides what each one does
// (see thicket.js).
// And the canyon's own, where the laser survey found them.
import { BANK, edgeDistance, rng } from './terrain.js';

/** Half the width of the lower boughs, for each metre of height. */
const WIDE = { firA: 0.18, firB: 0.17, firC: 0.23, pineB: 0.2, pineC: 0.18, firlet: 0.3, pinelet: 0.3 };
const TALL = ['firA', 'firB', 'pineB', 'firA', 'pineC', 'firB'], YOUNG = ['firC', 'pineC', 'firC', 'firB'], SMALL = ['firlet', 'pinelet', 'firlet'];

/** The run: metres along it, metres to the left of the middle of the trail, thickness of the stem in cm, height in metres. */
const GATES = [
  [2.6, 1.72, 19, 7.6], [3.4, -1.8, 17, 6.6], [6.9, 1.66, 21, 8.2], [8.6, -1.72, 18, 7.2], [12.2, 2.05, 17, 6.4], [13.4, -1.62, 22, 8.4], [17.2, 2.2, 20, 7.4],
];
const SAPLINGS = [
  [4.6, 0.35, 1.4, 1.5], [5.1, -0.42, 1.2, 1.3], [5.7, 0.12, 1.8, 1.9], [7.6, -0.7, 1.3, 1.4], [8, 0.55, 1.5, 1.6], [9.6, 0.05, 2.6, 2.6], [10.3, -0.62, 1.5, 1.6], [10.8, 0.62, 1.7, 1.7],
  [11.2, -0.1, 3.6, 3.1], [14.6, 0.5, 1.4, 1.5], [15, -0.35, 1.9, 1.9], [15.9, 0.15, 5.2, 4], [4.2, 1.35, 2.4, 2.3], [9.4, 1.3, 3, 2.8], [10.9, -1.3, 2.2, 2.2], [15.6, -1.35, 2.8, 2.6],
];
const BRUSHES = [
  [1.4, -1.5, 'shrubA', 0.95], [2, 1.35, 'shrubB', 0.9], [5.2, 1.5, 'bushC', 1.05], [5.9, -1.35, 'bushA', 1.1], [7.4, -1.6, 'shrubB', 0.95], [8, 1.55, 'shrubA', 1], [10.2, 1.7, 'bushB', 1.15],
  [11.9, -1.45, 'bushC', 1], [13.6, 1.35, 'shrubA', 0.9], [14.8, -1.75, 'bushA', 1.05], [16.3, 1.5, 'shrubB', 0.95], [16.9, -1.3, 'bushC', 0.9], [6.4, -0.1, 'shrubC', 0.5], [12.7, 0.2, 'shrubC', 0.55],
];
/** Beside the run, on the inside of the bend, from thin to thick: x, z, cm, metres. */
const ROW = [[-26.6, -43.4, 5.5, 4], [-24.3, -44.6, 7.5, 4.8], [-21.9, -43.9, 9, 5.4], [-19.6, -45, 11, 6], [-17.3, -44.2, 13, 6.8], [-15.9, -46.8, 24, 8.6]];

/** The plants of the hilltop that the Jeep can hit, as Thicket.add() wants them, with the `shape` each one has. */
export function plantWoods(terrain) {
  const { points, step } = terrain.loop, r = rng(77), list = [];
  /** `bare` is how far up it has lost its boughs. */
  const add = (shape, x, z, high, cm, bare = 0) => list.push({ shape, x, z, y: terrain.ground(x, z), high, thick: cm / 100, bare, wide: high * (WIDE[shape] ?? 0.45), turn: r() * 6.283, tone: r(), warm: r() });
  const { x, z } = terrain.places.trees;
  let from = 0;
  points.forEach((p, i) => {
    if (Math.hypot(p[0] - x, p[1] - z) < Math.hypot(points[from][0] - x, points[from][1] - z)) from = i;
  });
  /** A spot `along` metres after the waypoint and `left` of the middle of the trail. */
  const at = (along, left) => {
    const i = from + Math.round(along / step), a = points[i % points.length], b = points[(i + 2) % points.length], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz);
    return [a[0] + (dz / l) * left, a[1] - (dx / l) * left];
  };
  const pick = (names) => names[(r() * names.length) | 0];
  for (const [along, left, cm, high] of GATES) add(pick(TALL), ...at(along, left), high, cm, 2.5);
  for (const [along, left, cm, high] of SAPLINGS) add(pick(high < 2.1 ? SMALL : YOUNG), ...at(along, left), high, cm);
  for (const [along, left, shape, high] of BRUSHES) add(shape, ...at(along, left), high, 0);
  for (const [px, pz, cm, high] of ROW) add(pick(cm < 8 ? YOUNG : TALL), px, pz, high, cm, 0.13 * cm);
  // On top of the winch bank: one that holds, and two that don't.
  for (const [px, pz, cm, high, shape] of [[BANK.x, BANK.tree, 27, 9.2, 'firB'], [BANK.x - 2.1, -36.6, 6.5, 4.2, 'pineC'], [BANK.x + 2.3, -38.4, 9, 5.2, 'firC']]) add(shape, px, pz, high, cm, cm > 20 ? 2.6 : 1);
  // The rest of the wood, outside the bend and down the hillside. Seedlings grow between the trees.
  const near = (px, pz) => points.reduce((m, p) => Math.min(m, (p[0] - px) ** 2 + (p[1] - pz) ** 2), 1e9) ** 0.5;
  for (let n = 0, made = 0; n < 4000 && made < 74; n++) {
    const px = -52 + 42 * r(), pz = -78 + 46 * r(), d = edgeDistance(px, pz), high = 3.2 + 5.6 * r() ** 0.8, small = r() < 0.35;
    const wood = Math.hypot(px + 33, pz + 58) / 19 + 0.35 * r();
    if (wood > 1 || d > 15 || terrain.coverAt(px, pz) || terrain.heightAt(px, pz) > terrain.ground(px, pz) + 0.02) continue;
    if (near(px, pz) < 3.1 + (small ? 0 : 0.2 * high)) continue;
    if (list.some((p) => Math.hypot(p.x - px, p.z - pz) < (small ? 0.8 : 1.1 + 0.16 * (high + p.high)))) continue;
    if (small) add(pick(SMALL), px, pz, 0.9 + 1.1 * r(), 1 + r());
    else add(pick(high > 5 ? TALL : YOUNG), px, pz, high, 1.1 + high * (1.7 + 0.8 * r()), high * (0.08 + 0.2 * r()));
    made++;
  }
  return list;
}

/**
 * The canyon's trees and shrubs. `survey` holds three numbers for each, in decimetres: how far east and south of the one
 * before it stands, and its height. How thick they are at the foot is worked out from that: 7 cm at 2 m and 19 cm at 5 m,
 * close to pinyons and junipers measured in the Great Basin (Miller, Meeuwig and Budy 1981). Below 1.5 m it is brush.
 */
export function canyonWoods(terrain, survey) {
  const list = [];
  for (let k = 0, x = 0, z = 0; k < survey.length; k += 3) {
    x += survey[k];
    z += survey[k + 1];
    const high = survey[k + 2] / 10;
    list.push({ x: x / 10, z: z / 10, y: terrain.near.at(x / 10, z / 10), high, wide: 0.42 * high, thick: high < 1.5 ? 0 : 0.033 * high ** 1.1 });
  }
  return list;
}
