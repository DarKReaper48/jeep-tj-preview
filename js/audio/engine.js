import { bankAngles, pipeFrequency, pipeDelay } from '../../lib/audio/profiles.js';
import { buildEngineWaves, combustionSpec, crankRipple } from '../../lib/audio/pulse.js';
import { RecordedEngine } from './clips.js';
import { AMC, MIX, VOICES, unit } from './tuning.js';
import { filter, friction, level, strike } from './voices.js';

export class Engine {
  constructor(ctx, buses, noise, tune, clips) {
    this.ctx = ctx;
    this.buses = buses;
    this.tune = tune;
    const engine = this.block = level(ctx, tune.motor);
    engine.connect(buses.engine);
    this.tail = level(ctx, MIX.exhaust * tune.exhaust * tune.motor);
    this.clips = clips;
    // Recordings are heard mostly at the tailpipe, and a little through the engine bay.
    const recorded = level(ctx, MIX.recorded);
    recorded.connect(buses.exhaust);
    recorded.connect(level(ctx, 0.35)).connect(buses.engine);
    this.recorded = new RecordedEngine(ctx, clips, recorded);
    this.built = level(ctx, 1); // the built-in engine's share of the engine bay
    this.built.connect(engine);
    this.induction = level(ctx, MIX.intake * tune.intake);
    // Open pipe reflection followed by the muffler. Its round-trip delay
    // produces a comb of cancellations, with a broad quarter-wave emphasis.
    const header = this.header = filter(ctx, 'highpass', 28);
    // The front three cylinders have further to go before the two pipes meet.
    this.pipes = [new DelayNode(ctx), level(ctx, 1)];
    for (const p of this.pipes) p.connect(header);
    const reflected = new DelayNode(ctx, { delayTime: pipeDelay(AMC.tailpipe, AMC.hotGas) });
    const pipe = filter(ctx, 'peaking', pipeFrequency(AMC.manifold, AMC.hotGas), 1.1, 4);
    // Two stages, so it stays deep when revs push the harmonics up.
    this.muffler = [filter(ctx, 'lowpass', 450, 0.8), filter(ctx, 'lowpass', 450, 0.6)];
    this.body = filter(ctx, 'peaking', 90, 1.1);
    this.throat = filter(ctx, 'peaking', 215, 1.3);
    header.connect(reflected).connect(level(ctx, -0.38)).connect(pipe);
    // Exhaust pressure saturates at the collector. The asymmetry brings out
    // the second order even on speakers that roll off the 35 Hz idle pulse.
    const curve = Float32Array.from({ length: 1025 }, (_, i) => {
      const x = i / 512 - 1;
      return Math.tanh(3.4 * x) * (x > 0 ? 0.56 : 0.39);
    });
    const collector = new WaveShaperNode(ctx, { curve, oversample: '2x' });
    header.connect(pipe).connect(collector).connect(filter(ctx, 'highpass', 34)).connect(this.body).connect(this.throat)
      .connect(this.muffler[0]).connect(this.muffler[1]).connect(this.tail).connect(buses.exhaust);
    // Gas rushing out with each pulse, which is most of what makes it breathe instead of hum.
    const puff = new WaveShaperNode(ctx, { curve: Float32Array.from({ length: 513 }, (_, i) => Math.max(0, i / 256 - 1)) });
    this.rush = level(ctx);
    collector.connect(puff).connect(filter(ctx, 'lowpass', 160)).connect(this.rush.gain);
    this.hiss = friction(ctx, noise, this.rush, 420, 0.5);
    this.rush.connect(this.muffler[0]);

    this.airbox = filter(ctx, 'peaking', AMC.intake, 2.3, 5);
    this.cover = filter(ctx, 'lowpass', 620);
    this.airbox.connect(filter(ctx, 'lowpass', 1500)).connect(this.induction).connect(this.cover).connect(this.built);
    this.flow = level(ctx);
    this.breath = friction(ctx, noise, this.flow, AMC.throatHz, 1.65);
    this.flow.connect(this.induction);

    // The softer rocker motion and harder seat contacts excite different modes.
    this.rocker = filter(ctx, 'bandpass', AMC.rockerHz, 2.2);
    this.seat = filter(ctx, 'bandpass', AMC.seatHz, 3.4);
    this.valves = level(ctx);
    this.rocker.connect(this.valves);
    this.seat.connect(this.valves);
    this.valves.connect(filter(ctx, 'lowpass', 3500)).connect(this.cover);
    this.metal = level(ctx);
    // Keep the block's low knock separate from the brighter valve contacts.
    header.connect(filter(ctx, 'highpass', 215, 0.8)).connect(filter(ctx, 'lowpass', AMC.blockCutoff))
      .connect(this.metal).connect(this.cover);
    this.starter = level(ctx);
    const gear = level(ctx, 0.86);
    this.starter.connect(gear).connect(engine);
    this.brush = friction(ctx, noise, this.starter, 1300, 1.2);
    // Pinion, ring gear and commutator, slowed on every compression stroke.
    this.mesh = new OscillatorNode(ctx, { type: 'sawtooth' });
    this.mesh.connect(filter(ctx, 'lowpass', 1350)).connect(level(ctx, 0.32)).connect(this.starter);
    this.mesh.start();
    this.compression = new OscillatorNode(ctx);
    this.compression.connect(level(ctx, 52)).connect(this.mesh.frequency);
    this.compression.connect(level(ctx, -0.45)).connect(gear.gain);
    this.compression.start();
    this.on = false;
    this.prepare();
  }

  async prepare() {
    const ctx = this.ctx;
    try {
      await ctx.audioWorklet.addModule(new URL('./jeep-worklet.js', import.meta.url));
      if (ctx.state === 'closed') return;
      const spec = combustionSpec(AMC, bankAngles);
      spec.seed = Math.floor(Math.random() * 0xffffffff);
      const worklet = new AudioWorkletNode(ctx, 'jeep-engine', {
        numberOfInputs: 0, numberOfOutputs: 6, outputChannelCount: [1, 1, 1, 1, 1, 1],
        processorOptions: spec,
      });
      worklet.connect(this.pipes[0], 0);
      worklet.connect(this.pipes[1], 1);
      worklet.connect(this.airbox, 2);
      worklet.connect(this.flow.gain, 3);
      worklet.connect(this.rocker, 4);
      worklet.connect(this.seat, 5);
      this.params = worklet.parameters;
      worklet.onprocessorerror = () => this.fallback();
    } catch {
      if (ctx.state !== 'closed') this.fallback();
    }
  }

  // Engine_Sim's band-limited source for browsers without AudioWorklet.
  fallback() {
    this.params = null;
    // Without crank phase, follow the broad envelope of the intake wave.
    const rectifier = new WaveShaperNode(this.ctx, {
      curve: Float32Array.from({ length: 513 }, (_, i) => unit((i / 256 - 1) * 5)),
    });
    this.airbox.connect(rectifier).connect(filter(this.ctx, 'lowpass', 240)).connect(this.flow.gain);
    this.airbox.connect(this.rocker);
    const waves = buildEngineWaves(this.ctx, AMC, bankAngles);
    this.oscs = [];
    for (const [pair, out] of [[waves.banks[0], this.pipes[0]], [waves.banks[1], this.pipes[1]], [waves.intake, this.airbox]]) {
      for (const side of ['soft', 'hard']) {
        const osc = new OscillatorNode(this.ctx, { periodicWave: pair[side] });
        const gain = level(this.ctx);
        osc.connect(gain).connect(out);
        osc.start();
        this.oscs.push({ osc, gain, side });
      }
    }
  }

  update(now, motor, hood) {
    const { rpm, load, crank, fire, on } = motor;
    const t = this.tune;
    const speed = unit((rpm - AMC.idleRpm) / (AMC.redlineRpm - AMC.idleRpm));
    const target = (param, value, tc = 0.025) => param.setTargetAtTime(value, now, tc);
    const rotating = unit(rpm / AMC.starterRpm);
    // Recordings run while it fires, and the built-in engine fills in at speeds that have none.
    const loud = (0.55 + 0.25 * load + 0.5 * Math.sqrt(speed)) * (on ? fire : rotating) * t.exhaust * t.motor;
    const share = this.recorded.update(now, rpm, loud, load, t.brightness);
    target(this.block.gain, t.motor);
    target(this.built.gain, share);
    const voice = VOICES[t.voice];
    target(this.tail.gain, MIX.exhaust * voice.level * t.exhaust * t.motor * share);
    target(this.pipes[0].delayTime, pipeDelay(voice.front, AMC.hotGas) / 2);
    target(this.pipes[1].gain, voice.rear);
    target(this.body.frequency, voice.body);
    target(this.body.gain, voice.bodyGain);
    target(this.throat.frequency, voice.throat);
    target(this.throat.gain, voice.throatGain);
    target(this.induction.gain, MIX.intake * t.intake);
    if (on !== this.on) {
      strike(this.buses.dash, 1190, 0.046, 0.2 * t.motor, 0, 'bar');
      // A recorded start or stop stands in for the built-in starter, solenoid and shudder.
      this.taped = this.clips.play(on ? 'engine-start' : 'engine-stop', this.buses.engine, t.motor * (on ? t.starter : 1));
      if (!this.taped) strike(this.block, on ? 355 : 254, 0.095, 0.25, 0.034);
      this.on = on;
    }
    if (this.cranking && !crank && !this.taped) strike(this.block, 575, 0.09, 0.15);
    if (this.spinning && !rpm && !this.taped) strike(this.block, 82, 0.18, 0.23, 0, 'membrane');
    this.spinning = rpm > 0;
    this.cranking = crank > 0;
    target(this.compression.frequency, crank * AMC.starterRpm / 20);
    target(this.mesh.frequency, 139 * crank * AMC.starterRpm / 60);
    target(this.starter.gain, this.taped ? 0 : MIX.starter * t.starter * crank, 0.014);
    this.brush(now, crank, 440 + crank * 1130);
    // Compression pumping is audible while cranking and during run-down.
    const amp = rotating * (0.25 + 0.39 * load + 0.19 * speed) * (this.taped && !fire ? 0 : 0.29 + 0.71 * fire);
    const f0 = Math.max(1, rpm / 120);
    if (this.params) {
      const p = this.params;
      target(p.get('f0'), f0);
      target(p.get('load'), load);
      target(p.get('rough'), Math.min(1, t.rough + voice.rough));
      target(p.get('amp'), amp);
      target(p.get('ripple'), crankRipple(AMC, rpm, load));
      target(p.get('low'), 1 - speed);
    } else if (this.oscs) {
      // The fallback has no per-firing jitter. Vary its cycle coherently.
      const flutter = t.rough * (Math.random() - 0.5);
      for (const { osc, gain, side } of this.oscs) {
        target(osc.frequency, f0 * (1 + flutter * 0.045));
        target(gain.gain, amp * (1 + flutter * 0.4) * (side === 'soft' ? 1 - load : load));
      }
    }
    for (const m of this.muffler) target(m.frequency, (voice.cutoff + speed * voice.revs + load * voice.load) * t.brightness);
    this.hiss(now, voice.flow * rotating * (0.35 + 0.65 * load), 420 + 260 * speed);
    target(this.cover.frequency, 840 + hood * 5200);
    target(this.metal.gain, (0.28 + 0.52 * hood) * t.valve);
    this.breath(now, rotating * (0.025 + load * 0.19), AMC.throatHz + speed * 380);
    target(this.valves.gain, MIX.valve * t.valve * rotating * (0.56 + hood) * (1 - 0.42 * speed));
  }
}
