import * as THREE from 'three';
import { Clips } from './clips.js';
import { Engine } from './engine.js';
import { enclosure, Mechanics } from './mechanics.js';
import { filter, level, noise } from './voices.js';
import { MIX, PANELS, POSITIONS, STOCK, unit } from './tuning.js';

const KEY = 'jeep.audio.volume.v1';

export class Sound {
  tune = { ...STOCK };
  clips = new Clips();
  volume = MIX.volume;
  muted = false;

  constructor() {
    try {
      const { volume, muted } = JSON.parse(localStorage.getItem(KEY)) ?? {};
      if (volume >= 0 && volume <= 1) this.volume = volume;
      this.muted = muted === true;
    } catch { /* Storage blocked. */ }
  }

  /** Remember the volume and mute for the next visit. */
  keep() {
    try { localStorage.setItem(KEY, JSON.stringify({ volume: this.volume, muted: this.muted })); } catch { /* This visit only. */ }
  }

  /** How long a recorded start cranks before the engine takes over, in seconds. 0 without one. */
  get startLength() {
    const { buffer } = this.clips.slots['engine-start'];
    return buffer ? Math.max(0.3, Math.min(4, buffer.duration - 0.15)) : 0;
  }

  // The first user gesture unlocks one context for the entire page, including model swaps.
  unlock(jeep) {
    if (!jeep || this.failed || document.hidden) return;
    try {
      if (!this.ctx) {
        this.ctx = new AudioContext({ latencyHint: 'interactive' });
        this.build();
        this.bind(jeep);
      }
      if (this.ctx.state !== 'running') this.ctx.resume().catch((e) => this.fail(e));
    } catch (e) {
      this.fail(e);
    }
  }

  fail(error) {
    console.error('Jeep audio unavailable', error);
    this.failed = true;
    this.ctx?.close();
    this.ctx = null;
    this.onError?.();
  }

  build() {
    const ctx = this.ctx;
    this.master = level(ctx);
    this.setVolume();
    const limiter = new DynamicsCompressorNode(ctx, { threshold: -10, knee: 6, ratio: 12, attack: 0.003, release: 0.15 });
    this.master.connect(limiter).connect(ctx.destination);
    this.cabin = filter(ctx, 'lowpass', 16000);
    this.direct = level(ctx, 1);
    this.cabin.connect(this.direct).connect(this.master);
    this.echo = level(ctx);
    this.cabin.connect(new DelayNode(ctx, { delayTime: 0.0085 })).connect(this.echo).connect(this.master);
    this.buses = {};
    this.sources = [];
    this.view = new THREE.Matrix4();
    this.point = new THREE.Vector3();
    this.absent = new Set();
    this.contacts = new WeakMap();
    for (const id of [...Object.keys(POSITIONS), ...Object.keys(PANELS)]) {
      const out = new PannerNode(ctx, { panningModel: 'equalpower', distanceModel: 'inverse',
        refDistance: MIX.refDistance, rolloffFactor: MIX.rolloff });
      out.connect(id === 'dash' ? this.master : this.cabin);
      this.buses[id] = out;
      this.sources.push({ id, out, at: new THREE.Vector3(...(POSITIONS[id] ?? [0, 0, 0])) });
    }
    this.buses.creek = new PannerNode(ctx, { panningModel: 'equalpower', distanceModel: 'inverse', refDistance: MIX.refDistance, rolloffFactor: 1 });
    this.buses.creek.connect(this.cabin);
    const excitation = noise(ctx);
    this.engine = new Engine(ctx, this.buses, excitation, this.tune, this.clips);
    this.mechanics = new Mechanics(ctx, this.buses, excitation, this.tune, this.clips);
  }

  setVolume() {
    if (!this.ctx) return;
    this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume ** 1.5, this.ctx.currentTime, 0.015);
  }

  bind(jeep) {
    this.jeep = jeep;
    for (const source of this.sources) {
      if (!PANELS[source.id]) continue;
      const pieces = jeep.pieces.filter((p) => p.owner === source.id);
      const box = new THREE.Box3();
      for (const p of pieces) box.union(p.box);
      box.getCenter(source.at);
      source.piece = pieces[0];
      source.bodies = pieces.flatMap((p) => p.bodies);
      source.shell = source.bodies.find((b) => /^(Door shell |Hood$|Hardtop shell)/.test(b.name));
    }
    this.mechanics.bind(jeep);
  }

  /** `ear` turns places in the world into places round the listener. */
  collision(prop, point, speed, ear) {
    if (!this.ctx || this.muted || document.hidden) return;
    const now = this.ctx.currentTime;
    if (now < (this.contacts.get(prop) ?? 0)) return;
    this.contacts.set(prop, now + 0.14);
    const p = this.point.fromArray(point).applyMatrix4(ear);
    const out = new PannerNode(this.ctx, { positionX: p.x, positionY: p.y, positionZ: p.z,
      refDistance: MIX.refDistance, rolloffFactor: MIX.rolloff });
    out.connect(this.cabin);
    this.mechanics.prop(out, prop.kind, speed);
    setTimeout(() => out.disconnect(), 900);
  }

  /** A trunk or sapling: 'hit' at some metres a second, 'break' or 'fall'. */
  wood(what, plant, point, speed, ear) {
    if (!this.ctx || this.muted || document.hidden) return;
    const p = this.point.fromArray(point).applyMatrix4(ear);
    const out = new PannerNode(this.ctx, { positionX: p.x, positionY: p.y, positionZ: p.z, refDistance: MIX.refDistance, rolloffFactor: MIX.rolloff });
    out.connect(this.cabin);
    this.mechanics.wood(out, what, plant.thick, speed);
    setTimeout(() => out.disconnect(), 1600);
  }

  /** The winch line: 'hook' it on or off, or 'snap'. */
  line(what) {
    if (this.ctx && !this.muted && !document.hidden) this.mechanics.line(what);
  }

  /** `rustle` is how much brush drags along the Jeep, 0 to 1. `winch` is null when it can't run, `creek` where there is none. */
  update(dt, jeep, rig, pose, driving, lights, motor, rustle = 0, winch = null, creek = null) {
    if (!this.ctx || document.hidden) return;
    const now = this.ctx.currentTime;
    if (jeep !== this.jeep) this.bind(jeep);
    // Work in the listener's frame. The default Web Audio listener faces -Z,
    // exactly like the camera. A teleport never moves the whole sound field.
    this.view.multiplyMatrices(rig.ear, jeep.object.matrix);
    this.absent.clear();
    for (const { id, out, at, piece, bodies, shell } of this.sources) {
      if (bodies && (!piece || jeep.hidden.has(shell) || bodies.every((b) => jeep.hidden.has(b)))) this.absent.add(id);
      const point = this.point.copy(at);
      if (piece) point.applyMatrix4(piece.node.matrix);
      point.applyMatrix4(this.view);
      out.positionX.setTargetAtTime(point.x, now, 0.021);
      out.positionY.setTargetAtTime(point.y, now, 0.021);
      out.positionZ.setTargetAtTime(point.z, now, 0.021);
    }
    const closed = rig.view === 'driver' ? enclosure(jeep.open, this.absent) * (1 - rig.blend) : 0;
    const t = this.tune;
    this.direct.gain.setTargetAtTime(1 - (1 - MIX.cabinGain * t.cabinGain) * closed, now, 0.08);
    this.echo.gain.setTargetAtTime(MIX.reflection * t.echo * closed, now, 0.08);
    this.cabin.frequency.setTargetAtTime(t.cutoff * (16000 / t.cutoff) ** (1 - closed), now, 0.08);
    this.engine.update(now, motor, this.absent.has('hood') ? 1 : unit(jeep.open.hood || 0));
    for (const id in PANELS) {
      const present = !this.absent.has(id) && !(id === 'liftgate' && jeep.topGone);
      this.mechanics.panel(now, dt, id, jeep, present);
    }
    this.mechanics.drivetrain(now, dt, pose, driving, lights);
    this.mechanics.brush(now, rustle);
    this.mechanics.winch(now, winch);
    this.mechanics.creek(now, Boolean(creek));
    if (creek) {
      // It is heard from its nearest bend.
      const { x, y, z } = creek.nearest(rig.camera.position), at = this.point.set(x, y, z).applyMatrix4(rig.ear), { creek: out } = this.buses;
      for (const k of ['X', 'Y', 'Z']) out[`position${k}`].setTargetAtTime(at[k.toLowerCase()], now, 0.08);
    }
  }
}
