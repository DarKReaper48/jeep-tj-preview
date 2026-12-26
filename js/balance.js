// Where the Jeep's weight acts, and how far it is from tipping over. Pure geometry, so the tests can use it too.

const G = 9.81;
const EDGES = [['nose', 0, 1], ['right', 1, 3], ['tail', 3, 2], ['left', 2, 0]]; // the wheels it would tip over: front left, front right, rear left, rear right

const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => add([0, 0, 0], a, 1 / (Math.hypot(...a) || 1));

/** The centre of gravity of the whole Jeep, body and axles, in the world. */
export function centreOfGravity(sim) {
  let sum = [0, 0, 0], mass = sim.bodyMass;
  sum = add(sum, sim.pos, mass);
  for (const axle of sim.axles) {
    sum = add(sum, sim.toWorld(axle.pos), axle.mass);
    mass += axle.mass;
  }
  return add([0, 0, 0], sum, 1 / mass);
}

/** Which way the weight pulls, in the world: gravity, and whatever braking or cornering adds to it. */
export function pull(sim) {
  const [x, y, z] = sim.acceleration ?? [0, 0, 0], R = sim.R;
  return [-(R[0] * x + R[1] * y + R[2] * z), -G - (R[3] * x + R[4] * y + R[5] * z), -(R[6] * x + R[7] * y + R[8] * z)];
}

/**
 * How the Jeep stands. For each pair of wheels it could tip over, the angle its weight still has to swing before it
 * points past them. `left` is the smallest of those in radians, `over` where that is: nose, tail, left or right.
 * `feet` are the four places the tires stand, or would if they were down, `spot` is where the weight points on the
 * ground between them, and `at` the same from -1 (rear, right) to 1 (front, left).
 */
export function balance(sim, weight = pull(sim)) {
  const cog = centreOfGravity(sim), down = unit(weight);
  const feet = sim.wheels.map((w) => (w.load > 0 ? [...w.contact] : [w.centre[0], w.centre[1] - w.radius, w.centre[2]]));
  let left = Infinity, over = 'nose';
  for (const [name, a, b] of EDGES) {
    const edge = unit(add(feet[b], feet[a], -1)), arm = add(feet[a], cog, -1);
    const out = unit(add(arm, edge, -dot(arm, edge))), pulls = add(down, edge, -dot(down, edge));
    const angle = Math.atan2(dot(cross(pulls, out), edge), dot(pulls, out));
    if (angle < left) [left, over] = [angle, name];
  }
  const middle = (...list) => add([0, 0, 0], list.reduce((sum, n) => add(sum, feet[n]), [0, 0, 0]), 1 / list.length);
  const centre = middle(0, 1, 2, 3), ahead = add(middle(0, 1), middle(2, 3), -1), across = add(middle(0, 2), middle(1, 3), -1), up = unit(cross(ahead, across));
  const drop = dot(down, up), spot = drop < -0.05 ? add(cog, down, dot(add(centre, cog, -1), up) / drop) : null;
  const from = spot && add(spot, centre, -1);
  return { cog, feet, left, over, spot, at: from && [(2 * dot(from, ahead)) / dot(ahead, ahead), (2 * dot(from, across)) / dot(across, across)] };
}
