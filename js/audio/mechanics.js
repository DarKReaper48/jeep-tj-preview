import { Loop } from './clips.js';
import { MIX, PANELS, ROAD, unit, vary } from './tuning.js';
import { burst, filter, friction, level, strike } from './voices.js';
import { gravel, gravelBank, looseLoad, softLoad, squash } from './gravel.js';

// The visual ease brakes to zero in the last frame. Keep a short memory of
// inbound angular speed so a partial close hits more softly than a full swing.
export function motion(previous, angle, dt) {
  const velocity = (angle - previous.angle) / Math.max(dt, 0.001);
  const memory = Math.exp(-dt / 0.28);
  const energy = memory * previous.energy + (1 - memory) * Math.min(0, velocity) ** 2;
  const result = {
    release: previous.angle === 0 && angle > 0,
    contact: previous.angle > 0 && angle === 0 ? Math.sqrt(energy) : 0,
    speed: Math.abs(velocity),
  };
  previous.energy = velocity < 0 ? energy : 0;
  previous.angle = angle;
  return result;
}

export function impact(speed, mass) {
  // Pressure follows sqrt(kinetic energy). Harder blows excite more sheet modes.
  const strength = unit(speed * Math.sqrt(mass) / 2.12);
  return { strength, amplitude: MIX.panel * (0.12 + 0.88 * strength), ring: 0.54 + 0.68 * strength };
}

/** Panels with recorded sounds of their own. The rest always use the built-in ones. */
const CLIPS = { doorL: 'door', doorR: 'door', hood: 'hood' };

export class Mechanics {
  constructor(ctx, buses, noise, tune, clips) {
    this.clips = clips;
    this.buses = buses;
    this.noise = noise;
    this.tune = tune;
    this.panels = {};
    for (const [id, panel] of Object.entries(PANELS)) {
      this.panels[id] = { rub: friction(ctx, noise, buses[id], panel.rub, 4.8) };
    }
    const stones = gravelBank(ctx), [mud, snow] = ['mud', 'snow'].map((kind) => gravelBank(ctx, (fs) => squash(fs, kind)));
    this.axles = ['front', 'rear'].map((id) => {
      const out = buses[id], tread = filter(ctx, 'lowpass', ROAD.rumbleCutoff);
      tread.connect(out);
      return {
        out, roll: friction(ctx, noise, tread, 120, 0.85), grit: gravel(out, stones), gravel: new Loop(clips.slots.gravel, out),
        mud: gravel(out, mud, () => ROAD.mudSpacing * vary(0.6)), snow: gravel(out, snow, () => ROAD.snowSpacing * vary(0.5)), slosh: friction(ctx, noise, out, 260, 0.9),
        wade: friction(ctx, noise, out, 480, 0.7), splash: friction(ctx, noise, out, 2100, 0.6),
        squeak: friction(ctx, noise, out, 440, 4.2),
      };
    });
    this.scrape = friction(ctx, noise, buses.case, 790, 1.2);
    // Leaves are a soft hiss, twigs on the paint a drier one above it.
    this.leaves = friction(ctx, noise, buses.front, 1500, 0.6);
    this.twigs = friction(ctx, noise, buses.case, 3600, 1.6);
  }

  /** The creek itself: a low murmur with brighter gurgles over it that come and go. Silent where there is none. */
  creek(now, there) {
    if (!this.murmur && !there) return;
    this.murmur ??= [friction(this.buses.creek.context, this.noise, this.buses.creek, 420, 0.8), friction(this.buses.creek.context, this.noise, this.buses.creek, 1300, 2.2), friction(this.buses.creek.context, this.noise, this.buses.creek, 2900, 1.4)];
    if (now < (this.gurgled ?? 0)) return;
    this.gurgled = now + 0.05 + 0.12 * Math.random();
    const much = there ? MIX.creek * this.tune.tire : 0;
    this.murmur[0](now, much * vary(0.2), 420 * vary(0.12), 0.12);
    this.murmur[1](now, much * 1.3 * Math.random() ** 2, 1250 * vary(0.45), 0.04);
    this.murmur[2](now, much * 0.55 * Math.random(), 2900 * vary(0.25), 0.06);
  }

  /** An electric motor behind three stages of planetary gears: a whine that drops, and growls, as it pulls harder. */
  _reel(ctx) {
    const out = level(ctx), dull = filter(ctx, 'lowpass', 2200);
    dull.connect(out).connect(this.buses.winch);
    const tones = [['sawtooth', 1, 0.5], ['square', 0.251, 0.32], ['sawtooth', 2.03, 0.16]].map(([type, times, amount]) => {
      const tone = new OscillatorNode(ctx, { type, frequency: 200 * times }), gain = level(ctx, amount);
      tone.connect(gain).connect(dull);
      tone.start();
      return { tone, times };
    });
    return { out, dull, tones, brushes: friction(ctx, this.noise, out, 2600, 1.1) };
  }

  winch(now, winch) {
    const running = Boolean(winch?.run);
    if (!running && !this.reeling) return;
    const r = (this.reel ??= this._reel(this.buses.winch.context)), load = running ? unit(winch.smooth / 36000) : 0;
    if (running !== Boolean(this.reeling)) strike(this.buses.winch, 620, 0.06, 0.22 * this.tune.hardware, 0, 'bar'); // the contactor
    this.reeling = running;
    // From the no-load speed down to the pull it is rated for, the real motor loses most of its revs.
    const hz = running ? 560 * (1 - 0.66 * load ** 0.6) * (winch.speed ? 1 : 0.35) : 60;
    r.out.gain.setTargetAtTime(running ? MIX.winch * this.tune.hardware * (0.45 + 0.4 * load) : 0, now, running ? 0.05 : 0.07);
    r.dull.frequency.setTargetAtTime(1500 + 1400 * load, now, 0.08);
    for (const { tone, times } of r.tones) tone.frequency.setTargetAtTime(hz * times, now, running ? 0.09 : 0.16);
    r.brushes(now, 0.35, 1900 + 2 * hz);
    if (running && load > 0.12 && Math.random() < 0.05 * load) strike(this.buses.winch, 900 + 900 * Math.random(), 0.05, 0.12 * load * this.tune.hardware, 0, 'bar', 0.5); // turns of line biting into each other
  }

  line(what) {
    const out = this.buses.winch, k = this.tune.hardware;
    if (what === 'snap') {
      strike(out, 210, 0.5, 0.9 * k, 0, 'bar', 0.9);
      strike(out, 1350, 0.22, 0.5 * k, 0.002, 'bar', 1);
      burst(out, this.noise, 3200, 1.1 * k, 0.16, 0, 0.3);
      strike(out, 330, 0.2, 0.5 * k, 0.13);
    } else for (const [hz, t] of [[1180, 0], [760, 0.07], [1420, 0.16]]) strike(out, hz, 0.09, 0.2 * k, t, 'bar', 0.7);
  }

  bind(jeep) {
    for (const [id, state] of Object.entries(this.panels)) {
      state.atStop = jeep.open[id] === 1;
      state.angle = jeep.open[id] ? jeep.travel(id) : 0;
      state.energy = 0;
    }
    this.prev = null;
    this.pose = null;
  }

  fasteners(closing) {
    const { latch } = this.tune;
    for (const [i, out] of [this.buses.strapL, this.buses.strapR].entries()) {
      const t = (closing ? 0.09 : 0) + 0.098 * i * vary(0.13);
      burst(out, this.noise, closing ? 1350 : 610, 0.5 * latch, 0.125, t, closing ? 0.4 : 2.5);
      strike(out, closing ? 245 : 315, 0.083, 0.25 * latch, t, 'membrane', 0.12);
      strike(out, 755, 0.042, 0.13 * latch, t + 0.018, 'bar');
    }
  }

  panel(now, dt, id, jeep, present) {
    const { hinge, latch, panel, decay } = this.tune;
    const p = PANELS[id], s = this.panels[id], out = this.buses[id];
    // Free swing can have a small residual even after the latch seats.
    const { release, contact, speed } = motion(s, jeep.open[id] ? jeep.travel(id) : 0, dt);
    const rate = present ? unit(speed / 2.4) : 0;
    const grain = 0.79 + 0.21 * Math.sin(s.angle * 43 + Math.sin(s.angle * 12));
    s.rub(now, MIX.hinge * hinge * Math.sqrt(rate) * grain, p.rub * (0.69 + 0.32 * rate + 0.13 * grain));
    if (!present) return;
    const delay = id === 'doorR' ? 0.022 : 0;
    if (release && !this.clip(id, 'open', latch, delay)) {
      if (id === 'hood') this.fasteners(false);
      else {
        burst(out, this.noise, 2400, 0.49 * latch, 0.091, delay);
        burst(out, this.noise, 1150, 0.45 * latch, 0.08, delay + 0.038);
        strike(out, 810, 0.061, 0.16 * latch, delay, 'bar');
        strike(out, 398, 0.086, 0.27 * latch, delay + 0.036);
        strike(out, 1470, 0.041, 0.09 * latch, delay + 0.048, 'bar');
      }
      strike(out, p.hz, p.decay * decay * 0.56, 0.135 * panel, delay + 0.056);
    }
    if (rate > 0.08 && now > (s.next || 0)) {
      // Stick-slip in the dry pin. Faster motion tears more asperities loose.
      s.next = now + (0.037 + 0.081 * (1 - rate)) * vary(0.42);
      strike(out, p.rub * vary(0.18), 0.053, 0.036 * rate * hinge, 0, 'bar', 0.24);
    }
    if (!s.atStop && jeep.open[id] === 1) {
      strike(out, p.hz * 1.36, 0.126 * decay, 0.128 * panel, delay, 'membrane', 0.27);
    }
    s.atStop = jeep.open[id] === 1;
    if (contact) this.closePanel(id, contact, delay);
  }

  /** Play a recorded open or close. False when this panel has none. */
  clip(id, move, loudness, delay = 0) {
    return CLIPS[id] ? this.clips.play(`${CLIPS[id]}-${move}`, this.buses[id], loudness, delay) : false;
  }

  // Audition the very same velocity-dependent close without changing the pose.
  closePanel(id, speed, delay = 0) {
    const p = PANELS[id], out = this.buses[id];
    const { amplitude, ring, strength } = impact(speed, p.mass);
    if (this.clip(id, 'close', amplitude * this.tune.panel, delay)) return;
    const body = amplitude * this.tune.panel, catchLevel = amplitude * this.tune.latch;
    const decay = p.decay * this.tune.decay;
    burst(out, this.noise, 670, 1.55 * catchLevel, 0.16, delay);
    burst(out, this.noise, 2770, 0.73 * catchLevel, 0.079, delay + 0.013);
    strike(out, p.hz * 0.61, 0.17, body, delay, 'membrane', 0.2);
    strike(out, p.hz, decay * ring, body * 0.64, delay + 0.005, 'plate', strength);
    strike(out, 445, 0.075, catchLevel * 0.37, delay + 0.012, 'bar');
    strike(out, 1085, 0.054, catchLevel * 0.31, delay + 0.027 * vary(0.17), 'bar');
    strike(out, p.hz * 2.13, decay * 0.45, body * 0.19, delay + 0.045 * vary(0.18));
    if (id === 'hood') this.fasteners(true);
  }

  prop(out, kind, speed) {
    const blow = unit(speed / 5) * this.tune.hardware;
    if (kind === 'drum') {
      strike(out, 152, 0.46, 0.51 * blow, 0, 'plate', unit(blow));
      strike(out, 390, 0.21, 0.19 * blow, 0.012, 'bar');
    } else strike(out, 188, 0.12, 0.24 * blow, 0, 'membrane', 0.16);
  }

  /** Brush along the body, 0 to 1. Uneven, as twig after twig lets go. */
  brush(now, amount) {
    if (!amount && !this.brushed) return;
    this.brushed = amount > 0.004;
    const level = MIX.brush * this.tune.tire * Math.sqrt(unit(amount)), flutter = 0.65 + 0.35 * Math.random();
    this.leaves(now, level * (0.8 + 0.2 * flutter), 1100 + 900 * amount, 0.06);
    this.twigs(now, 0.45 * level * flutter ** 2, 3200 + 1400 * Math.random(), 0.03);
    if (Math.random() < 0.09 * amount) burst(this.buses.front, this.noise, 2600, 0.5 * level, 0.03);
  }

  /** Metal on a trunk, wood that breaks, a tree that comes down. Thicker is lower and louder. */
  wood(out, what, thick, speed) {
    const { hardware } = this.tune, big = unit(thick / 0.16), low = 1 / (0.35 + 0.65 * big);
    if (what === 'hit') {
      const blow = unit(speed / 3) * hardware;
      strike(out, 118 * low, 0.11 + 0.08 * big, (0.12 + 0.62 * big) * blow, 0, 'bar', 0.2 + 0.3 * unit(speed / 4));
      if (thick > 0.08) strike(out, 92, 0.24, 0.5 * big * blow, 0.004, 'plate', 0.3);
      burst(out, this.noise, 900, 0.3 * blow, 0.07, 0.004);
    } else if (what === 'break') {
      // Fibres tear one after another, the last of them the loudest.
      const n = 4 + Math.round(9 * big);
      for (let i = 0, t = 0; i < n; i++) {
        const k = (0.25 + 0.75 * (i / n) ** 2) * hardware * (0.35 + 0.75 * big);
        strike(out, (620 + 900 * Math.random()) * Math.sqrt(low), 0.025 + 0.03 * Math.random(), 0.6 * k, t, 'bar', 0.95);
        burst(out, this.noise, 2300 * Math.sqrt(low), 0.8 * k, 0.022, t);
        t += (0.012 + 0.07 * Math.random() ** 2) * (0.6 + big);
      }
    } else {
      const down = unit(speed / 9) * hardware * (0.15 + 0.85 * big);
      burst(out, this.noise, 420, 0.7 * down, 0.9, 0, 0.4);
      burst(out, this.noise, 2100, 0.4 * down, 0.8);
      strike(out, 58, 0.26, 0.6 * down, 0.01, 'membrane', 0.1);
    }
  }

  drivetrain(now, dt, pose, driving, lights) {
    const { lowRange, lockers, impact: force, steer } = pose;
    const b = this.buses, prev = this.prev;
    const { hardware, tire, suspension } = this.tune;
    if (prev && lights !== prev.lights) strike(b.dash, 1520, 0.047, 0.17 * hardware, 0, 'bar');
    const continuous = pose === this.pose;
    if (continuous && driving) {
      if (lowRange !== prev.lowRange || lockers !== prev.lockers) {
        strike(b.case, 485, 0.08, 0.22 * hardware, 0, 'bar');
        strike(b.case, lowRange !== prev.lowRange ? 134 : 208, 0.17, 0.33 * hardware, 0.056);
      }
      if (force > prev.force + 4200) strike(b.case, 96, 0.26, hardware * 0.4 * unit(force / 14000));
    }
    this.scrape(now, driving ? unit(force / 6200) * unit(Math.abs(pose.speed)) * 0.32 * hardware : 0, 640);
    this.axles.forEach((s, i) => {
      const axle = pose.axles[i], a = pose.wheels[i * 2], c = pose.wheels[i * 2 + 1];
      const load = a.load + c.load;
      const slip = (a.load * a.slipSpeed + c.load * c.slipSpeed) / Math.max(1, load);
      const speed = driving ? Math.max(0, Math.abs(pose.speed) + slip - 0.08) : 0;
      const road = unit(load / 7400) * unit(speed / 6);
      const volume = MIX.tire * tire * Math.sqrt(road);
      s.roll(now, volume * ROAD.rumble, 88 + 110 * road);
      const loose = volume ? (looseLoad(pose.world, a) + looseLoad(pose.world, c)) / load : 0;
      const recorded = s.gravel.update(now, volume * loose * ROAD.recorded, 0.8 + 0.4 * unit(speed / 6));
      const [m, n] = [a, c].map(softLoad), wet = volume * unit((m.mud * a.load + n.mud * c.load) / Math.max(1, load)), white = volume * unit((m.snow * a.load + n.snow * c.load) / Math.max(1, load));
      s.mud(now, dt, speed, wet * ROAD.mud);
      s.snow(now, dt, speed, white * ROAD.snow);
      s.slosh(now, wet * ROAD.slosh * (0.6 + unit(slip / 2)), 210 + 260 * unit(speed / 5), 0.09);
      // Water parts with a rush, and splashes higher up the faster the wheels go.
      const deep = volume * unit(((a.deep ?? 0) + (c.deep ?? 0)) / 0.5) * ROAD.wade, surge = 0.75 + 0.5 * Math.random();
      s.wade(now, deep * surge, 330 + 420 * unit(speed / 4), 0.07);
      s.splash(now, deep * surge * 0.7 * unit(speed / 3), 1500 + 1500 * unit(speed / 4), 0.05);
      if (volume && !recorded) {
        s.grit(now, dt, speed, volume * loose * ROAD.crunch * (1 + unit(slip / 3)));
      }
      if (continuous) {
        const change = Math.abs(axle.h - s.h) + 0.66 * Math.abs(axle.roll - s.angle) + (i ? 0 : 0.09 * Math.abs(steer - prev.steer));
        const flex = unit((change / Math.max(dt, 0.001) - 0.018) / 0.45);
        s.squeak(now, MIX.suspension * suspension * flex * 0.48, 330 + 290 * flex);
        const blow = unit((load - s.load - 4600) / 18000);
        if (driving && blow && now >= (s.next || 0)) {
          s.next = now + 0.115;
          if (!this.clips.play('suspension', s.out, 2 * MIX.suspension * suspension * blow)) {
            strike(s.out, 74, 0.23, MIX.suspension * suspension * 1.7 * blow, 0, 'membrane');
            strike(s.out, 315, 0.165, MIX.suspension * suspension * 0.63 * blow, 0.019, 'bar');
          }
        }
      }
      s.load = load;
      s.h = axle.h;
      s.angle = axle.roll;
    });
    this.pose = pose;
    this.prev = { lights, lowRange, lockers, force, steer };
  }
}

export function enclosure(open, absent) {
  const gap = (id) => absent.has(id) ? 1 : open[id] || 0;
  return (1 - gap('hardtop')) * (1 - 0.55 * gap('doorL')) * (1 - 0.45 * gap('doorR'))
    * (1 - 0.26 * gap('tailgate')) * (1 - 0.24 * gap('liftgate'));
}
