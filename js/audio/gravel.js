import modal from '../../lib/audio/modal.js';
import { ROAD, unit, vary } from './tuning.js';
import { level } from './voices.js';

// A tread block compresses several stones in quick succession. Each impulse
// excites both the rubber and the much shorter, brighter stone contacts.
export function crunch(fs) {
  const exciter = new Float32Array(Math.round(fs * 0.035));
  exciter[0] = 0.65;
  for (let i = 1; i < 11; i++) {
    const at = Math.floor(Math.random() * exciter.length);
    exciter[at] += (2 * Math.random() - 1) * (1 - 0.6 * at / exciter.length);
  }
  const options = { fs, exciter, duration: 0.065, nmodes: 4 };
  const tread = modal(ROAD.treadHz * vary(0.28), { ...options, model: 'membrane', t60: 0.024 });
  const grit = modal(ROAD.stoneHz * vary(0.38), { ...options, model: 'plate', t60: 0.008 });
  let peak = 0.001;
  for (let i = 0; i < tread.length; i++) {
    tread[i] += 0.73 * grit[i];
    peak = Math.max(peak, Math.abs(tread[i]));
  }
  for (let i = 0; i < tread.length; i++) tread[i] /= peak;
  return tread;
}

// The terrain has no material IDs. Fade the loose layer on raised obstacles
// using contact height above the underlying dirt, allowing for tire deflection.
// A trail can say how loose its own ground is, from 0 for bare rock to 1 for dirt.
export function looseLoad(world, wheel) {
  if (!wheel.load) return 0;
  const [x, y, z] = wheel.contact;
  return wheel.load * (world.loose?.(x, z) ?? 1) * unit(1 - (y - world.ground(x, z) - 0.02) / 0.09);
}

export function gravelBank(ctx) {
  return Array.from({ length: 12 }, () => {
    const wave = crunch(ctx.sampleRate);
    const buffer = ctx.createBuffer(1, wave.length, ctx.sampleRate);
    buffer.copyToChannel(wave, 0);
    return buffer;
  });
}

// Space contacts by distance, interpolating their times within the frame.
// Limit density at speed and skip catch-up bursts after a long frame.
export function contacts(play, spacing = () => ROAD.spacing * vary(0.78)) {
  let remaining = spacing();
  return (now, dt, speed, amplitude) => {
    if (!amplitude || speed <= 0) return;
    const rate = Math.min(speed, ROAD.spacing * ROAD.maxRate);
    const travel = rate * Math.min(dt, 0.06);
    while (remaining <= travel) {
      play(now + remaining / rate, amplitude);
      remaining += spacing();
    }
    remaining -= travel;
  };
}

export function gravel(output, bank) {
  const ctx = output.context;
  return contacts((time, amplitude) => {
    const buffer = bank[Math.floor(Math.random() * bank.length)];
    const source = new AudioBufferSourceNode(ctx, { buffer, playbackRate: vary(0.21) });
    // Many small grain shifts, with occasional heavier stones.
    const gain = level(ctx, amplitude * (0.18 + 1.45 * Math.random() ** 2));
    source.connect(gain).connect(output);
    source.onended = () => gain.disconnect();
    source.start(time);
  });
}
