const C = 343;   // speed of sound, m/s (hot exhaust gas is faster; see gasTempFactor)
/**
 * Crank angle (0–720°) at which each cylinder fires.
 * @returns {Map<number, number>} cylinder number -> firing angle in degrees
 */
export function firingAngles(profile) {
  const n = profile.cylinders;
  const interval = 720 / n;
  const map = new Map();
  profile.firingOrder.forEach((cyl, i) => {
    const trim = (profile.pinOffsets && profile.pinOffsets[cyl]) || 0;
    map.set(cyl, (i * interval + trim + 720) % 720);
  });
  return map;
}

/** Firing angles for one exhaust bank, sorted. Used to build that bank's wavetable. */
export function bankAngles(profile, bankIndex) {
  const all = firingAngles(profile);
  return profile.banks[bankIndex].map(c => all.get(c)).sort((a, b) => a - b);
}

/**
 * Acoustic length of a pipe as a quarter-wave resonator, in Hz.
 * Exhaust gas is hot, so the speed of sound in it is well above 343 m/s;
 * gasTempFactor scales for that and is why an exhaust note is higher-pitched
 * than pipe length alone would suggest.
 */
export function pipeFrequency(lengthMetres, gasTempFactor = 1) {
  return (C * gasTempFactor) / (4 * Math.max(0.05, lengthMetres));
}

/** Round-trip delay of a pipe in seconds — the waveguide's delay-line length. */
export function pipeDelay(lengthMetres, gasTempFactor = 1) {
  return (2 * Math.max(0.05, lengthMetres)) / (C * gasTempFactor);
}

export const SPEED_OF_SOUND = C;
