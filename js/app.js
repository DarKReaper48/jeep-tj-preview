// Ties it together: the world, the Jeep that came out of Fusion, the controls and the page.
import * as THREE from 'three';
import { CameraRig, VIEWS } from './camera.js';
import { VEHICLE } from './config.js';
import { Controls, gestures } from './controls.js';
import { TrailDriver } from './driver.js';
import { Gauges } from './gauges.js';
import { Jeep } from './jeep.js';
import { fetchModel, listModels, unpack } from './library.js';
import { Props, jeepShapes } from './props.js';
import { Scenery } from './scenery.js';
import { VehicleSim } from './sim.js';
import { Stand } from './stand.js';
import { PLACES, START, Terrain } from './terrain.js';

const $ = (id) => document.getElementById(id);
const root = document.documentElement;
const phone = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 900;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const darkScheme = matchMedia('(prefers-color-scheme: dark)');

const hot = window.claude?.hot;

/** Buttons that stay on or off. Those marked `keep` are remembered across model swaps. */
const TOGGLES = ['hood', 'doors', 'gate', 'top', 'xray', 'lights', 'night', 'low', 'lockers'];

/** Camera angle for the opening shot, from ahead of the driver's side. */
const HERO = -2.62;

class App {
  constructor(saved) {
    this.saved = saved;
    this.models = [];
    this.mode = 'drive';
    this.on = Object.fromEntries(TOGGLES.map((t) => [t, saved.on?.[t] ?? t === 'low']));
    this.auto = false;
    this.steps = 0;
    this.tick = 0;
    this.sinceTouch = 0;
    this.touched = Boolean(saved.on);
  }

  async open() {
    this._world();
    this._page();
    this._resize();
    this.models = await listModels();
    const entry = this.models.find((m) => m.version === this.saved.version) ?? this.models[0];
    if (!entry) throw new Error('No exported model was found.');
    await this.load(entry);
    this._begin();
  }

  /** The first model is in: put things back as they were and start drawing. */
  _begin() {
    if (this.running) return;
    this.running = true;
    for (const t of TOGGLES) this.set(t, this.on[t], true);
    if (this.saved.at) this.sim.place(...this.saved.at, 0.02);
    if (VIEWS[this.saved.view]) this.view(this.saved.view);
    if (this.saved.view === undefined) this.rig.look.yaw = HERO;
    if (this.saved.mode === 'inspect') this.setMode('inspect');
    hot?.snapshot?.(() => this.snapshot());
    $('loading').classList.add('done');
    setTimeout(() => $('loading').remove(), 500);
    this.last = performance.now();
    this.renderer.setAnimationLoop((now) => this.frame(now));
  }

  snapshot() {
    const h = Math.atan2(-this.sim.R[6], this.sim.R[0]);
    return { on: this.on, mode: this.mode, view: this.mode === 'inspect' ? this.drivingView : this.rig.view, version: this.entry?.version, at: [this.sim.pos[0], this.sim.pos[2], h] };
  }

  // ---------------------------------------------------------------- world

  _world() {
    const canvas = $('view');
    let renderer;
    try {
      renderer = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    } catch {
      throw new Error('This browser has 3D graphics (WebGL) turned off, so the preview cannot start here.');
    }
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = phone ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    this.scale = Math.min(devicePixelRatio, phone ? 1.6 : 2);
    this.scene = new THREE.Scene();
    this.scene.environmentIntensity = 0.9;
    this.terrain = new Terrain();
    this.props = new Props(this.terrain);
    this.scenery = new Scenery(this.terrain, this.props, { lite: phone });
    this.scene.add(this.scenery.object);
    this.driver = new TrailDriver(this.terrain);
    this.rig = new CameraRig(1, this.terrain);
    this.rig.still = calm.matches;
    this._light(false);
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.say('The graphics card reset. Reload the page to carry on.', 0);
    });
  }

  _light(night) {
    this.scenery.setNight(night, this.renderer);
    this.scene.environment = this.scenery.environment(this.renderer);
  }

  // ---------------------------------------------------------------- model

  async load(entry) {
    const mb = (n) => (n / 1e6).toFixed(1);
    this.progress(`Loading version ${entry.version} from Fusion`, 0);
    const buffer = await fetchModel(entry, (got, total) => this.progress(`Loading version ${entry.version} from Fusion, ${mb(got)} of ${mb(total)} MB`, got / total));
    this.progress('Putting the Jeep together', 1);
    await this.use(buffer);
    this.entry = entry;
    this._describe();
  }

  /** Swap in a model. Everything that moves is worked out again from the new file. */
  async use(buffer) {
    const jeep = await Jeep.load(buffer, { lite: phone });
    const old = this.jeep, was = this.sim;
    this.select(null);
    this.jeep = jeep;
    this.sim = new VehicleSim(jeep.spec, VEHICLE, this.terrain);
    this.stand = new Stand(jeep.spec, VEHICLE, this.terrain);
    this.scene.add(jeep.object);
    if (was) this.sim.place(was.pos[0], was.pos[2], Math.atan2(-was.R[6], was.R[0]), 0.02);
    else {
      this.sim.place(START.x, START.z, START.heading, 0.02);
      for (let i = 0; i < 1200; i++) this.sim.step(1 / 480);
    }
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
    for (const [button, ids] of [['hood', ['hood']], ['doors', ['doorL', 'doorR']], ['gate', ['carrier', 'tailgate', 'liftgate']], ['top', ['hardtop']]]) {
      this.button(button).hidden = !ids.some((id) => jeep.has(id));
    }
  }

  async openFile(file) {
    if (!file) return;
    try {
      this.say(`Reading ${file.name}`);
      await this.use(await unpack(await file.arrayBuffer()));
      this.entry = null;
      this._describe(file.name);
      if (!this.running) this._begin();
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
    this.gauges = new Gauges($('gauges'));
    for (const t of TOGGLES) this.button(t).addEventListener('click', () => this.set(t, !this.on[t]));
    for (const input of document.querySelectorAll('[name="mode"]')) input.addEventListener('change', () => this.setMode(input.value));
    $('lap').addEventListener('click', () => this.lap(!this.auto));
    $('drop').addEventListener('click', () => this.drop());
    $('reset').addEventListener('click', () => this.reset());
    $('camera').addEventListener('click', () => this.nextView());
    $('goto').addEventListener('change', (e) => {
      this.goTo(e.target.value);
      e.target.value = '';
      e.target.blur();
    });
    this.controls = new Controls({
      steer: $('steer'), gas: $('gas'), brake: $('brake'),
      shortcuts: {
        KeyC: () => this.mode === 'drive' && this.nextView(), KeyR: () => this.reset(), KeyL: () => this.set('lights', !this.on.lights),
        KeyX: () => this.set('xray', !this.on.xray), KeyT: () => this.lap(!this.auto), KeyF: () => this.drop(),
      },
    });
    gestures($('view'), {
      drag: (dx, dy) => {
        this.touch();
        this.rig.drag(dx, dy, innerHeight);
      },
      pan: (dx, dy) => this.mode === 'inspect' && this.rig.pan(dx, dy, innerHeight),
      zoom: (f) => {
        this.touch();
        this.rig.zoom(f);
      },
      tap: (x, y) => this.tap(x, y),
    });
    // Inspect tools.
    $('explode').addEventListener('input', (e) => (this.explodeGoal = e.target.value / 100));
    $('flex').addEventListener('input', (e) => (this.stand.flex = snap(e.target.value / 100)));
    $('turn').addEventListener('input', (e) => (this.stand.turn = snap(-e.target.value / 100)));
    $('zoomTo').addEventListener('click', () => this.zoomToPart());
    $('hide').addEventListener('click', () => this.hidePart());
    $('showAll').addEventListener('click', () => {
      this.jeep.showAll();
      this._hiddenCount();
    });
    // Model panel.
    const panel = $('panel');
    $('model').addEventListener('click', () => panel.showModal());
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
    addEventListener('click', (e) => e.detail && !panel.open && e.target.closest('button, label') && !e.target.closest('.slide, .pick') && setTimeout(() => document.activeElement?.blur()));
    new ResizeObserver(() => this._resize()).observe($('app'));
    this._theme();
    darkScheme.addEventListener('change', () => this._theme());
    new MutationObserver(() => this._theme()).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    calm.addEventListener('change', () => (this.rig.still = calm.matches));
  }

  _theme() {
    const wanted = root.dataset.theme || (darkScheme.matches ? 'dark' : 'light');
    root.classList.toggle('dark', wanted === 'dark' || this.on.night);
    root.classList.toggle('night', this.on.night);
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
    if (!w || !h) return;
    this.renderer.setPixelRatio(this.scale);
    this.renderer.setSize(w, h, false);
    this.rig.resize(w, h);
    this._insets();
  }

  /** Tell the camera how much of the picture the controls cover, in pixels from each edge. */
  _insets() {
    const app = $('app'), w = app.clientWidth, h = app.clientHeight;
    const layout = getComputedStyle(app).getPropertyValue('--layout').trim();
    const box = (id) => ($(id).offsetParent === null ? null : $(id).getBoundingClientRect());
    const inset = { top: layout === 'wide' ? 0 : box('parts').bottom, bottom: 0, right: 0 };
    const foot = box('gauges') ?? (layout === 'tall' ? box('inspect') : null);
    if (foot) inset.bottom = h - foot.top;
    if (layout !== 'tall' && this.mode === 'inspect') inset.right = w - box('inspect').left;
    this.rig.inset = inset;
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
    if (name === 'low') this.sim.lowRange = on;
    if (name === 'lockers') this.sim.lockers = on;
    if (name === 'night') {
      if (Boolean(this.scenery.night) !== on) {
        this._light(on);
        if (!quietly && on !== this.on.lights) this.set('lights', on, true);
      }
      this._theme();
    }
    this.lampsWere = null;
  }

  lap(on) {
    if (on && this.mode !== 'drive') this.setMode('drive');
    this.auto = on;
    $('lap').setAttribute('aria-pressed', on);
    $('lap').textContent = on ? 'Stop the lap' : 'Take a lap';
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
    const { sim } = this;
    sim.place(sim.pos[0], sim.pos[2], Math.atan2(-sim.R[6], sim.R[0]), 1);
  }

  reset() {
    this.lap(false);
    if (this.mode !== 'drive') this.setMode('drive');
    this.stand.t = 1;
    this.settling = false;
    this.props.reset();
    this.scenery.moveLoose(true);
    this.goTo('start');
  }

  goTo(name) {
    const p = name === 'start' ? START : PLACES[name];
    if (!p) return;
    this.lap(false);
    this.sim.place(p.x, p.z, p.heading, 0.05);
    this.rig.look.yaw = name === 'start' && this.rig.view === 'chase' ? HERO : 0;
    this.rig.look.pitch = 0;
    this.rig.started = false;
  }

  view(name) {
    this.rig.set(name);
    $('camera').querySelector('b').textContent = VIEWS[name].label;
  }

  nextView() {
    const order = ['chase', 'front', 'axle', 'driver'];
    this.touch();
    this.view(order[(order.indexOf(this.rig.view) + 1) % order.length]);
  }

  setMode(mode) {
    if (mode === this.mode) return;
    this.mode = mode;
    document.querySelector(`[name="mode"][value="${mode}"]`).checked = true;
    $('app').dataset.mode = mode;
    this.touch();
    if (mode === 'inspect') {
      this.lap(false);
      this.drivingView = this.rig.view;
      this.stand.flex = this.stand.turn = 0;
      this.explodeGoal = 0;
      for (const id of ['explode', 'flex', 'turn']) $(id).value = 0;
      this.stand.raise(this.sim);
      this.settling = false;
      const yaw = this.rig.view === 'driver' ? -2.5 : (VIEWS[this.rig.view].yaw + this.rig.look.yaw);
      this.rig.set('orbit', { yaw: yaw - VIEWS.orbit.yaw });
    } else {
      this.select(null);
      this.explodeGoal = 0;
      const { sim } = this;
      sim.place(sim.pos[0], sim.pos[2], Math.atan2(-sim.R[6], sim.R[0]), 0.02);
      this.stand.lower(sim);
      this.settling = true;
      this.view(this.drivingView ?? 'chase');
    }
    this._insets();
    requestAnimationFrame(() => this._insets());
  }

  tap(x, y) {
    this.touch();
    const hit = this.jeep.pick(this.rig.ray(x, y));
    if (this.mode === 'inspect') return this.select(hit?.body ?? null);
    const owner = hit?.body.piece.owner, { target } = this.jeep;
    if (owner === 'hood') this.set('hood', !this.on.hood);
    else if (owner === 'doorL' || owner === 'doorR') {
      target[owner] = target[owner] ? 0 : 1;
      this.on.doors = Boolean(target.doorL || target.doorR);
      this.button('doors').setAttribute('aria-pressed', this.on.doors);
    } else if (['carrier', 'tailgate', 'liftgate'].includes(owner)) this.set('gate', !this.on.gate);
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
    const real = Math.min(0.5, (now - this.last) / 1000);
    this.last = now;
    this.tick++;
    const dt = Math.min(real, 1 / 15);
    const { sim, jeep, rig, scenery } = this;
    const driving = this.mode === 'drive' && !this.settling;
    if (driving) this._drive(dt);
    else if (this.stand.update(dt, calm.matches) && this.settling) this.settling = false;
    const goal = this.explodeGoal ?? 0;
    jeep.explode += (goal - jeep.explode) * (calm.matches ? 1 : 1 - Math.exp(-dt * 8));
    if (Math.abs(goal - jeep.explode) < 0.001) jeep.explode = goal;
    rig.spread = jeep.explode;

    const pose = driving ? sim : this.stand.jeep;
    jeep.animate(dt, driving ? sim.acceleration : undefined);
    jeep.pose(pose);
    jeep.follow(pose);
    const matrix = jeep.object.matrix;
    if (!this.touched && !calm.matches) rig.look.yaw += dt * 0.045;
    const eye = jeep.eye.clone();
    eye.x += 0.1;
    eye.y += 0.05;
    rig.update(dt, matrix, eye, driving && Math.abs(sim.speed) > 0.7);
    jeep.setPixelSize(rig.pixelSize(this.scale));
    const focus = new THREE.Vector3(1.25, 0.8, 0).applyMatrix4(matrix);
    scenery.update(calm.matches ? 0 : dt, matrix, focus);
    this._lamps(driving);
    jeep.glare(rig.camera);
    this.gauges.update(dt, pose);
    if (!driving) this._angles(pose);
    this.renderer.shadowMap.needsUpdate = !phone || this.tick % 2 === 0;
    this.renderer.render(this.scene, rig.camera);
    this._pace(real);
  }

  /** What the Flex and Steer sliders have done, in degrees. */
  _angles(pose) {
    const deg = (v) => `${Math.abs((v * 180) / Math.PI).toFixed(1)}°`;
    const { flex, turn } = this.stand.now, parts = [];
    if (Math.abs(flex) > 0.02) parts.push(`Front axle ${deg(pose.front.roll)}, rear ${deg(pose.rear.roll)}`);
    if (Math.abs(turn) > 0.02) parts.push(`Wheels ${deg(pose.wheels[0].steer)} and ${deg(pose.wheels[1].steer)}`);
    const text = parts.join('. ');
    if (text !== this.angleText) $('angles').textContent = this.angleText = text;
  }

  _drive(dt) {
    const { sim, controls } = this;
    if (controls.active) {
      if (this.auto) this.lap(false);
      this.touch();
      this.hint();
    }
    controls.poked = false;
    if (this.auto) this.driver.drive(sim, dt);
    else controls.apply(sim, dt);
    this.owed = Math.min(40, (this.owed ?? 0) + dt * 480);
    while (this.owed >= 1) {
      sim.step(1 / 480);
      this.owed--;
      if (++this.steps % 4 === 0) this.props.step(1 / 120, jeepShapes(sim, this.jeep.bumpers));
    }
    this._dust(dt);
    this._rescue(dt);
  }

  _dust(dt) {
    if (calm.matches) return;
    for (const w of this.sim.wheels) {
      if (!w.load) continue;
      const churn = Math.max(0, w.slipSpeed - 0.5) * 0.5 + Math.max(0, Math.abs(this.sim.speed) - 3) * 0.12;
      if (Math.random() > churn * dt * 22) continue;
      const [x, y, z] = w.contact, r = () => Math.random() - 0.5, s = Math.sign(w.spin) * Math.min(3, w.slipSpeed) * 0.4;
      this.scenery.kick(x + r() * 0.2, y + 0.06, z + r() * 0.2, this.sim.R[0] * s + r() * 0.5, 0.35 + Math.random() * 0.5, this.sim.R[6] * s + r() * 0.5, 0.35 + Math.random() * 0.35);
    }
  }

  /** Off the edge of the board, or lying on its side: put it back. */
  _rescue(dt) {
    const { sim } = this;
    if (sim.pos[1] < -7 || !Number.isFinite(sim.pos[1])) {
      const P = this.terrain.loop.points, i = this.driver.nearest(sim.pos[0] || 0, sim.pos[2] || 0), a = P[i], b = P[(i + 3) % P.length];
      sim.w = [0, 0, 0];
      sim.place(a[0], a[1], Math.atan2(b[1] - a[1], a[0] - b[0]), 0.3);
      this.rig.started = false;
      this.say('Back on the trail.');
      return;
    }
    const over = sim.upright < 0.25 && Math.hypot(...sim.v) < 0.6;
    this.over = over ? (this.over ?? 0) + dt : 0;
    if (this.over > 1.8) {
      this.over = 0;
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

  _lamps(driving) {
    const c = this.sim.controls;
    const brake = driving && (c.brake > 0.05 || (c.hold && Math.abs(this.sim.speed) > 0.1));
    const key = `${this.on.lights}${brake}${this.on.night}`;
    if (key === this.lampsWere) return;
    this.lampsWere = key;
    this.jeep.setLamps({ head: this.on.lights, brake, dark: this.on.night });
  }

  /** Give up some sharpness if frames are taking too long. */
  _pace(real) {
    if (real > 0.25) return; // a pause, not a slow frame
    this.slow = (this.slow ?? 0.016) * 0.96 + real * 0.04;
    if (this.tick % 45 || this.tick < 90) return;
    const least = phone ? 0.8 : 0.75;
    if (this.slow > 0.026 && this.scale > least) {
      this.scale = Math.max(least, this.scale * 0.82);
      this._resize();
    }
  }
}

const snap = (v) => (Math.abs(v) < 0.04 ? 0 : v);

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
    console.error(error);
    $('loading').classList.add('failed');
    $('loadText').textContent = error.message || 'The preview could not start.';
    $('retry').hidden = false;
    $('openLocal').hidden = !app.scene;
  }
}
