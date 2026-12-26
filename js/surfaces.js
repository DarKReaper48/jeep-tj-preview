// What the tires run on, and what each kind of ground does to them.
//
// Every patch of tread asks the world which of these it stands on (`surfaceAt`), so one tire can be half on rock and
// half in sand. A world that doesn't say is rock all over. Where the soft ones lie on the hilltop is in cover.js.

export const ROCK = 0, DIRT = 1, GRAVEL = 2, SAND = 3, WOOD = 4, MUD = 5, PACKED = 6, SNOW = 7; // places in the list below

/**
 * `grip` is the friction and `sink` what it costs to push through the ground, as a share of the load. Both are at the
 * `known` pressure in config.js, dry. `gain` is how fast grip rises as air comes out, and `ease` how fast the ground
 * holds the tire back less, because a longer footprint sinks in less: both are powers of the pressure.
 *
 * Textbooks give 0.68 for hard dirt and 0.60 for gravel, and tests on dry sand 0.42 to 0.47. Tables give 0.04 to 0.08
 * of the load for rolling on gravel and firm soil, and 0.2 to 0.4 on loose sand at road pressures, where these come to
 * 0.05, 0.05 and 0.25 with the tire's own drag. Rock, wood and the two powers are estimates: nobody seems to have
 * published them for a tire like this.
 *
 * Both are for a corner of the parked Jeep. A tire that carries more grips worse for its load, by the power `fade`, and
 * on soft ground digs in deeper, by the power `dig`. Rubber on a hard road loses 12% of its grip for double the load.
 * That was measured on a racing tire, and here goes for rock and wood. Dry sand holds by friction between its grains, so
 * it doesn't fade, and dirt and gravel are put in between. The drag of a wheel in loose ground grows about like this in
 * Bekker's equations.
 *
 * Mud is about 23 cm deep. Caterpillar's tables give a grip of 0.40 to 0.45 on wet and rutted clay, and a drag of 0.14 in
 * mud 20 cm deep and 0.20 at 30 cm. What less air and more load do in it is a guess.
 *
 * The snow follows what the US Army's cold regions laboratory (CRREL) measured. Under a pressure of N kPa it holds
 * 0.851 N^0.823 when nobody has driven on it, and 0.321 N^0.97 when it is packed hard. This tire presses with about 70 kPa
 * at 16 psi, which makes 0.40 and 0.28. For packed snow the textbooks say 0.20, and a mud tire that brakes on it 0.27,
 * so here it is 0.25. Loose snow is about 28 cm deep, and the tires sink in 22: such snow held their vehicles back by
 * 0.10 to 0.17 of their weight. `gain` and `fade` come from the same powers of N, and `ease` and `dig` are guesses.
 *
 * `wet` is the share of its grip a surface keeps under water, or under a wet tire. The textbooks have 0.55 for a wet
 * earth road where a dry one has 0.68, and wet asphalt between 0.50 and 0.70. That makes 0.50 here for dirt. Nobody
 * seems to have measured a tire on wet rock: 0.65 was a guess from the asphalt, and it is 15% less than that
 * by choice, to make it harder. One test on a wet concrete floor found no more than 4% less grip than on a dry one. Gravel drains and wood gets slimy, both guesses too. Mud and snow are wet
 * as they are, and wet sand holds at least as well as dry.
 */
export const SURFACES = [
  { name: 'Rock', grip: 0.9, wet: 0.61, gain: 0.06, fade: 0.18, sink: 0, ease: 0, dig: 0 },
  { name: 'Dirt', grip: 0.65, wet: 0.77, gain: 0.06, fade: 0.12, sink: 0.02, ease: 0.2, dig: 0.3 },
  { name: 'Gravel', grip: 0.6, wet: 0.92, gain: 0.08, fade: 0.08, sink: 0.032, ease: 0.3, dig: 0.3 },
  { name: 'Sand', grip: 0.45, wet: 1, gain: 0.12, fade: 0, sink: 0.16, ease: 0.6, dig: 0.3 },
  { name: 'Wood', grip: 0.7, wet: 0.6, gain: 0.06, fade: 0.18, sink: 0, ease: 0, dig: 0 },
  { name: 'Mud', grip: 0.42, wet: 1, gain: 0.08, fade: 0.08, sink: 0.16, ease: 0.4, dig: 0.4 },
  { name: 'Packed snow', grip: 0.25, wet: 1, gain: 0.01, fade: 0.015, sink: 0.02, ease: 0, dig: 0 },
  { name: 'Loose snow', grip: 0.4, wet: 1, gain: 0.065, fade: 0.09, sink: 0.12, ease: 0.2, dig: 0.3 },
];
const PARKED = 5000; // N on one tire of the parked Jeep
const LIGHT = 0.4; // below this share of it nothing changes any more

/** Grip and sink of every surface with this much air in the tires. */
export function surfacesAt(psi, known) {
  const soft = known / psi;
  return SURFACES.map(({ grip, gain, sink, ease, fade, dig }) => ({ grip: grip * soft ** gain, sink: sink * soft ** -ease, fade, dig }));
}

/** The grip and the sink of a surface under a tire that carries `load` newtons, as shares of what they are for a parked one. */
export function loaded({ fade, dig }, load) {
  const more = Math.max(LIGHT, load / PARKED);
  return [fade ? more ** -fade : 1, dig ? more ** dig : 1];
}
