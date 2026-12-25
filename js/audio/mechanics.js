import { Loop } from './clips.js';
import { MIX, PANELS, ROAD, unit, vary } from './tuning.js';
import { burst, filter, friction, strike } from './voices.js';
import { gravel, gravelBank, looseLoad } from './gravel.js';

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
    const stones = gravelBank(ctx);
    this.axles = ['front', 'rear'].map((id) => {
      const out = buses[id], tread = filter(ctx, 'lowpass', ROAD.rumbleCutoff);
      tread.connect(out);
      return {
        out, roll: friction(ctx, noise, tread, 120, 0.85), grit: gravel(out, stones), gravel: new Loop(clips.slots.gravel, out),
        squeak: friction(ctx, noise, out, 440, 4.2),
      };
    });
    this.scrape = friction(ctx, noise, buses.case, 790, 1.2);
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
