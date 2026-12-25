import modal from '../../lib/audio/modal.js';
import { vary } from './tuning.js';

export function filter(ctx, type, frequency, Q = 0.7, gain = 0) {
  return new BiquadFilterNode(ctx, { type, frequency, Q, gain });
}

export function level(ctx, gain = 0) {
  return new GainNode(ctx, { gain });
}

// Reuse the excitation, never a finished sound. Each layer taps a different offset.
export function noise(ctx) {
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 2.37), ctx.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  return buffer;
}

export function friction(ctx, buffer, output, hz, q) {
  const source = new AudioBufferSourceNode(ctx, { buffer, loop: true });
  const band = filter(ctx, 'bandpass', hz, q), volume = level(ctx);
  source.connect(band).connect(volume).connect(output);
  source.start(0, Math.random() * buffer.duration);
  return (now, amplitude, centre, tc = 0.035) => {
    volume.gain.setTargetAtTime(amplitude, now, tc);
    band.frequency.setTargetAtTime(centre, now, tc);
  };
}

// Short, irregular contact excites a new resonator bank for every impact.
// A harder contact has a shorter excitation and leaves more high modes ringing.
export function strike(output, hz, t60, amplitude, delay = 0, model = 'plate', hardness = 0.6) {
  if (!amplitude) return;
  const ctx = output.context, fs = ctx.sampleRate;
  const n = Math.max(2, Math.round(fs * (0.00025 + (1 - hardness) * 0.003)));
  const exciter = new Float32Array(n);
  for (let i = 0; i < n; i++) exciter[i] = (Math.random() - 0.45) * (1 - i / n);
  exciter[0] += 1;
  const wave = modal(hz * vary(0.035), {
    fs, model, t60: t60 * vary(0.09), nmodes: 6, damping: 0.95 - 0.62 * hardness,
    strike: 0.33 * vary(0.3), exciter,
  });
  let peak = 0.001;
  for (const v of wave) peak = Math.max(peak, Math.abs(v));
  const buffer = ctx.createBuffer(1, wave.length, fs);
  buffer.copyToChannel(wave, 0);
  const source = new AudioBufferSourceNode(ctx, { buffer });
  const gain = level(ctx, amplitude * vary(0.1) / peak);
  source.connect(gain).connect(output);
  source.onended = () => gain.disconnect();
  source.start(ctx.currentTime + delay);
}

// The broadband part of a catch sliding or a rubber seal compressing.
export function burst(output, noise, hz, amplitude, duration, delay = 0, sweep = 0.53) {
  if (!amplitude) return;
  const ctx = output.context, start = ctx.currentTime + delay;
  const source = new AudioBufferSourceNode(ctx, { buffer: noise });
  const band = filter(ctx, 'bandpass', hz * vary(0.12), 0.87), env = level(ctx);
  band.frequency.exponentialRampToValueAtTime(hz * sweep, start + duration);
  env.gain.setValueAtTime(0, start);
  env.gain.linearRampToValueAtTime(amplitude, start + 0.003);
  env.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  source.connect(band).connect(env).connect(output);
  source.start(start, Math.random() * (noise.duration - duration), duration);
  source.onended = () => env.disconnect();
}
