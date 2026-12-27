// Ties it together: the world, the Jeep that came out of Fusion, the controls and the page.
import * as THREE from 'three';
import { loadPlants, loadRocks } from './assets.js';
import { Tuner } from './audio/tuner.js';
import { Sound } from './audio/sound.js';
import { Ignition } from './ignition.js';
import { CameraRig, VIEWS } from './camera.js';
import { Cling } from './cling.js';
import { VEHICLE } from './config.js';
import { Controls, gestures } from './controls.js';
import { HOURS, clock, isDim, isNight } from './daylight.js';
import { TrailDriver } from './driver.js';
import { Gauges } from './gauges.js';
import { Jeep } from './jeep.js';
import { ForcesView } from './forces.js';
import { fetchModel, listModels, unpack } from './library.js';
import { JeepShade } from './light.js';
import { TrailMap } from './map.js';
import { jeepShapes } from './props.js';
import { VehicleSim } from './sim.js';
import { Stand } from './stand.js';
import { MUD, PACKED, SNOW } from './surfaces.js';
import { PICTURES, Pace } from './pace.js';
import { RANGE, STANDARD } from './suspension.js';
import { TRAILS } from './trails.js';
import { M8000, Winch } from './winch.js';
import { WinchPoints } from './points.js';
import { WinchView } from './winchview.js';

const $ = (id) => document.getElementById(id);
const root = document.documentElement;
const phone = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 900;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const darkScheme = matchMedia('(prefers-color-scheme: dark)');

const hot = window.claude?.hot;

/** Buttons that stay on or off. Those marked `keep` are remembered across model swaps. */
const TOGGLES = ['hood', 'doors', 'gate', 'top', 'xray', 'lights', 'night', 'low', 'lockers', 'forces'];

/** Camera angle for the opening shot, from ahead of the driver's side. */
const HERO = -2.62;
const DAY_RATE = 0.28; // hours a second while the day plays
const TURN_RATE = 0.9; // how fast A and D turn the wheels in photo mode, in full turns to one side a second
const stuck = new THREE.Vector4();
const MENUS = { nav: 'navigate', setup: 'settings' }; // each menu, and the button that opens it

class App {
  constructor(saved) {
    this.saved = saved;
    this.sound = new Sound();
    this.motor = new Ignition();
    this.cling = new Cling(); // the mud and the snow on the Jeep
    this.models = [];
    this.mode = 'drive'; // or 'photo', with time standing still, or 'inspect', with the Jeep lifted as well
    this.on = Object.fromEntries(TOGGLES.map((t) => [t, saved.on?.[t] ?? t === 'low']));
    this.auto = false;
    this.turn = 0; // where the front wheels point in photo mode, from -1 (right) to 1 (left)
    this.steps = 0;
    this.tick = 0;
    this.sinceTouch = 0;
    this.touched = Boolean(saved.on);
    const asked = new URLSearchParams(location.search).get('trail'); // so a link can lead straight to one
    this.trail = [saved.trail, asked].find((t) => Object.hasOwn(TRAILS, t ?? '')) ?? 'hilltop';
    this.day = saved.day ?? TRAILS[this.trail].hour; // where the Night button goes back to
    this.hour = this.hourGoal = saved.hour ?? (saved.on?.night ? HOURS.night : this.day);
    this.psi = this.psiGoal = saved.psi ?? VEHICLE.tire.pressure;
    this.setup = { ...STANDARD, ...saved.setup };
    this.lift = this.setup.lift; // on its way to where the slider is
  }

  async open() {
    this._renderer();
    this._page();
    this._credit();
    this.world = this._world();
    this.world.catch(() => {}); // reported by whoever waits for it
    this.models = await listModels();
    const entry = this.models.find((m) => m.version === this.saved.version) ?? this.models[0];
    if (!entry) throw new Error('No exported model was found.');
    await this.load(entry);
    await this._begin();
  }

  /** The first model is in: put things back as they were and start drawing. */
  async _begin() {
    if (this.running) return;
    this.running = true;
    for (const t of TOGGLES) if (t !== 'night') this.set(t, this.on[t], true);
    if (this.saved.at) this._settle(...this.saved.at);
    if (VIEWS[this.saved.view]) this.view(this.saved.view);
    if (this.saved.view === undefined) this.rig.look.yaw = HERO;
    if (['photo', 'inspect'].includes(this.saved.mode)) this.setMode(this.saved.mode);
    hot?.snapshot?.(() => this.snapshot());
    await this._ready();
  }

  /** Light the place, build every shader and start drawing. */
  async _ready() {
    this._signs();
    this.progress('Setting the scene, working out the shadows', 0.98);
    await this.daylight.ready();
    this.setHour(this.hour);
    this.jeep.follow(this.mode === 'inspect' ? this.stand.jeep : this.sim);
    this.rig.update(0, this.jeep.object.matrix, this.jeep.eye, false);
    this._surround(true);
    this._clock(0);
    this.outdoors.uniforms.uDust.value = 0.4;
    // Shade the Jeep's corners and build every shader behind the loading screen, without freezing the page.
    while (!this.shade.ready && !this.lost) {
      this.shade.update(true);
      await new Promise((next) => setTimeout(next));
    }
    if (!this.lost) this.progress('Setting the scene, getting the graphics card ready', 1);
    // If this takes too long, start anyway: the rest is built as it comes into view.
    if (!this.lost) await Promise.race([this.renderer.compileAsync(this.scene, this.rig.camera).catch(() => {}), new Promise((next) => setTimeout(next, 20000))]);
    if (this.lost) {
      this.running = false;
      throw new Error(`The graphics driver reset at "${$('loadText').textContent}". Wait two minutes, then try again.`);
    }
    this.cover = $('loading');
    this._leave();
  }

  snapshot() {
    const h = Math.atan2(-this.sim.R[6], this.sim.R[0]);
    return { on: this.on, hour: this.hourGoal, day: this.day, psi: this.psiGoal, setup: this.setup, mode: this.mode, view: this.choice?.view ?? (this.mode === 'drive' ? this.rig.view : this.cut.view), version: this.entry?.version, trail: this.trail, at: [this.sim.pos[0], this.sim.pos[2], h] };
  }

  // ---------------------------------------------------------------- world

  _renderer() {
    const canvas = $('view');
    let renderer;
    try {
      renderer = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    } catch {
      throw new Error('3D graphics (WebGL) is turned off here. If the graphics driver has just reset, wait two minutes and try again.');
    }
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap; // its filter is replaced in light.js
    renderer.shadowMap.autoUpdate = false;
    this.pace = new Pace(devicePixelRatio, { phone });
    this.scale = this.pace.scale;
    this.scene = new THREE.Scene();
    this.forces = new ForcesView($('forces'));
    this.scene.add(this.forces.object);
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
      if (!$('loading')) this.say('The graphics card reset. Reload the page to carry on.', 0);
    });
  }

  /** Fetch the photographs and scans of the chosen trail, then lay out its ground, scenery and light. */
  async _world() {
    const { renderer, scene } = this, lite = phone, trail = TRAILS[this.trail];
    this.share = { model: 0, scene: 0 };
    let done = 0;
    const count = (promise) => Promise.resolve(promise).then((v) => {
      this.share.scene += 1 / trail.parts;
      done++;
      if (this.waiting) this.progress(`Setting the scene, ${done} of ${trail.parts} parts loaded`, 0.65 + (0.3 * done) / trail.parts);
      return v;
    });
    // Every trail uses the same scanned rocks and plants.
    this.scans ??= { rocks: loadRocks({ lite }), plants: loadPlants({ lite }) };
    const world = await trail.open(renderer, { lite, count, ...this.scans });
    Object.assign(this, world);
    world.daylight.set(this.hour);
    if (!world.outdoors.wide) world.outdoors.bakeSky();
    scene.add(world.daylight.object, world.outdoors.object, world.scenery.object);
    this.driver = new TrailDriver(world.terrain);
    this.rig = new CameraRig(1, world.terrain, { plants: (...at) => world.scenery.plantsNear(...at), grass: (...at) => world.scenery.grassAt(...at), light: world.daylight, route: new TrailDriver(world.terrain) });
    this._woods(world.woods);
    world.props.onImpact = (prop, at, speed) => this.sound.collision(prop, at, speed, this.rig.ear);
    this.rig.still = calm.matches;
    this._draw();
  }

  /** What it sounds and looks like when the Jeep hits a trunk, breaks one, or one comes down. */
  _woods(woods) {
    const say = (what, p, at, speed) => this.sound.wood(what, p, at, speed, this.rig.ear), r = () => Math.random() - 0.5;
    const shed = (p, from, to, n) => {
      if (calm.matches || !this.scenery.splash) return;
      for (let i = 0; i < n; i++) {
        const y = from + (to - from) * Math.random();
        this.scenery.splash('needles', p.x + r() * p.wide, p.y + y, p.z + r() * p.wide, 1.2 * r(), 0.8 * Math.random(), 1.2 * r(), 0.012 + 0.022 * Math.random());
      }
    };
    woods.onHit = (p, at, speed) => {
      say('hit', p, at, Math.abs(speed));
      shed(p, 0.5, Math.min(p.high, 3), 10 * Math.min(1.5, Math.abs(speed)) * Math.min(1, p.high / 3));
    };
    woods.onBreak = (p, at) => {
      say('break', p, at, 1);
      shed(p, 0.1, Math.min(p.high, 3), 6 + 200 * p.thick);
      for (let i = 0; i < 100 * p.thick; i++) this.scenery.kick(p.x + r() * 0.4, p.y + 0.1, p.z + r() * 0.4, r(), 0.5 + 0.5 * Math.random(), r(), 0.25 + 0.3 * Math.random());
    };
    woods.onFall = (p, at, speed) => {
      say('fall', p, at, speed);
      if (!calm.matches) for (let i = 0; i < Math.min(14, 1.5 * p.high); i++) this.scenery.kick(p.x + (at[0] - p.x) * (0.4 + Math.random()), at[1], p.z + (at[2] - p.z) * (0.4 + Math.random()), 1.6 * r(), 0.4 * Math.random(), 1.6 * r(), 0.4 + 0.4 * Math.random());
    };
  }

  /** Put the trail in the Navigate menu: its map, what Auto drive does there, and its waypoints. */
  _signs() {
    const trail = TRAILS[this.trail], { places } = this.terrain;
    for (const b of $('trails').children) b.setAttribute('aria-pressed', b.dataset.trail === this.trail);
    $('autoAbout').textContent = trail.auto;
    $('waypoints').replaceChildren(...Object.entries(trail.places).map(([key, name], i) => {
      const button = el('button', ''), label = el('span', name), { metres } = places[key];
      button.type = 'button';
      button.dataset.place = key;
      if (metres !== undefined) label.append(el('small', `${(metres / 1000).toFixed(1)} km`));
      button.append(el('b', i + 1), label);
      return button;
    }));
    this.map.open(this.terrain, trail.map);
    $('view').setAttribute('aria-label', `${trail.about} Drag to look around, tap a door or the hood to open it.`);
  }

  /** Whose measurements and pictures the trail is made from: on the loading screen, and behind the version button. */
  _credit() {
    const { name, credit } = TRAILS[this.trail];
    $('trailName').textContent = `Trail: ${name}`;
    for (const id of ['trailCredit', 'loadCredit']) {
      const line = $(id) ?? this.cover.querySelector(`#${id}`);
      line.replaceChildren(...credit.map((part) => (typeof part === 'string' ? part : Object.assign(document.createElement('a'), { textContent: part[0], href: part[1], target: '_blank', rel: 'noopener' }))));
    }
  }

  /** Move to another trail. The Jeep keeps its open doors, lights and dirt; the clock goes to a good hour there. */
  async setTrail(name) {
    if (name === this.trail || !this.running) return;
    this.renderer.setAnimationLoop(null);
    this.lap(false);
    this.ignite(false);
    this.menu(null);
    this.setMode('drive');
    this.settling = false;
    const old = { trail: this.trail, hour: this.hour, day: this.day }, { cover } = this, night = this.on.night;
    cover.classList.remove('done', 'failed');
    $('app').append(cover);
    this.progress(`On the way to ${TRAILS[name].name}`, 0);
    this.trail = name;
    this._credit();
    this.waiting = true;
    this.playing = false;
    this._playButton();
    this.day = TRAILS[name].hour;
    this.hour = this.hourGoal = night ? HOURS.night : this.day;
    const was = { daylight: this.daylight, outdoors: this.outdoors, scenery: this.scenery }, view = this.choice?.view ?? this.rig.view;
    try {
      await (this.world = this._world());
    } catch (error) {
      // Stay where we were.
      console.error(error);
      Object.assign(this, old, { hourGoal: old.hour, world: Promise.resolve(), waiting: false });
      this._credit();
      this._leave();
      this.say('That trail could not be loaded. Check the connection and try again.', 8);
      return;
    }
    this.waiting = false;
    this.progress('Putting the Jeep on the trail', 0.98);
    await new Promise((next) => setTimeout(next, 30));
    this.jeep.object.removeFromParent();
    this.scene.environment = null;
    for (const o of Object.values(was)) o.object.removeFromParent();
    const { jeep } = this, { open, explode } = jeep;
    this.jeep = this.sim = null;
    await this.use(this.buffer);
    Object.assign(this.jeep.open, open);
    this.jeep.explode = explode;
    for (const t of TOGGLES) if (t !== 'night') this.set(t, this.on[t], true);
    jeep.dispose();
    was.scenery.object.traverse((o) => {
      o.geometry?.dispose();
      for (const m of [o.material].flat()) m?.dispose();
      if (o.isInstancedMesh) o.dispose();
    });
    was.scenery.dispose?.();
    was.outdoors.dispose();
    was.daylight.dispose();
    this.rig.set(view);
    this.rig.look.yaw = view === 'chase' ? HERO : 0;
    this.touched = false;
    this.announced = this.over = null;
    await this._ready();
  }

  /** Take the cover off again. */
  _leave() {
    const { cover } = this;
    cover.classList.add('done');
    setTimeout(() => cover.classList.contains('done') && cover.remove(), 500);
    this.last = performance.now();
    this.renderer.setAnimationLoop((now) => this.frame(now));
  }

  /** In open country the ground, its shadows and what stands on it are laid out round the Jeep as it goes. */
  _surround(now = false) {
    const { outdoors, scenery, jeep, rig } = this;
    if (!outdoors.wide) return;
    const focus = new THREE.Vector3(1.25, 0.8, 0).applyMatrix4(jeep.object.matrix);
    outdoors.update(jeep.object.matrix, focus);
    if (scenery.follow(rig.camera.position, focus, now)) this.stale = { shadows: this.stale?.shadows ?? false, mirror: true };
    if (now) outdoors.again();
    outdoors.follow();
  }

  /** Say what went wrong on the cover, with a way to try again. */
  _failed(error) {
    console.error(error);
    $('loading').classList.add('failed');
    $('loadText').textContent = error.message || 'The preview could not start.';
    $('retry').hidden = false;
    // A model from a file still works once the scene is in.
    this.world?.then(() => ($('openLocal').hidden = Boolean(this.lost)), () => {});
  }

  // ---------------------------------------------------------------- time of day

  /** Move the clock. The sun, sky, shadows and reflections follow in the next frames. */
  setHour(hour) {
    this.hour = hour;
    const { daylight } = this;
    daylight.set(hour);
    this.stale = { shadows: true, mirror: true };
    $('hour').value = hour;
    $('hour').setAttribute('aria-valuetext', clock(hour));
    $('time').textContent = clock(hour);
    const night = isNight(this.hourGoal);
    if (night !== this.on.night) {
      this.on.night = night;
      this.button('night').setAttribute('aria-pressed', night);
      this._theme();
    }
    // Lamps come on at dusk and go off at dawn. The Lights button still works in between.
    const dusk = isDim(hour);
    if (this.dusk !== undefined && dusk !== this.dusk && dusk !== this.on.lights) this.set('lights', dusk, true);
    this.dusk = dusk;
    this.lampsWere = null;
  }

  /** Glide to another hour, taking about two seconds however far it is. */
  goToHour(hour) {
    this.playing = false;
    this._playButton();
    this.hourGoal = hour;
    this.hourRate = Math.abs(hour - this.hour) / 2.2;
    if (calm.matches && this.running) this.setHour(hour);
  }

  _playButton() {
    $('play').setAttribute('aria-pressed', this.playing);
    $('play').title = this.playing ? 'Stop the clock' : 'Play the day';
  }

  _clock(dt) {
    if (this.playing) {
      let h = this.hour + dt * DAY_RATE;
      if (h > HOURS.to) h = HOURS.from;
      this.hourGoal = h;
      this.setHour(h);
    } else if (this.hour !== this.hourGoal) {
      const d = this.hourGoal - this.hour, step = dt * this.hourRate;
      this.setHour(Math.abs(d) <= step ? this.hourGoal : this.hour + Math.sign(d) * step);
    }
    const { stale } = this, moving = this.playing || this.hour !== this.hourGoal;
    if (!stale) return;
    // While time runs, phones redraw the hilltop's shadows less often. Reflections lag a little everywhere.
    if (stale.shadows && (!moving || !phone || this.tick % 4 === 0)) stale.shadows = !(this.outdoors.follow() || !moving);
    if (stale.mirror && (!moving || this.last - (this.mirrored ?? 0) > (phone ? 500 : 180))) {
      this.scene.environment = this.daylight.reflect();
      this.mirrored = this.last;
      stale.mirror = false;
    }
    if (!stale.shadows && !stale.mirror) this.stale = null;
  }

  // ---------------------------------------------------------------- model

  async load(entry) {
    const mb = (n) => (n / 1e6).toFixed(1), share = (this.share ??= { model: 0, scene: 0 });
    this.progress(`Loading version ${entry.version} from Fusion`, 0);
    const buffer = await fetchModel(entry, (got, total) => {
      share.model = got / total;
      this.progress(`Loading version ${entry.version} from Fusion, ${mb(got)} of ${mb(total)} MB`, 0.65 * share.model + 0.3 * share.scene);
    });
    this.waiting = true;
    this.progress('Setting the scene, waiting for the photos', 0.65 + 0.3 * share.scene);
    await this.world;
    this.waiting = false;
    this.progress('Putting the Jeep together', 0.98);
    await this.use(buffer);
    this.entry = entry;
    this._describe();
  }

  /** Swap in a model. Everything that moves is worked out again from the new file. */
  async use(buffer) {
    await this.world;
    this.buffer = buffer;
    const jeep = await Jeep.load(buffer, this.outdoors, { lite: phone });
    const old = this.jeep, was = this.sim;
    this.select(null);
    this.unhook();
    this.jeep = jeep;
    this.sim = new VehicleSim(jeep.spec, VEHICLE, this.terrain);
    this.sim.setPressure(this.psi);
    this.sim.setSuspension({ ...this.setup, lift: this.lift });
    this.sim.setTop(!old?.topGone);
    this.stand = new Stand(jeep.spec, VEHICLE, this.terrain);
    this.scene.add(jeep.object);
    this.winchView?.dispose();
    this.winchView = new WinchView(this.outdoors);
    this.scene.add(this.winchView.object);
    this.winch = jeep.spec.fairlead ? new Winch(jeep.spec.fairlead, this.terrain, this.woods) : null;
    if (this.winch) this.winch.onEnd = (why, anchor) => this._lineGone(why, anchor);
    const { x, z, heading } = this.terrain.places.start;
    this._settle(...(was ? [was.pos[0], was.pos[2], Math.atan2(-was.R[6], was.R[0])] : [x, z, heading]));
    this.gauges.portraits(this.renderer, jeep, new VehicleSim(jeep.spec, VEHICLE, this.terrain));
    if (old) {
      Object.assign(jeep.open, old.open);
      for (const t of TOGGLES) this.set(t, this.on[t], true);
      jeep.explode = old.explode;
      old.dispose();
      if (this.mode === 'inspect') {
        this.stand.raise(this.sim);
        this.stand.update(0, true);
      }
    }
    this.shade?.dispose();
    this.shade = new JeepShade(this.outdoors, jeep);
    for (const [button, ids] of [['hood', ['hood']], ['doors', ['doorL', 'doorR']], ['gate', ['carrier', 'tailgate', 'liftgate']], ['top', ['hardtop']]]) {
      this.button(button).hidden = !ids.some((id) => jeep.has(id));
    }
  }

  /** Set the Jeep down and let it come to rest on its springs. */
  _settle(x, z, heading) {
    this.sim.place(x, z, heading, 0.02);
    for (let i = 0; i < 1200; i++) this.sim.step(1 / 480);
  }

  async openFile(file) {
    if (!file) return;
    try {
      this.say(`Reading ${file.name}`);
      await this.use(await unpack(await file.arrayBuffer()));
      this.entry = null;
      this._describe(file.name);
      await this._begin();
      this.say(`Showing version ${this.jeep.info.version} from your file.`);
    } catch (error) {
      console.error(error);
      this.say(error.message, 8);
      if (!this.running) $('loadText').textContent = error.message;
    }
  }

  async pickVersion(entry) {
    try {
      this.say(`Loading version ${entry.version}`, 0);
      await this.load(entry);
      this.say(`Showing version ${entry.version}.`);
    } catch (error) {
      console.error(error);
      this.say(error.message, 8);
      this._describe();
    }
  }

  _describe(file) {
    const { info, rig } = this.jeep;
    const when = new Date(info.exported);
    const day = when.toLocaleDateString('en-CA', { day: 'numeric', month: 'short', year: 'numeric' });
    const time = when.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' }).replaceAll('.', '');
    $('version').textContent = `Fusion version ${info.version}`;
    $('about').textContent = `${info.document}, version ${info.version}${info.unsavedChanges ? ' with unsaved changes' : ''}. Exported ${day} at ${time}${file ? `, opened from ${file}` : ''}.`;
    $('counts').replaceChildren(...[['Bodies', info.bodies], ['Triangles', info.triangles], ['Joints', info.joints.length]].map(([k, v]) => {
      const d = document.createElement('div');
      d.append(el('dt', k), el('dd', v.toLocaleString('en-CA')));
      return d;
    }));
    $('found').textContent = sentence(rig.found);
    $('missingRow').hidden = !rig.missing.length;
    $('missing').textContent = sentence(rig.missing);
    $('versions').replaceChildren(...this.models.map((m) => {
      const label = document.createElement('label'), input = document.createElement('input');
      input.type = 'radio';
      input.name = 'version';
      input.checked = m === this.entry;
      input.addEventListener('change', () => this.pickVersion(m));
      const date = new Date(m.exported).toLocaleDateString('en-CA', { day: 'numeric', month: 'short' });
      label.append(input, el('b', `Version ${m.version}`), el('span', m.note ? `${date}, ${m.note}` : date));
      return label;
    }));
  }

  // ---------------------------------------------------------------- page

  button(name) {
    return document.querySelector(`[data-toggle="${name}"]`);
  }

  _page() {
    this._audioControls();
    this.gauges = new Gauges($('gauges'));
    for (const t of TOGGLES) this.button(t).addEventListener('click', () => this.set(t, !this.on[t]));
    $('hour').min = HOURS.from;
    $('hour').max = HOURS.to;
    $('hour').addEventListener('input', (e) => {
      this.goToHour(Number(e.target.value));
      this.hourRate = 12; // close behind the thumb
      this.touch();
    });
    // Give the arrow keys back to driving once the thumb is let go.
    $('hour').addEventListener('pointerup', () => setTimeout(() => $('hour').blur()));
    $('play').addEventListener('click', () => {
      this.playing = !this.playing;
      this.hourGoal = this.hour;
      this._playButton();
      this.touch();
    });
    $('turn').addEventListener('input', (e) => {
      this.turn = snap(-e.target.value / 100);
      this.touch();
    });
    $('turn').addEventListener('pointerup', () => setTimeout(() => $('turn').blur()));
    this._menus();
    $('camera').addEventListener('click', () => this.nextView());
    $('closeForces').addEventListener('click', () => this.set('forces', false));
    $('winch').addEventListener('click', () => this.rigUp());
    $('pullIn').addEventListener('click', () => this.reel(1));
    $('letOut').addEventListener('click', () => this.reel(-1));
    $('unhook').addEventListener('click', () => this.unhook());
    $('other').addEventListener('click', () => this.choose());
    $('takeBest').addEventListener('click', () => this.rigUp(this.choice.best));
    $('dontHook').addEventListener('click', () => this.chosen());
    this.points = new WinchPoints($('points'));
    $('photo').addEventListener('click', () => this.setMode('photo'));
    $('back').addEventListener('click', () => this.setMode('drive'));
    $('lift').addEventListener('click', () => this.setMode(this.mode === 'inspect' ? 'photo' : 'inspect'));
    this._shutter();
    this.controls = new Controls({
      steer: $('steer'), gas: $('gas'), brake: $('brake'),
      shortcuts: {
        KeyU: () => this._tune(), Escape: () => this._escape(),
        KeyN: () => this.mode === 'drive' && !$('loading') && this.menu('nav'), KeyP: () => $('loading') || this.setMode(this.mode === 'drive' ? 'photo' : 'drive'),
        KeyI: () => this.ignite(!this.motor.on), KeyM: () => $('mute').click(),
        KeyC: () => this.mode === 'drive' && this.nextView(), KeyR: () => this.reset(), KeyL: () => this.set('lights', !this.on.lights),
        KeyX: () => this.set('xray', !this.on.xray), KeyT: () => this.lap(!this.auto), KeyF: () => this.drop(), KeyG: () => this.set('forces', !this.on.forces),
        KeyV: () => this.rigUp(this.choice?.best), KeyE: () => this.reel(1), KeyQ: () => this.reel(-1),
      },
    });
    gestures($('view'), {
      drag: (dx, dy) => {
        this.touch();
        this._aside();
        this.rig.drag(dx, dy, innerHeight);
      },
      pan: (dx, dy) => this.mode !== 'drive' && this.rig.pan(dx, dy, innerHeight),
      zoom: (f) => {
        this.touch();
        this.rig.zoom(f);
      },
      tap: (x, y) => this.woke || this._aside() || this.tap(x, y),
    });
    // Anything at all brings back controls that have faded out. A tap that does so doesn't open a door as well.
    for (const type of ['pointerdown', 'pointermove', 'wheel', 'keydown', 'focusin']) {
      addEventListener(type, (e) => {
        if (type === 'pointerdown') this.woke = this.bare;
        if (type !== 'pointermove' || e.movementX || e.movementY) this._curtain(0, true);
      }, { capture: true, passive: true });
    }
    // Inspect tools.
    $('explode').addEventListener('input', (e) => (this.explodeGoal = e.target.value / 100));
    $('flex').addEventListener('input', (e) => (this.stand.flex = snap(e.target.value / 100)));
    $('zoomTo').addEventListener('click', () => this.zoomToPart());
    $('hide').addEventListener('click', () => this.hidePart());
    $('showAll').addEventListener('click', () => {
      this.jeep.showAll();
      this._hiddenCount();
    });
    // Model panel.
    const panel = $('panel');
    $('model').addEventListener('click', () => {
      this.menu(null);
      panel.showModal();
    });
    $('close').addEventListener('click', () => panel.close());
    panel.addEventListener('click', (e) => e.target === panel && panel.close());
    $('file').addEventListener('change', (e) => {
      panel.close();
      this.openFile(e.target.files[0]);
      e.target.value = '';
    });
    $('openLocal').addEventListener('click', () => $('file').click());
    let depth = 0;
    const files = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
    addEventListener('dragenter', (e) => files(e) && ++depth && root.classList.add('dropping'));
    addEventListener('dragleave', (e) => files(e) && --depth <= 0 && root.classList.remove('dropping'));
    addEventListener('dragover', (e) => files(e) && e.preventDefault());
    addEventListener('drop', (e) => {
      if (!files(e)) return;
      e.preventDefault();
      depth = 0;
      root.classList.remove('dropping');
      panel.close();
      this.openFile(e.dataTransfer.files[0]);
    });
    // After a mouse click or tap, hand the keyboard back to the driving keys.
    addEventListener('click', (e) => e.detail && !panel.open && e.target.closest('button, label') && !e.target.closest('.slide') && setTimeout(() => document.activeElement?.blur()));
    new ResizeObserver(() => this._resize()).observe($('app'));
    this._theme();
    darkScheme.addEventListener('change', () => this._theme());
    new MutationObserver(() => this._theme()).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    calm.addEventListener('change', () => (this.rig.still = calm.matches));
  }

  /** The Navigate and Settings menus, and what is in them. */
  _menus() {
    this.map = new TrailMap($('chart'));
    for (const [id, button] of Object.entries(MENUS)) {
      $(button).addEventListener('click', () => this.menu(id));
      // Sliders keep their own keys, so Escape has to be caught here.
      $(id).addEventListener('keydown', (e) => {
        if (e.code !== 'Escape') return;
        e.stopPropagation();
        this.menu(null);
        $(button).focus();
      });
    }
    $('trails').replaceChildren(...Object.entries(TRAILS).map(([key, { name }]) => {
      const button = el('button', name);
      button.type = 'button';
      button.dataset.trail = key;
      button.addEventListener('click', () => this._ask(key));
      return button;
    }));
    $('go').addEventListener('click', () => this.setTrail(this.asked).catch((error) => this._failed(error)));
    $('stay').addEventListener('click', () => this._ask(null));
    $('auto').addEventListener('click', () => {
      this.lap(!this.auto);
      this._aside();
    });
    $('stopAuto').addEventListener('click', () => this.lap(false));
    const visit = (key) => {
      key === 'start' ? this.reset() : this.goTo(key);
      this._aside();
    };
    const point = (key) => key !== this.map.picked && this._point(key);
    const list = $('waypoints'), chart = $('chart'), under = (e) => e.target.closest?.('[data-place]')?.dataset.place ?? null;
    list.addEventListener('click', (e) => under(e) && visit(under(e)));
    for (const type of ['pointerover', 'focusin']) list.addEventListener(type, (e) => point(under(e)));
    for (const type of ['pointerleave', 'focusout']) list.addEventListener(type, () => point(null));
    chart.addEventListener('pointermove', (e) => {
      point(this.map.find(e.offsetX, e.offsetY));
      chart.style.cursor = this.map.picked ? 'pointer' : '';
    });
    chart.addEventListener('pointerleave', () => point(null));
    chart.addEventListener('click', (e) => {
      const key = this.map.find(e.offsetX, e.offsetY);
      if (key) visit(key);
    });
    $('drop').addEventListener('click', () => {
      this.drop();
      this._aside();
    });
    this._tires();
    this._pictures();
    this._suspension();
  }

  /** Another trail was picked: ask before going there. Null, or the trail the Jeep is on, takes the question back. */
  _ask(key) {
    this.asked = key === this.trail ? null : key;
    $('switch').hidden = !this.asked;
    for (const b of $('trails').children) b.classList.toggle('asked', b.dataset.trail === this.asked);
    if (!this.asked) return;
    $('switchTo').textContent = `The Jeep leaves this spot and starts at the beginning of ${TRAILS[key].name}.`;
    $('go').textContent = `Go to ${TRAILS[key].name}`;
  }

  /** Pointing at a waypoint in the list lights it up on the map, and the other way round. */
  _point(key) {
    this.map.picked = key;
    for (const b of $('waypoints').children) b.classList.toggle('picked', b.dataset.place === key);
    this.map.draw(this.sim);
  }

  /** Open one of the two menus, or close it if it is open. Null closes both. */
  menu(name) {
    for (const [id, button] of Object.entries(MENUS)) {
      const open = id === name && $(id).hidden;
      $(id).hidden = !open;
      $(button).setAttribute('aria-expanded', open);
    }
    this._ask(null);
    if (!$('nav').hidden) this._point(null);
  }

  /** Where a menu covers the picture, close it to show what was just started. True if that closed one. */
  _aside() {
    const open = Object.keys(MENUS).some((id) => !$(id).hidden);
    if (!open || !Number(getComputedStyle($('app')).getPropertyValue('--covers'))) return false;
    this.menu(null);
    return true;
  }

  /** Escape closes whatever was opened last. */
  _escape() {
    if (!$('tuner').hidden) this.tuner.toggle(false);
    else if (Object.keys(MENUS).some((id) => !$(id).hidden)) this.menu(null);
    else if (this.choice) this.chosen();
    else this.setMode(this.mode === 'inspect' ? 'photo' : 'drive');
  }

  _tune() {
    this.menu(null);
    this.tuner.toggle();
  }

  /** Save picture. Inside claude.ai the page has to ask the app to save a file, and hides the button where it can't. */
  _shutter() {
    let save = async (filename, data) => {
      const link = Object.assign(document.createElement('a'), { download: filename, href: URL.createObjectURL(data) });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    };
    if (window.claude?.use) {
      $('shoot').hidden = true;
      window.claude.use('downloads').then((downloads) => {
        if (!downloads) return;
        save = (filename, data) => downloads.save({ filename, data });
        $('shoot').hidden = false;
      }, () => {});
    }
    $('shoot').addEventListener('click', async () => {
      try {
        const hour = clock(this.hour).replace(/\W+/g, '-');
        await save(`jeep-tj-${this.trail}-${hour}.jpg`, await this.picture());
      } catch (error) {
        if (error.code === 'declined') return;
        console.error(error);
        this.say('The picture could not be saved here. A screenshot still works.', 6);
      }
    });
  }

  /** What the camera sees, without the controls and sharper than the screen shows it, as a JPEG. */
  async picture() {
    const { renderer, rig, scale } = this, canvas = renderer.domElement;
    const longest = Math.max(rig.width, rig.height), sharp = Math.min(Math.max(devicePixelRatio, 2), phone ? 2.5 : 3, 4096 / longest);
    if (!calm.matches) $('view').animate([{ filter: 'brightness(2.4)' }, { filter: 'none' }], { duration: 260, easing: 'ease-out' });
    renderer.setPixelRatio(Math.max(sharp, scale));
    this.jeep.setPixelSize(rig.pixelSize(sharp));
    this.scenery.update(0, canvas.height, rig.camera.fov);
    this.outdoors.ease(false, this.scenery.pictures);
    renderer.render(this.scene, rig.camera);
    this.outdoors.ease(this.pace.eased, this.scenery.pictures);
    const taken = new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.93)); // reads the picture right away
    renderer.setPixelRatio(scale); // and the next frame draws it as before
    const blob = await taken;
    if (!blob) throw new Error('The picture came out empty.');
    return blob;
  }

  /** The tire pressure slider. */
  _tires() {
    const input = $('psi'), show = () => {
      $('psiNow').textContent = `${this.psiGoal} psi`;
      input.setAttribute('aria-valuetext', `${this.psiGoal} psi`);
    };
    input.value = this.psiGoal;
    show();
    input.addEventListener('input', () => {
      this.psiGoal = Number(input.value);
      show();
      this.touch();
    });
    input.addEventListener('pointerup', () => setTimeout(() => input.blur()));
  }

  /** The three sliders for ride height, springs and shocks. */
  _suspension() {
    const words = {
      lift: (cm) => (cm ? `${cm > 0 ? '+' : '−'}${Math.abs(cm)} cm` : 'Standard'),
      spring: (rate) => `${rate} lb/in`,
      shock: (click) => `${click} of ${RANGE.shock[1]}`,
    };
    const scale = { lift: 100, spring: 1, shock: 1 }, names = Object.keys(words), stock = $('stock');
    const show = () => {
      for (const name of names) {
        const value = Math.round(this.setup[name] * scale[name] * 10) / 10, text = words[name](value);
        $(name).value = value;
        $(name).setAttribute('aria-valuetext', text);
        $(`${name}Now`).textContent = text;
      }
      stock.disabled = names.every((name) => this.setup[name] === STANDARD[name]);
    };
    const change = (some) => {
      this.setup = { ...this.setup, ...some };
      show();
      this.sim.setSuspension({ ...this.setup, lift: this.lift });
      this.touch();
    };
    for (const name of names) {
      const input = $(name);
      [input.min, input.max] = RANGE[name].map((v) => v * scale[name]);
      input.addEventListener('input', () => change({ [name]: Number(input.value) / scale[name] }));
      input.addEventListener('pointerup', () => setTimeout(() => input.blur()));
    }
    stock.addEventListener('click', () => change(STANDARD));
    show();
  }

  /** Raise or lower the Jeep until it is as high as the slider says, and take the hardtop's weight off with the hardtop. */
  _ride(dt) {
    this.sim.setTop(!this.jeep.topGone);
    const d = this.setup.lift - this.lift, step = dt * 0.05;
    if (!d) return;
    this.lift = Math.abs(d) <= step ? this.setup.lift : this.lift + Math.sign(d) * step;
    this.sim.setSuspension({ lift: this.lift });
  }

  /** Let air in or out until the tires are where the slider is. */
  _air(dt) {
    if (this.psi === this.psiGoal) return;
    const d = this.psiGoal - this.psi, step = dt * 14;
    this.psi = Math.abs(d) <= step ? this.psiGoal : this.psi + Math.sign(d) * step;
    this.sim.setPressure(this.psi);
  }

  _audioControls() {
    const sound = this.sound, volume = $('volume'), mute = $('mute');
    this.tuner = new Tuner(sound, (text) => this.say(text, 6));
    $('tune').addEventListener('click', () => this._tune());
    sound.clips.load().catch((e) => console.warn('Sound clips:', e.message)); // the built-in sounds still play
    const unlock = () => {
      if (!this.running || sound.ctx?.state === 'running') return;
      const initial = !sound.ctx;
      sound.unlock(this.jeep);
      if (initial && sound.ctx) {
        const driving = this.mode === 'drive' && !this.settling;
        sound.update(0, this.jeep, this.rig, driving ? this.sim : this.stand.jeep, driving, this.on.lights, this.motor);
      }
    };
    for (const type of ['pointerdown', 'keydown', 'click']) addEventListener(type, unlock, true);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) sound.ctx?.suspend();
      else if (sound.ctx) unlock();
    });
    addEventListener('pagehide', (e) => {
      if (!e.persisted) sound.ctx?.close();
    });
    sound.onError = () => {
      this.tuner.toggle(false);
      $('tune').disabled = volume.disabled = mute.disabled = true;
      this.say('Audio is unavailable in this browser. You can still drive.');
    };
    $('ignition').addEventListener('click', () => this.ignite(!this.motor.on));
    const sync = () => {
      sound.setVolume();
      mute.setAttribute('aria-pressed', sound.muted);
      mute.title = sound.muted ? 'Unmute (M)' : 'Mute (M)';
      volume.value = Math.round(sound.volume * 100);
    };
    const change = () => {
      sync();
      sound.keep();
    };
    mute.addEventListener('click', () => {
      sound.muted = !sound.muted;
      if (!sound.volume && !sound.muted) sound.volume = 0.5;
      change();
    });
    volume.addEventListener('input', () => {
      sound.volume = Number(volume.value) / 100;
      sound.muted = !sound.volume;
      change();
    });
    volume.addEventListener('pointerup', () => setTimeout(() => volume.blur()));
    sync();
  }

  ignite(on) {
    if (on === this.motor.on || !this.sim) return;
    if (on && this.mode === 'drive' && this.terrain.creek?.room < 0) return this.say('The air intake is still under water. Winch the Jeep out, or press R to start over.', 6);
    if (!on && this.auto) this.lap(false);
    this.touch();
    this.motor.turn(on, this.sound.startLength);
    $('ignition').textContent = on ? 'Stop engine' : 'Start engine';
    $('ignition').classList.toggle('running', on);
  }

  _theme() {
    const wanted = root.dataset.theme || (darkScheme.matches ? 'dark' : 'light');
    root.classList.toggle('dark', wanted === 'dark' || this.on.night);
  }

  progress(text, share) {
    if (!$('loading')) return;
    $('loadText').textContent = text;
    $('bar').style.transform = `scaleX(${share})`;
  }

  /** A short message; `seconds` 0 keeps it up until the next one. */
  say(text, seconds = 3.5) {
    clearTimeout(this.quiet);
    $('toast').textContent = text;
    $('toast').classList.add('up');
    if (seconds) this.quiet = setTimeout(() => $('toast').classList.remove('up'), seconds * 1000);
  }

  _resize() {
    const w = $('app').clientWidth, h = $('app').clientHeight;
    if (!w || !h || !this.rig) return;
    this.renderer.setPixelRatio(this.scale);
    this.renderer.setSize(w, h, false);
    this.rig.resize(w, h);
    this._insets();
  }

  /** While auto drive drives and the crew films, the controls fade out until someone stirs. */
  _curtain(dt, stir = false) {
    const film = this.auto && this.mode === 'drive' && this.rig.view === 'cinematic' && !this.on.forces && $('tuner').hidden && !$('panel').open && Object.keys(MENUS).every((id) => $(id).hidden);
    this.idle = film && !stir ? (this.idle ?? 0) + dt : 0;
    const bare = this.idle > 4;
    if (bare === Boolean(this.bare)) return;
    this.bare = bare;
    $('app').classList.toggle('bare', bare);
    this._insets();
  }

  /**
   * Tell the camera how much of the picture the controls cover, in pixels from each edge. The winch's panel comes and goes
   * while driving, so it doesn't count: the picture would jump.
   */
  _insets() {
    if (this.bare) return void (this.rig.inset = { top: 0, bottom: 0, right: 0 });
    const app = $('app'), layout = getComputedStyle(app).getPropertyValue('--layout').trim(), inspecting = this.mode === 'inspect';
    const box = (id) => $(id).getBoundingClientRect();
    const foot = this.mode === 'drive' ? (this.choice ? 'choosing' : 'dash') : layout === 'tall' && inspecting ? 'inspect' : 'studio';
    this.rig.inset = {
      top: layout === 'wide' ? 0 : box(layout === 'tall' && this.mode === 'drive' && !$('forces').hidden ? 'forces' : 'topbar').bottom,
      bottom: app.clientHeight - box(foot).top,
      right: inspecting && layout !== 'tall' ? app.clientWidth - box('inspect').left : 0,
    };
  }

  // ---------------------------------------------------------------- actions

  /** Something was pressed or dragged, so stop turning slowly on the spot. */
  touch() {
    this.touched = true;
  }

  set(name, on, quietly = false) {
    this.on[name] = on;
    this.button(name).setAttribute('aria-pressed', on);
    const { jeep } = this;
    if (!quietly) this.touch();
    if (!jeep) return;
    const aim = (ids) => ids.forEach((id) => id in jeep.target && (jeep.target[id] = on ? 1 : 0));
    if (name === 'hood') aim(['hood']);
    if (name === 'doors') aim(['doorL', 'doorR']);
    if (name === 'gate') aim(['carrier', 'tailgate', 'liftgate']);
    if (name === 'top') aim(['hardtop']);
    if (name === 'xray') {
      jeep.setXray(on);
      if (this.picked) this.select(null);
    }
    if (name === 'forces') {
      this.forces.toggle(on);
      this._insets();
      if (!quietly) this._aside();
    }
    if (name === 'low') this.sim.lowRange = on;
    if (name === 'lockers') this.sim.lockers = on;
    if (name === 'night') {
      if (on) this.day = isNight(this.hour) ? TRAILS[this.trail].hour : this.hour;
      this.goToHour(on ? HOURS.night : this.day);
      this._theme();
    }
    this.lampsWere = null;
  }

  lap(on) {
    if (on && this.mode !== 'drive') this.setMode('drive');
    if (on) this.ignite(true);
    if (on) this.unhook();
    this.auto = on;
    $('auto').classList.toggle('on', on);
    $('auto').textContent = on ? 'Stop auto drive' : 'Start auto drive';
    $('stopAuto').hidden = !on;
    this._insets(); // the button can make the row along the top higher
    this.touch();
    this.sim.lockers = on || this.on.lockers;
    this.button('lockers').setAttribute('aria-pressed', this.sim.lockers);
    if (on) {
      this.driver.stuck = this.driver.backing = this.driver.push = 0;
      if (this.rig.view === 'chase') this.rig.quiet = 9;
      this.hint();
    } else this.sim.lowRange = this.on.low;
  }

  hint() {
    $('hint').classList.add('gone');
  }

  drop() {
    if (this.mode !== 'drive') return;
    this.lap(false);
    this.unhook();
    const { sim } = this;
    sim.place(sim.pos[0], sim.pos[2], Math.atan2(-sim.R[6], sim.R[0]), 1);
  }

  /** Back to the start, with the drums, cones and trees stood up again and the tracks smoothed over. */
  reset() {
    this.lap(false);
    this.setMode('drive');
    this.stand.t = 1;
    this.settling = false;
    this.props.reset();
    this.woods.reset();
    this.scenery.moveLoose(true);
    this.scenery.covers?.reset();
    this.terrain.creek?.reset();
    this.cling.clean();
    this.goTo('start');
  }

  goTo(name) {
    const p = this.terrain.places[name];
    if (!p) return;
    this.lap(false);
    this.unhook();
    this.sim.place(p.x, p.z, p.heading, 0.05);
    this.rig.look.yaw = name === 'start' && this.rig.view === 'chase' ? HERO : 0;
    this.rig.look.pitch = 0;
    this.rig.started = false;
    this.announced = name; // no need to say so
    this.jumped = true;
  }

  view(name, look) {
    this.rig.set(name, look);
    $('camera').querySelector('b').textContent = VIEWS[name].label;
  }

  nextView() {
    this.chosen();
    const order = ['chase', 'front', 'axle', 'driver', 'cinematic'], view = order[(order.indexOf(this.rig.view) + 1) % order.length];
    this.touch();
    this.view(view);
    if (view !== 'cinematic' || this.toldFilm) return;
    this.toldFilm = true;
    this.say('The camera picks its own shots now. Drag to move it yourself for a moment.', 5);
  }

  /**
   * 'drive', 'photo' or 'inspect'. In photo mode everything holds still, even in mid-air, and carries on from there
   * afterwards. Inspect is part of photo mode: it lifts the Jeep, and puts it back just as it stood.
   */
  setMode(mode) {
    const was = this.mode;
    if (mode === was) return;
    this.chosen();
    this.mode = mode;
    $('app').dataset.mode = mode;
    $('lift').setAttribute('aria-pressed', mode === 'inspect');
    this.menu(null);
    this.touch();
    this.hint();
    if (was === 'drive') {
      // Keep the shot, but let the camera go anywhere from here.
      const { rig } = this, { yaw, pitch, zoom } = rig.look, from = VIEWS[rig.view], to = VIEWS.orbit, half = (fov) => Math.tan((fov * Math.PI) / 360);
      this.cut = { view: rig.view, look: { yaw, pitch, zoom } };
      this.turn = Math.min(1, Math.max(-1, this.sim.steer / VEHICLE.maxSteer));
      this._turned();
      if (rig.view === 'driver') rig.set('orbit');
      else if (rig.view === 'cinematic') rig.keep();
      else rig.set('orbit', { yaw: from.yaw + yaw - to.yaw, pitch: from.pitch + pitch - to.pitch, zoom: Math.min(2.6, (zoom * from.distance * half(from.fov)) / (to.distance * half(to.fov))) });
    }
    if (mode === 'inspect') {
      this.unhook();
      this.stand.flex = 0;
      this.stand.turn = this.turn;
      for (const id of ['explode', 'flex']) $(id).value = 0;
      this.stand.raise(this.sim);
      this.settling = false;
    } else if (was === 'inspect') {
      this.select(null);
      if (mode === 'drive') this.sim.letGo();
      else this.sim.turnWheels(this.turn * VEHICLE.maxSteer);
      this.stand.lower(this.sim);
      this.settling = true;
    }
    this.explodeGoal = 0;
    if (mode === 'drive') this.view(this.cut.view, this.cut.look);
    this._insets();
    requestAnimationFrame(() => this._insets());
  }

  tap(x, y) {
    this.touch();
    const ray = this.rig.ray(x, y), hit = this.choice ? null : this.jeep.pick(ray);
    if (this.mode === 'inspect') return this.select(hit?.body ?? null);
    if (!hit && (this.choice || this.winch?.anchor)) {
      const other = this.winch.pick(this.sim, ray.ray);
      if (other) this.rigUp(other);
      return;
    }
    const owner = hit?.body.piece.owner, { target } = this.jeep;
    if (owner === 'hood') this.set('hood', !this.on.hood);
    else if (owner === 'doorL' || owner === 'doorR') {
      target[owner] = target[owner] ? 0 : 1;
      this.on.doors = Boolean(target.doorL || target.doorR);
      this.button('doors').setAttribute('aria-pressed', this.on.doors);
    } else if (['carrier', 'tailgate', 'liftgate'].includes(owner)) this.set('gate', !this.on.gate);
  }

  // ---------------------------------------------------------------- winch

  /** Hook the winch to `anchor`, or show what there is to choose from. Pressing it again lets go. */
  rigUp(anchor) {
    const { winch, sim } = this;
    if (!winch || this.mode !== 'drive' || this.settling) return;
    if (!anchor) return this.choice ? this.chosen() : winch.anchor ? this.unhook() : this.choose();
    this.chosen();
    if (this.auto) this.lap(false);
    winch.hook(sim, anchor);
    this.touch();
    this.hint();
    this.sound.line('hook');
    this._winchPanel();
    this.say(`Hooked to ${named(anchor)}.`, 3);
  }

  /** Step back and show every winch point the line can reach. The Jeep stands still meanwhile. */
  choose() {
    const { winch, sim, rig } = this;
    if (!winch || this.choice || this.mode !== 'drive' || this.settling) return;
    const points = winch.points(sim);
    if (!points.length) return this.say(`Nothing here for the winch. It takes a tree or a big rock ahead or beside the Jeep, within ${Math.floor(winch.most)} m.`, 5);
    if (this.auto) this.lap(false);
    this.touch();
    this.hint();
    this.menu(null);
    winch.start(0);
    this.choice = { best: winch.best(sim, points) ?? points[0], view: rig.view, look: { ...rig.look } };
    this.points.show(points, this.choice.best, (point) => this.rigUp(point));
    $('howMany').textContent = points.length === 1 ? '1 in reach' : `${points.length} in reach`;
    $('weakOnes').hidden = points.every((p) => p.solid);
    this._winchPanel();
    this._insets();
    rig.survey([...points.map((p) => new THREE.Vector3(p.x, p.y, p.z)), ...[-0.6, 3.6].map((x) => new THREE.Vector3(...sim.toWorld([x, 1, 0])))]);
  }

  /** Back to the view from before. */
  chosen() {
    const { choice } = this;
    if (!choice) return;
    this.choice = null;
    this.points.hide();
    this._winchPanel();
    this._insets();
    this.rig.set(choice.view, choice.look);
  }

  unhook() {
    this.chosen();
    if (!this.winch?.anchor) return;
    this.winch.unhook();
    this.sound.line('hook');
    this._winchPanel();
  }

  /** Pull in (1) or let out (-1). The same again stops it. */
  reel(way) {
    const { winch } = this;
    if (!winch?.anchor || this.mode !== 'drive') return;
    winch.start(winch.run === way ? 0 : way);
    this.touch();
    this._winchPanel();
  }

  /** The line has come loose by itself. */
  _lineGone(why, anchor) {
    this.sound.line(why === 'snap' ? 'snap' : 'hook');
    this.say(why === 'snap' ? 'The winch line snapped. Go easy on it: there is a new one on the drum.' : `The ${named(anchor).slice(2)} gave way. Pick a thicker one.`, 6);
    this._winchPanel();
  }

  /** The button that offers the winch, and its remote control once it is hooked up. */
  _winchPanel() {
    const { winch } = this, on = Boolean(winch?.anchor);
    $('winching').hidden = !on || Boolean(this.choice);
    $('choosing').hidden = !this.choice;
    $('winch').setAttribute('aria-pressed', on || Boolean(this.choice));
    if (!on) return;
    $('winchTo').textContent = named(winch.anchor).replace(/^a /, '').replace(/^./, (c) => c.toUpperCase());
    $('pullIn').setAttribute('aria-pressed', winch.run > 0);
    $('letOut').setAttribute('aria-pressed', winch.run < 0);
    $('winchFar').textContent = `${winch.length.toFixed(1)} m`;
    const kilos = Math.round(winch.smooth / 98.1) * 10, share = kilos / (M8000.pull / 9.81);
    $('winchPull').textContent = kilos ? `${kilos.toLocaleString('en-CA')} kg` : 'Slack';
    $('winchLoad').style.setProperty('--used', `${Math.min(100, 100 * share)}%`);
    $('winchLoad').dataset.tone = share > 0.95 ? 'gone' : share > 0.7 ? 'busy' : 'good';
  }

  /** Offer the winch when the Jeep is slow and something ahead would hold it, and say why it has stopped. */
  _winching() {
    const { winch, sim } = this;
    if (!winch) return;
    if (winch.anchor) {
      const { why } = winch;
      if (why && why !== this.winchWhy) this.say({ close: 'All the way in. Unhook to drive on.', round: 'What the line bends round is right in front of the bumper. Let some out, or hook up somewhere else.', side: 'The line points backward now. Unhook it and hook up again.', end: 'That is all the line there is.' }[why], 5);
      this.winchWhy = why;
      if (winch.stalled && !this.strained) this.say('The winch can\'t pull any harder. Help it with some gas, or hook up to something else.', 6);
      this.strained = winch.stalled;
      if (this.tick % 6 === 0) this._winchPanel();
      return;
    }
    if (this.tick % 20) return;
    const near = Boolean(this.choice) || (!this.auto && Math.abs(sim.speed) < ($('winch').hidden ? 1.2 : 3) && Boolean(winch.best(sim)));
    if (near === $('winch').hidden) {
      $('winch').hidden = !near;
      this._insets();
    }
  }

  // ---------------------------------------------------------------- inspect

  select(body) {
    this.picked = body;
    this.jeep?.highlight(body);
    $('part').hidden = !body;
    $('ask').hidden = Boolean(body);
    if (body) {
      const s = body.box.getSize(new THREE.Vector3()), mm = (v) => Math.round(v * 1000).toLocaleString('en-CA');
      $('partName').textContent = body.name;
      $('partPath').textContent = body.piece.path.split('+').map((p) => p.replace(/:\d+$/, '')).join(' / ');
      $('partSize').textContent = `${mm(s.x)} × ${mm(s.z)} × ${mm(s.y)} mm`;
    }
    this._hiddenCount();
    this._insets();
  }

  _hiddenCount() {
    const n = this.jeep?.hidden.size ?? 0;
    $('showAll').hidden = !n;
    $('showAll').textContent = n === 1 ? 'Show 1 hidden part' : `Show ${n} hidden parts`;
  }

  zoomToPart() {
    const { box, piece } = this.picked;
    const at = box.getCenter(new THREE.Vector3()).applyMatrix4(piece.node.matrix);
    this.rig.closeUp(at, box.getSize(new THREE.Vector3()).length());
  }

  hidePart() {
    this.jeep.setHidden(this.picked, true);
    this.select(null);
  }

  // ---------------------------------------------------------------- frame

  frame(now) {
    const began = performance.now(), real = Math.min(0.5, (now - this.last) / 1000);
    this.last = now;
    this.tick++;
    const dt = Math.min(real, 1 / 15);
    const { sim, jeep, rig, scenery, outdoors } = this;
    this._clock(dt);
    const lifted = this.mode === 'inspect' || this.settling;
    this._steer(dt, lifted);
    const driving = this.mode === 'drive' && !lifted && !sim.held;
    if (driving) this._drive(dt);
    else if (lifted && this.stand.update(dt, calm.matches) && this.settling) this.settling = false;
    const goal = this.explodeGoal ?? 0;
    jeep.explode += (goal - jeep.explode) * (calm.matches ? 1 : 1 - Math.exp(-dt * 8));
    if (Math.abs(goal - jeep.explode) < 0.001) jeep.explode = goal;
    rig.spread = jeep.explode;

    const pose = lifted ? this.stand.jeep : sim;
    const rev = this.mode !== 'drive' && this.controls.down.has('gas');
    if (rev && !this.rev) this.ignite(true);
    this.rev = rev;
    this.motor.update(dt, driving ? sim : null, rev);
    pose.tach = this.motor.rpm;
    jeep.animate(dt, driving ? sim.acceleration : undefined);
    jeep.pose(pose);
    jeep.follow(pose);
    const matrix = jeep.object.matrix;
    if (!this.touched && !calm.matches) rig.look.yaw += dt * 0.045;
    const eye = jeep.eye.clone();
    eye.x += 0.1;
    eye.y += 0.05;
    rig.ride = { speed: driving ? sim.speed : 0, steer: sim.steer, auto: this.auto };
    rig.update(dt, matrix, eye, driving && Math.abs(sim.speed) > 0.7);
    this.sound.update(dt, jeep, rig, pose, driving, this.on.lights, this.motor, driving ? this.woods.rustle : 0, driving ? this.winch : null, this.terrain.creek);
    this.tuner.update(now, this.motor);
    jeep.setPixelSize(rig.pixelSize(this.scale));
    const focus = new THREE.Vector3(1.25, 0.8, 0).applyMatrix4(matrix);
    outdoors.update(matrix, focus);
    this._surround(this.jumped);
    scenery.see?.(rig.camera.position, focus);
    // Trees in front of the Jeep turn clear, but not while looking for one from above.
    if (this.choice || (rig.sweep && rig.blend)) for (const s of [scenery, scenery.trees]) if (s?.uClear) s.uClear.value = 0;
    this.jumped = false;
    // The next shot is known a moment before the cut to it: get the ground there ready.
    const { crew } = rig;
    if (rig.view === 'cinematic') crew.ready = !crew.upcoming || !scenery.prepare || scenery.prepare(crew.upcoming);
    // Eyes get used to the dim cab.
    this.adapt = (this.adapt ?? 1) + ((rig.view === 'driver' ? 1.55 : 1) - (this.adapt ?? 1)) * (1 - Math.exp(-dt * 3));
    this.renderer.toneMappingExposure = this.daylight.exposure * this.adapt;
    // Clean while it is being inspected, a little dustier with every metre driven.
    this.dirt = Math.min(1, (this.dirt ?? 0.4) + (driving ? Math.abs(sim.speed) * dt * 0.0025 : 0));
    const dust = outdoors.uniforms.uDust;
    dust.value += ((lifted ? 0 : this.dirt) - dust.value) * (1 - Math.exp(-dt * 4));
    const { tires, body } = this.cling, clean = lifted ? 0 : 1;
    outdoors.uniforms.uStuck.value.lerp(stuck.set(tires.mud, body.mud, tires.snow, body.snow).multiplyScalar(clean), 1 - Math.exp(-dt * 6));
    outdoors.uniforms.uSoaked.value.set(clean * this.cling.wet.tires, clean * this.cling.wet.body);
    this.shade.update(!this.shade.ready);
    scenery.update(calm.matches || this.mode === 'photo' ? 0 : dt, this.renderer.domElement.height, rig.camera.fov);
    this._lamps(!lifted);
    this.winchView.update(this.winch, jeep, rig.camera.position, (2 * Math.tan((rig.camera.fov * Math.PI) / 360)) / (rig.height * this.scale));
    jeep.glare(rig.camera, dt);
    if (this.choice) this.points.update(rig.camera, rig.width, rig.height);
    this._curtain(dt);
    this.gauges.update(dt, pose);
    this.forces.update(this.mode === 'photo' ? 0 : dt, lifted ? null : sim);
    if (lifted) this._angles(pose);
    if (this.tick % 6 === 0 && !$('nav').hidden) this.map.draw(sim);
    // Phones and slow computers skip every other redraw of the shadows, but never while the Jeep moves: it would run ahead of its own
    // shadow, and its sunny side would flicker.
    this.renderer.shadowMap.needsUpdate = !(phone || this.pace.eased) || jeep.moved() || this.tick % 2 === 0;
    this.renderer.render(this.scene, rig.camera);
    this._pace(real, began);
  }

  /** Photo mode: turn the front wheels with the slider, or A and D. Back in drive mode they return before time goes on. */
  _steer(dt, lifted) {
    const { sim, stand } = this, { down } = this.controls;
    if (this.mode !== 'drive') {
      const by = (down.has('left') ? 1 : 0) - (down.has('right') ? 1 : 0);
      if (by) this.turn = Math.min(1, Math.max(-1, this.turn + by * dt * TURN_RATE));
      this._turned();
      stand.turn = this.turn;
    }
    if (lifted) return;
    const goal = this.mode === 'drive' ? sim.held?.steer : this.turn * VEHICLE.maxSteer, off = goal - sim.steer;
    if (Math.abs(off) > 1e-6) sim.turnWheels(calm.matches || Math.abs(off) < 0.003 ? goal : sim.steer + off * (1 - Math.exp(-dt * 14)));
    else if (this.mode === 'drive') sim.letGo();
  }

  /** Show on the slider where the front wheels point. */
  _turned() {
    const { turn } = this;
    if (turn === this.shown) return;
    this.shown = turn;
    const degrees = Math.round((Math.abs(turn) * VEHICLE.maxSteer * 180) / Math.PI), text = degrees ? `${degrees}° ${turn > 0 ? 'left' : 'right'}` : 'Straight';
    $('turn').value = -100 * turn;
    $('turn').setAttribute('aria-valuetext', text);
    $('turnNow').textContent = text;
  }

  /** What the Flex slider has done, in degrees. */
  _angles(pose) {
    const deg = (v) => `${Math.abs((v * 180) / Math.PI).toFixed(1)}°`;
    const text = Math.abs(this.stand.now.flex) > 0.02 ? `Front axle ${deg(pose.front.roll)}, rear ${deg(pose.rear.roll)}` : '';
    if (text !== this.angleText) $('angles').textContent = this.angleText = text;
  }

  _drive(dt) {
    const { sim, controls } = this;
    if (controls.active) {
      if (this.auto) this.lap(false);
      this.chosen();
      this.touch();
      this.hint();
    }
    controls.poked = false;
    this._air(dt);
    this._ride(dt);
    if (this.auto) this.driver.drive(sim, dt);
    else controls.apply(sim, dt);
    // Start on a fresh pedal press. Turning the key off while holding the
    // pedal cuts power until it is released and pressed again.
    const gas = sim.controls.throttle > 0.01;
    if (gas && !this.gas) this.ignite(true);
    this.gas = gas;
    sim.powered = this.motor.running;
    if (!sim.powered && Math.abs(sim.speed) < 0.35) sim.controls.hold = true;
    // The winch and the brakes don't work against each other.
    if (this.winch?.working && !controls.down.has('hold')) sim.controls.hold = false;
    this.owed = Math.min(40, (this.owed ?? 0) + dt * 480);
    const { creek } = this.terrain;
    while (this.owed >= 1) {
      this.woods.step(1 / 480, sim);
      this.winch?.step(1 / 480, sim);
      creek?.step(1 / 480, sim);
      sim.step(1 / 480);
      this.owed--;
      if (++this.steps % 4 === 0) this.props.step(1 / 120, jeepShapes(sim, this.jeep.bumpers));
    }
    this._drown(creek);
    this.scenery.covers?.press(sim);
    creek?.print(sim, dt);
    this.scenery.water?.stir(sim, dt);
    this.cling.update(sim, dt);
    this._dust(dt);
    this._winching();
    this._rescue(dt);
    if (!this.driver.closed) this._milestones();
  }

  /** An engine runs in water until it breathes some in. */
  _drown(creek) {
    const room = creek?.room ?? Infinity;
    if (room < 0 && this.motor.on) {
      this.ignite(false);
      this.say('Water reached the air intake and the engine died. Winch the Jeep out, or press R to start over.', 8);
    } else if (room < 0.15 && this.motor.on && !this.warned) this.say(`Careful: the water is ${Math.round(100 * room)} cm below the air intake.`, 5);
    if (room < 0.15 || room > 0.3) this.warned = room < 0.15;
  }

  /** On a trail with two ends: say what is coming up, and stop at the top. */
  _milestones() {
    const { driver, sim } = this, trail = TRAILS[this.trail];
    if (this.auto && driver.finished) {
      this.lap(false);
      sim.controls.hold = true;
      this.say(trail.end, 6);
      return;
    }
    if (this.tick % 20) return;
    if (!this.auto) driver.index = driver.nearest(sim.pos[0], sim.pos[2]);
    const metres = driver.index * driver.step, { places } = this.terrain;
    const here = Object.keys(places).findLast((k) => metres > places[k].metres - 12 && metres < places[k].metres + 30);
    if (!here || here === this.announced) return;
    this.announced = here;
    if (here !== 'start') this.say(`${trail.places[here]}, ${(metres / 1000).toFixed(1)} km up the trail`, 5);
  }

  _dust(dt) {
    if (calm.matches) return;
    for (const w of this.sim.wheels) {
      if (!w.load) continue;
      const r = () => Math.random() - 0.5, [x, y, z] = w.contact;
      if (this._wade(w, dt, r) || this._fling(w, dt, r) || w.wet > 0.4) continue; // no dust from wet ground
      const churn = Math.max(0, w.slipSpeed - 0.5) * 0.5 + Math.max(0, Math.abs(this.sim.speed) - 3) * 0.12;
      if (Math.random() > churn * dt * 22) continue;
      const s = Math.sign(w.spin) * Math.min(3, w.slipSpeed) * 0.4;
      this.scenery.kick(x + r() * 0.2, y + 0.06, z + r() * 0.2, this.sim.R[0] * s + r() * 0.5, 0.35 + Math.random() * 0.5, this.sim.R[6] * s + r() * 0.5, 0.35 + Math.random() * 0.35);
    }
  }

  /** A wheel in the creek throws the water up in front and to the sides. Returns false if this one is dry, or only drips. */
  _wade(w, dt, r) {
    const { sim, scenery } = this;
    if (!scenery.water || w.wet < 0.1) return false;
    const { R } = sim, c = Math.cos(w.steer), s = Math.sin(w.steer), bx = R[0] * c - R[2] * s, bz = R[6] * c - R[8] * s, [x, , z] = w.centre;
    if (!w.deep) {
      if (Math.random() < 6 * w.wet * dt) scenery.splash('water', x + 0.5 * r(), w.centre[1] - 0.6 * w.radius, z + 0.5 * r(), sim.v[0] * 0.5, 0, sim.v[2] * 0.5, 0.012);
      return false;
    }
    const fast = Math.abs(sim.speed), stir = Math.min(1, w.deep / 0.2) * (0.8 * fast ** 1.5 + 1.2 * w.slipSpeed), way = Math.sign(sim.speed || 1), level = w.centre[1] - w.radius + w.deep;
    for (let n = stir * dt * 60; n > Math.random(); n--) {
      const ahead = way * w.radius * (0.9 * Math.random() - 0.1), side = (Math.random() < 0.5 ? -1 : 1) * (0.14 + 0.08 * Math.random()), out = (0.3 + 0.35 * fast) * Math.random() * Math.sign(side), go = 0.75 * fast * way * Math.random();
      scenery.splash('water', x - bx * ahead + bz * side, level + 0.02, z - bz * ahead - bx * side, -bx * go + bz * out, 0.5 + (0.4 + 0.45 * fast) * Math.random() + 0.3 * w.slipSpeed * Math.random(), -bz * go - bx * out, 0.006 + 0.014 * Math.random() ** 2);
    }
    for (let n = stir * dt * 9; n > Math.random(); n--) {
      const side = (Math.random() < 0.5 ? -1 : 1) * 0.2, ahead = way * w.radius * (0.8 * Math.random() - 0.1), out = 0.3 * fast * side * 5 * Math.random();
      scenery.splash('spray', x - bx * ahead + bz * side, level + 0.05, z - bz * ahead - bx * side, -bx * 0.5 * fast * way + bz * out, 0.4 + 0.42 * fast * Math.random(), -bz * 0.5 * fast * way - bx * out, 0.12 + 0.2 * Math.random());
    }
    return true;
  }

  /** Mud and snow fly off the back of the tread. Returns false if this wheel is in neither. */
  _fling(w, dt, r) {
    const { sim, scenery } = this, most = w.on.indexOf(Math.max(...w.on));
    if (!scenery.splash || ![MUD, SNOW, PACKED].includes(most)) return false;
    const rim = w.spin * w.radius, fast = Math.abs(rim), way = Math.sign(rim), { R } = sim, c = Math.cos(w.steer), s = Math.sin(w.steer);
    const bx = R[0] * c - R[2] * s, bz = R[6] * c - R[8] * s; // toward the back of the wheel
    const lumps = most === PACKED ? 0.1 * w.slipSpeed : 0.45 * fast + 1.1 * w.slipSpeed;
    for (let n = lumps * dt * 16; n > Math.random(); n--) {
      // Let go somewhere on the way up, about as fast as the tread there.
      const turn = 0.35 + 0.9 * Math.random(), v = fast * (0.55 + 0.5 * Math.random()), side = 0.26 * r(), out = way * w.radius * Math.sin(turn), go = way * v * Math.cos(turn) - 0.9 * sim.speed, drift = 0.8 * r();
      scenery.splash(most === MUD ? 'mud' : 'snow', w.centre[0] + bx * out + bz * side, w.centre[1] + 0.05 - w.radius * Math.cos(turn), w.centre[2] + bz * out - bx * side,
        bx * go + bz * drift, v * Math.sin(turn) + 0.4 * Math.random(), bz * go - bx * drift, 0.015 + 0.045 * Math.random() ** 2);
    }
    if (most !== MUD && Math.random() < (0.12 * fast + 0.5 * w.slipSpeed) * dt * 14) {
      const [x, y, z] = w.contact, back = 0.3 * way;
      scenery.splash('powder', x + bx * back + 0.2 * r(), y + 0.18, z + bz * back + 0.2 * r(), bx * back + 0.4 * r(), 0.3 + 0.5 * Math.random(), bz * back + 0.4 * r(), 0.22 + 0.25 * Math.random());
    }
    return true;
  }

  /** Down the hillside, or lying on its side: put it back. */
  _rescue(dt) {
    const { sim } = this;
    if (!Number.isFinite(sim.pos[1]) || this.terrain.lost(sim.pos)) {
      const { x, z, heading } = this.driver.spot(this.driver.nearest(sim.pos[0] || 0, sim.pos[2] || 0));
      this.unhook();
      sim.w = [0, 0, 0];
      sim.place(x, z, heading, 0.3);
      this.rig.started = false;
      this.jumped = true;
      this.say('Back on the trail.');
      return;
    }
    const over = sim.upright < 0.25 && Math.hypot(...sim.v) < 0.6;
    this.over = over ? (this.over ?? 0) + dt : 0;
    if (this.over > 1.8) {
      this.over = 0;
      this.unhook();
      sim.place(sim.pos[0], sim.pos[2], Math.atan2(-sim.R[6], sim.R[0]), 0.2);
      this.say('Set back on its wheels.');
    }
    // Gas down, wheels spinning, going nowhere: that is what lockers are for.
    const spinning = !sim.lockers && sim.controls.throttle > 0.5 && Math.abs(sim.speed) < 0.4 && sim.wheels.some((w) => w.slipSpeed > 1 || !w.load);
    this.spin = spinning ? (this.spin ?? 0) + dt : 0;
    if (this.spin > 1.4 && !this.toldLockers) {
      this.toldLockers = true;
      this.say('A wheel is spinning free. Turn on Lockers.', 6);
    }
  }

  _lamps(standing) {
    const c = this.sim.controls;
    const brake = standing && (c.brake > 0.05 || (c.hold && Math.abs(this.sim.speed) > 0.1));
    const key = `${this.on.lights}${brake}`;
    if (key === this.lampsWere) return;
    this.lampsWere = key;
    this.jeep.setLamps({ head: this.on.lights, brake, dark: this.daylight.dark });
  }

  /** Draw with the sharpness and the detail the graphics card can keep up with. */
  _draw(eased = false) {
    const { pace, scenery, outdoors } = this;
    this.scale = pace.scale;
    this._resize();
    if (!scenery) return;
    scenery.detail = pace.detail;
    outdoors.ease(pace.eased, scenery.pictures);
    outdoors.coarse(pace.eased);
    if (eased) scenery.ease?.();
  }

  _pace(real, began) {
    const gl = this.renderer.getContext(), { scale } = this;
    if (this.pace.frame(real, began, () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)))) this._draw(this.pace.eased && this.pace.scale <= scale);
    if (this.tick % 30 === 0 && !$('setup').hidden) this._pictureNow();
  }

  /** The Picture buttons in Settings, and how it runs. */
  _pictures() {
    const all = $('pictures');
    for (const [key, { name }] of Object.entries(PICTURES)) {
      const b = el('button', name);
      b.type = 'button';
      b.dataset.picture = key;
      all.append(b);
    }
    all.addEventListener('click', (e) => {
      const key = e.target.closest('button')?.dataset.picture;
      if (!key) return;
      this.pace.choose(key);
      this._draw();
      this._pictureNow();
    });
    this._pictureNow();
  }

  _pictureNow() {
    const { pace } = this;
    for (const b of $('pictures').children) b.setAttribute('aria-pressed', b.dataset.picture === pace.choice);
    this.card ??= cardName(this.renderer.getContext());
    const share = Math.round((100 * pace.scale) / pace.dots);
    $('pictureNow').textContent = `${Math.round(1 / pace.slow)} frames a second at ${share}% sharpness${this.card ? `, drawn by ${this.card}` : ''}.`;
  }
}

/** What draws the picture, as far as the browser tells: "Intel Iris Xe Graphics". */
function cardName(gl) {
  const info = gl.getExtension('WEBGL_debug_renderer_info'), name = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  return (/^ANGLE \((?:[^,]*, )?(.*?)(?: \(0x[\da-f]+\))?(?: Direct3D.*|, .*)?\)$/i.exec(name)?.[1] ?? name).replace('ANGLE Metal Renderer: ', '').replace(/\((R|TM)\)/g, '').replace(/\s+/g, ' ').trim();
}

const snap = (v) => (Math.abs(v) < 0.04 ? 0 : v);

/** What the winch is hooked to. */
const named = ({ plant }) => (plant ? `a ${Math.round(plant.thick * 100)} cm tree` : 'a big rock');

function el(tag, text) {
  const e = document.createElement(tag);
  e.textContent = text;
  return e;
}

/** Turn a list of feature names into one readable sentence. */
function sentence(list) {
  const nice = { doorL: 'driver door', doorR: 'passenger door', carrier: 'tire carrier', liftgate: 'liftgate glass' };
  const names = list.map((n) => nice[n] ?? n);
  const text = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? '';
  return text.charAt(0).toUpperCase() + text.slice(1) + '.';
}

if (hot?.ready) hot.ready(start);
else start(hot?.data);

async function start(saved) {
  const app = new App(saved ?? {});
  window.jeepPreview = app; // handy in the console
  try {
    await app.open();
  } catch (error) {
    app._failed(error);
  }
}
