// Springs, shocks and bump stops: how hard each one pushes for how far, or how fast, it is moved.

export const LB_IN = 175.13; // N/m in one lb/in, the unit springs are sold by
const RATED = 0.52; // m/s, the piston speed that shock forces are quoted at
const FAST = 0.9; // share of the rated force added by every m/s, once the valves are open
const OPENS = 0.25; // m/s, about where they open

/** What the three sliders in Settings do. `lift` is in metres, `spring` in lb/in at the front, `shock` a click from 1 to 9. */
export const STANDARD = { lift: 0, spring: 180, shock: 5 };
export const RANGE = { lift: [-0.05, 0.05], spring: [120, 260], shock: [1, 9] };

/**
 * Force of a coil wound in two parts, `x` metres shorter than it is with the Jeep parked. Until the softer turns lie
 * on each other all of it gives, at `soft` N/m. After that only the firm part is left, at `firm`. The change comes at
 * `turn`, spread over `blend` to each side. At x = 0 the force is `parked`, and a coil can't pull.
 */
export function spring(x, { parked, soft, firm }, { turn, blend }) {
  const past = (d) => (d <= -blend ? 0 : d >= blend ? d : (d + blend) ** 2 / (4 * blend));
  return Math.max(0, parked + soft * x + (firm - soft) * (past(x - turn) - past(-turn)));
}

/** Force of a shock whose rod moves at `v` m/s, positive when it is pushed in. Steep at first, then the valves open. */
export function shock(v, { compression, rebound }) {
  const s = Math.abs(v), shape = FAST * s + ((1 - FAST * RATED) * (1 + OPENS / RATED) * s) / (s + OPENS);
  return (v > 0 ? compression : -rebound) * shape;
}

/** Force of a foam bump stop pushed in by `x` metres at `v` m/s. It firms up as it runs out, and gives back less than it takes. */
export function foam(x, v, { length, width, stiff, loss }) {
  if (x <= 0) return 0;
  const squeeze = Math.min(0.85, x / length), area = (Math.PI * width ** 2) / 4;
  return ((stiff * area * squeeze) / (1 - squeeze) ** 1.5) * (1 + loss * Math.max(-1, Math.min(1, v / 0.1)));
}

/** The numbers for both ends from where the sliders are. Each click makes a shock a fifth firmer. */
export function tune({ lift, spring: rate, shock: click }, p) {
  const share = (rate * LB_IN) / p.springRate[0], firmer = 2 ** ((click - STANDARD.shock) / 4);
  return {
    lift, spring: rate, shock: click,
    firm: p.springRate.map((k) => k * share), soft: p.springRate.map((k) => k * share * p.coil.soft),
    shocks: { compression: p.damping[0] * firmer, rebound: p.damping[1] * firmer },
  };
}
