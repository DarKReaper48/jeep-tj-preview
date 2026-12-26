// Frequencies in Hz, positions in metres in the Fusion model frame (-X forward).
// Estimated acoustic dimensions and damping, not measured recordings.
export const AMC = {
  // From 2000 on, the front and rear three cylinders have their own manifolds. The firing order
  // alternates between them, so any difference between the two pipes is heard as the burble.
  cylinders: 6, firingOrder: [1, 5, 3, 6, 2, 4], banks: [[1, 2, 3], [4, 5, 6]],
  idleRpm: 700, redlineRpm: 5300, peakTorque: 319, engineInertia: 0.34,
  pulse: { attack: 32, decay: 5.8, hardness: 0.56, jitter: 2.6, ccv: 0.03, jitterDeg: 0.95 },
  manifold: 1.36, tailpipe: 1.84, hotGas: 1.29, intake: 103,
  // 1999 TJ service manual, 4.0L engine, p. 9-94. Crank degrees before/after dead centre.
  cam: { intakeLead: 12.4, intakeLag: 60.9, exhaustLead: 49.8, exhaustLag: 29.2 },
  throatHz: 455, blockCutoff: 960, rockerHz: 1390, seatHz: 2430,
  crankSeconds: 0.68, starterRpm: 205, flare: 620, coastSeconds: 0.51,
};

// Mufflers for the built-in engine. `cutoff` is how much treble gets out at idle, and `revs` and `load`
// open it further. `body` and `throat` are its two resonances in Hz, with their gains in dB. `flow` is rushing
// gas. The front three cylinders have `front` more metres of pipe to the Y, and the rear three arrive at `rear`.
export const VOICES = {
  quiet: { label: 'Quiet', cutoff: 380, revs: 190, load: 190, body: 96, bodyGain: 3, throat: 190, throatGain: 6, flow: 0.7, front: 0.3, rear: 0.84, rough: 0, level: 1.04 },
  deep: { label: 'Deep', cutoff: 450, revs: 230, load: 260, body: 88, bodyGain: 1, throat: 215, throatGain: 9, flow: 1.4, front: 0.36, rear: 0.78, rough: 0.15, level: 1.06 },
  throaty: { label: 'Throaty', cutoff: 560, revs: 330, load: 380, body: 88, bodyGain: 1, throat: 235, throatGain: 9, flow: 1.8, front: 0.42, rear: 0.72, rough: 0.3, level: 1 },
};

export const MIX = {
  volume: 0.65, refDistance: 2.8, rolloff: 0.55,
  exhaust: 0.5, recorded: 0.9, intake: 0.42, valve: 0.38, starter: 0.31,
  panel: 0.68, hinge: 0.24, tire: 0.21, suspension: 0.32, brush: 0.2, winch: 0.3, creek: 0.055,
  cabinCutoff: 1080, cabinGain: 0.62, reflection: 0.19,
};

export const ROAD = {
  spacing: 0.29, maxRate: 21, treadHz: 430, stoneHz: 1460,
  rumble: 0.66, rumbleCutoff: 270, crunch: 0.36, recorded: 1.2,
  mudSpacing: 0.17, mud: 1.1, slosh: 0.5, snowSpacing: 0.07, snow: 0.62, wade: 2.2,
};

export const POSITIONS = {
  engine: [0.22, 1, 0], exhaust: [3.15, 0.51, -0.54], dash: [1.04, 1.18, 0.32],
  front: [0, 0.48, 0], rear: [2.38, 0.48, 0], case: [1.4, 0.52, 0],
  winch: [-0.55, 0.87, 0],
  strapL: [-0.32, 1.18, 0.65], strapR: [-0.32, 1.18, -0.65],
};

// The modal fundamental and T60 describe the panel. The check strap / hinge has
// its own friction band. Mass is relative to a complete door.
const door = { hz: 114, decay: 0.24, rub: 710, mass: 1 };
export const PANELS = {
  doorL: door, doorR: { ...door, hz: 118, rub: 650 },
  hood: { hz: 146, decay: 0.39, rub: 505, mass: 0.85 },
  tailgate: { hz: 131, decay: 0.27, rub: 490, mass: 1.05 },
  liftgate: { hz: 274, decay: 0.155, rub: 975, mass: 0.43 },
  carrier: { hz: 84, decay: 0.23, rub: 390, mass: 1.45 },
  hardtop: { hz: 93, decay: 0.18, rub: 315, mass: 1.2 },
};
export const unit = (x) => Math.max(0, Math.min(1, x));
export const vary = (spread) => 1 + (Math.random() * 2 - 1) * spread;

// Relative trims keep the mix above as the reference. Percentages are displayed
// as whole numbers and stored as factors, except for the cabin filter in Hz.
export const GROUPS = {
  Engine: [
    ['motor', 'Engine level'],
    ['exhaust', 'Exhaust'],
    ['intake', 'Intake'],
    ['valve', 'Valve train'],
    ['starter', 'Starter motor'],
    ['brightness', 'Exhaust brightness', 0.35, 2.5],
    ['rough', 'Combustion roughness', 0, 1, 0],
  ],
  Mechanical: [
    ['tire', 'Tires & gravel'],
    ['suspension', 'Suspension'],
    ['hardware', 'Gears & impacts'],
    ['hinge', 'Hinges'],
    ['latch', 'Latches & seals'],
    ['panel', 'Panel thump'],
    ['decay', 'Panel ring time', 0.25, 2.5],
  ],
  Cabin: [
    ['cabinGain', 'Interior level'],
    ['cutoff', 'Cabin filter', 350, 8000, MIX.cabinCutoff, 'Hz'],
    ['echo', 'Early reflections'],
  ],
};

export const SLIDERS = Object.values(GROUPS).flat().map(([key, label, min = 0, max = 2, initial = 1, unit = '%']) =>
  ({ key, label, min, max, initial, unit }));
export const STOCK = Object.freeze({ ...Object.fromEntries(SLIDERS.map(({ key, initial }) => [key, initial])), voice: 'quiet' });

export function readTune(json) {
  const tune = { ...STOCK };
  try {
    const saved = JSON.parse(json);
    for (const { key, min, max } of SLIDERS) {
      const value = saved?.[key];
      if (Number.isFinite(value)) tune[key] = Math.max(min, Math.min(max, value));
    }
    if (Object.hasOwn(VOICES, saved?.voice)) tune.voice = saved.voice;
  } catch { /* Old or incomplete local preferences. */ }
  return tune;
}
