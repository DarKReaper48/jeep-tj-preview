import { CombustionProcessor } from '../../lib/audio/combustion-worklet.js';
import { firingAngles } from '../../lib/audio/profiles.js';
import { AMC, vary } from './tuning.js';

// Engine_Sim supplies the absolute 720° cycle position, including crank ripple.
// Outputs: front and rear exhaust, intake, then airflow, rocker contacts and valve seating.
export class JeepProcessor extends CombustionProcessor {
  constructor(options) {
    super(options);
    const cam = AMC.cam;
    this.eventsAtCam = [];
    this.nextCam = 0;
    this.cycle = 0;
    this.flow = new Float32Array(1440);
    for (const firing of firingAngles(AMC).values()) {
      const contact = (degrees, out, gain) => {
        this.eventsAtCam.push({ phase: ((firing + degrees) % 720) / 720, out, gain: gain * vary(0.12) });
      };
      contact(180 - cam.exhaustLead, 4, 0.55);
      contact(360 - cam.intakeLead, 4, 0.45);
      contact(360 + cam.exhaustLag, 5, 1);
      contact(540 + cam.intakeLag, 5, 0.83);

      // Approximate inflow with valve lift times piston speed on the downstroke.
      // Tabulate once so overlapping intake strokes sum without per-sample trig.
      for (let i = 0; i < 360; i++) {
        const angle = i / 2;
        const lift = Math.sin(Math.PI * (angle + cam.intakeLead) / (180 + cam.intakeLead + cam.intakeLag));
        const at = ((firing + 360) * 2 + i) % this.flow.length;
        this.flow[at] += lift * lift * Math.sin(Math.PI * angle / 180);
      }
    }
    this.eventsAtCam.sort((a, b) => a.phase - b.phase);
  }

  onPhase(abs, out, i) {
    out[3][0][i] = this.flow[Math.floor((abs % 1) * this.flow.length)];
    const event = this.eventsAtCam[this.nextCam];
    if (abs < this.cycle + event.phase) return;
    // Keep impulse area constant as the device sample rate changes.
    out[event.out][0][i] = event.gain * vary(0.09) * sampleRate / 48000;
    if (++this.nextCam === this.eventsAtCam.length) {
      this.nextCam = 0;
      this.cycle++;
    }
  }
}

registerProcessor('jeep-engine', JeepProcessor);
