// Recorded sounds that take the place of the built-in ones, one slot at a time. sounds/sounds.json
// names the file for each slot, and null keeps the built-in sound. A file picked in the Tune panel
// is kept in this browser only, and wins over sounds.json until it is removed.
import { filter, level } from './voices.js';
import { unit } from './tuning.js';

/** `rpm` is the engine speed a loop was recorded at. */
export const SLOTS = {
  'engine-start': { label: 'Engine start' },
  'engine-idle': { label: 'Engine at idle', loop: true, rpm: 700 },
  'engine-1500': { label: 'Engine at 1,500 rpm', loop: true, rpm: 1500 },
  'engine-2500': { label: 'Engine at 2,500 rpm', loop: true, rpm: 2500 },
  'engine-4000': { label: 'Engine at 4,000 rpm', loop: true, rpm: 4000 },
  'engine-stop': { label: 'Engine stop' },
  'door-open': { label: 'Door opening' },
  'door-close': { label: 'Door closing' },
  'hood-open': { label: 'Hood opening' },
  'hood-close': { label: 'Hood closing' },
  gravel: { label: 'Tires on gravel', loop: true },
  suspension: { label: 'Suspension knock' },
};
const LOOPS = Object.keys(SLOTS).filter((id) => SLOTS[id].rpm);
const LONGEST = { loop: 12, once: 6 }; // seconds

/** Mix to one channel, because every sound is placed in the scene. */
export function mono(channels) {
  const out = new Float32Array(channels[0].length);
  for (const c of channels) for (let i = 0; i < out.length; i++) out[i] += c[i] / channels.length;
  return out;
}

/** Cut the silence off both ends, so a slam lands when the door does. */
export function trim(data, fs) {
  let peak = 0;
  for (const v of data) peak = Math.max(peak, Math.abs(v));
  if (!peak) throw new Error('That recording is silent.');
  const floor = peak * 0.02;
  let from = 0, to = data.length;
  while (Math.abs(data[from]) < floor) from++;
  while (Math.abs(data[to - 1]) < floor) to--;
  return data.slice(Math.max(0, from - Math.round(fs * 0.004)), Math.min(data.length, to + Math.round(fs * 0.05)));
}

/** Fold the end over the start so it repeats without a click, lining the two up where they match best. */
export function seamless(data, fs) {
  const fade = Math.min(Math.round(fs * 0.2), data.length >> 2), reach = Math.min(Math.round(fs * 0.09), data.length >> 2);
  const match = (shift) => {
    const at = data.length - fade - shift;
    let ab = 0, aa = 1e-9, bb = 1e-9;
    for (let i = 0; i < fade; i += 5) {
      ab += data[i] * data[at + i];
      aa += data[i] ** 2;
      bb += data[at + i] ** 2;
    }
    return ab / Math.sqrt(aa * bb);
  };
  let best = 0, alike = -1;
  for (let shift = 0; shift < reach; shift += 3) {
    const m = match(shift);
    if (m > alike) [best, alike] = [shift, m];
  }
  const end = data.length - fade - best, out = data.slice(0, end);
  for (let i = 0; i < fade; i++) {
    const x = i / fade, y = 1 - x;
    // Constant loudness, whether the two ends match or are unrelated noise.
    out[i] = (data[i] * x + data[end + i] * y) / Math.sqrt(x * x + y * y + 2 * x * y * Math.max(0, alike));
  }
  return out;
}

/** Bring any recording to the same loudness, so a swap is never suddenly loud. `gain` trims from there. */
export function even(data, loop) {
  let peak = 0, power = 0;
  for (const v of data) {
    peak = Math.max(peak, Math.abs(v));
    power += v * v;
  }
  const g = loop ? Math.min(0.2 / Math.sqrt(power / data.length), 0.95 / peak) : 0.8 / peak;
  return data.map((v) => v * g);
}

/** Share of each engine loop at this speed. Neighbours cross over evenly between their own speeds. */
export function shares(rpm, speeds) {
  const out = speeds.map(() => 0);
  const next = speeds.findIndex((s) => s >= rpm);
  if (next === 0) out[0] = 1;
  else if (next < 0) out[out.length - 1] = 1;
  else {
    const x = Math.log(rpm / speeds[next - 1]) / Math.log(speeds[next] / speeds[next - 1]);
    out[next - 1] = Math.cos((x * Math.PI) / 2);
    out[next] = Math.sin((x * Math.PI) / 2);
  }
  return out;
}

export class Clips {
  constructor() {
    this.slots = Object.fromEntries(Object.entries(SLOTS).map(([id, slot]) => [id, { id, ...slot, gain: 1, buffer: null, name: null, own: false }]));
  }

  async load() {
    const res = await fetch('sounds/sounds.json', { cache: 'no-cache' });
    this.listed = res.ok ? await res.json() : {};
    const kept = await saved.all().catch(() => new Map()); // private windows may refuse
    await Promise.all(Object.keys(this.slots).map((id) => this._fill(id, kept.get(id)).catch((e) => console.warn(`Sound clip ${id}:`, e.message))));
  }

  async _fill(id, own) {
    const slot = this.slots[id], entry = own ?? this.listed?.[id];
    Object.assign(slot, { buffer: null, name: null, own: Boolean(own), gain: entry?.gain ?? 1, rpm: entry?.rpm ?? SLOTS[id].rpm });
    if (own) await this._decode(slot, own.blob, own.name);
    else if (entry?.file) {
      const res = await fetch(`sounds/${entry.file}`);
      if (!res.ok) throw new Error(`${entry.file} could not be downloaded (${res.status}).`);
      await this._decode(slot, await res.blob(), entry.file);
    }
    this.onChange?.(slot);
  }

  async _decode(slot, blob, name) {
    const fs = 48000;
    let raw;
    try {
      raw = await new OfflineAudioContext(1, 1, fs).decodeAudioData(await blob.arrayBuffer());
    } catch {
      throw new Error(`${name} could not be read as sound.`);
    }
    let data = mono(Array.from({ length: raw.numberOfChannels }, (_, c) => raw.getChannelData(c)));
    data = trim(data, fs);
    const most = LONGEST[slot.loop ? 'loop' : 'once'] * fs;
    if (data.length > most) data = slot.loop ? data.slice((data.length - most) >> 1, (data.length + most) >> 1) : data.slice(0, most);
    if (slot.loop) data = seamless(data, fs);
    data = even(data, slot.loop);
    const buffer = new AudioBuffer({ length: data.length, sampleRate: fs });
    buffer.copyToChannel(data, 0);
    Object.assign(slot, { buffer, name });
  }

  /** Use a file from this device. */
  async pick(id, file) {
    const slot = this.slots[id];
    await this._decode(slot, file, file.name);
    Object.assign(slot, { own: true, gain: 1, rpm: SLOTS[id].rpm });
    this.onChange?.(slot);
    await this._keep(slot, file);
  }

  /** Forget a picked file, and go back to the one in sounds.json or the built-in sound. */
  async drop(id) {
    await saved.remove(id).catch(() => {});
    await this._fill(id);
  }

  async trimGain(id, gain) {
    const slot = this.slots[id];
    slot.gain = gain;
    if (slot.own) await this._keep(slot);
  }

  async _keep({ id, name, gain, rpm }, blob) {
    try {
      blob ??= (await saved.all()).get(id)?.blob;
      if (blob) await saved.put(id, { blob, name, gain, rpm });
    } catch { /* This visit only. */ }
  }

  /** Play a one-off sound. Returns false when the slot is empty, so the built-in one plays instead. */
  play(id, out, loudness = 1, delay = 0) {
    const { buffer, gain, loop } = this.slots[id];
    if (!buffer) return false;
    if (!loudness) return true;
    const ctx = out.context, source = new AudioBufferSourceNode(ctx, { buffer }), volume = level(ctx, gain * loudness);
    source.connect(volume).connect(out);
    source.onended = () => volume.disconnect();
    source.start(ctx.currentTime + delay, 0, loop ? 3 : buffer.duration);
    return true;
  }
}

/** One looping slot on one output. Follows the slot when its clip is swapped. */
export class Loop {
  constructor(slot, out) {
    this.slot = slot;
    this.volume = level(out.context);
    this.volume.connect(out);
  }

  /** Returns false while the slot is empty. */
  update(now, loudness, rate = 1) {
    const { buffer, gain } = this.slot;
    if (buffer !== this.buffer) {
      this.source?.stop();
      this.source = null;
      this.buffer = buffer;
      if (buffer) {
        this.source = new AudioBufferSourceNode(this.volume.context, { buffer, loop: true });
        this.source.connect(this.volume);
        this.source.start(0, Math.random() * buffer.duration);
      }
    }
    if (!buffer) return false;
    this.volume.gain.setTargetAtTime(loudness * gain, now, 0.03);
    this.source.playbackRate.setTargetAtTime(rate, now, 0.03);
    return true;
  }
}

/** The engine from recordings. Speeds without one are left to the built-in engine. */
export class RecordedEngine {
  constructor(ctx, clips, out) {
    this.tone = filter(ctx, 'lowpass', 6000);
    this.tone.connect(out);
    this.loops = LOOPS.map((id) => new Loop(clips.slots[id], this.tone));
  }

  /** Returns how much of the built-in engine is still needed, 0 to 1. */
  update(now, rpm, loudness, load, brightness) {
    const speed = Math.max(rpm, 1), part = shares(speed, this.loops.map((l) => l.slot.rpm));
    let rest = 0;
    this.loops.forEach((loop, i) => {
      const rate = Math.min(4, Math.max(0.25, speed / loop.slot.rpm));
      if (!loop.update(now, part[i] * loudness, rate)) rest += part[i] ** 2;
    });
    this.tone.frequency.setTargetAtTime(Math.min(20000, (3000 + 9000 * unit(load)) * brightness), now, 0.04);
    return Math.sqrt(rest);
  }
}

/** Files picked on this device, kept by the browser. */
const saved = {
  open() {
    return (this.db ??= new Promise((done, fail) => {
      const r = indexedDB.open('jeep-sounds', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('clips');
      r.onsuccess = () => done(r.result);
      r.onerror = () => fail(r.error);
    }));
  },
  async run(mode, act) {
    const store = (await this.open()).transaction('clips', mode).objectStore('clips');
    return new Promise((done, fail) => {
      const r = act(store);
      r.onsuccess = () => done(r.result);
      r.onerror = () => fail(r.error);
    });
  },
  put(id, entry) { return this.run('readwrite', (s) => s.put(entry, id)); },
  remove(id) { return this.run('readwrite', (s) => s.delete(id)); },
  async all() {
    const [ids, entries] = [await this.run('readonly', (s) => s.getAllKeys()), await this.run('readonly', (s) => s.getAll())];
    return new Map(ids.map((id, i) => [id, entries[i]]));
  },
};
