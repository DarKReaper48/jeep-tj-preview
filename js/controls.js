// Keyboard, touch pads and gestures, boiled down to: how much gas, brake and steering.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const KEYS = {
  KeyW: 'gas', ArrowUp: 'gas', KeyS: 'brake', ArrowDown: 'brake',
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', Space: 'hold',
};

export class Controls {
  /** shortcuts: { KeyC: fn, ... } run once per press. */
  constructor({ steer, gas, brake, shortcuts = {} }) {
    this.down = new Set();
    this.gas = this.brake = 0;
    this.pad = 0;
    addEventListener('keydown', (e) => {
      // Fields, sliders and open panels keep their own keys, and Space still presses a focused button.
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // Keep WASD and shortcuts available when a tuning slider has keyboard focus.
      // Its arrows still adjust the value, including during an automatic lap.
      if (e.target.closest?.('#tuner input')) {
        if (e.code.startsWith('Arrow')) return;
      } else if (e.target.closest?.('input, select, textarea, dialog')) return;
      if (KEYS[e.code]) {
        if (e.code === 'Space' && e.target.closest?.('button')) return;
        this.down.add(KEYS[e.code]);
        e.preventDefault();
      } else if (!e.repeat && shortcuts[e.code]) shortcuts[e.code]();
    });
    addEventListener('keyup', (e) => KEYS[e.code] && this.down.delete(KEYS[e.code]));
    addEventListener('blur', () => this.release());
    document.addEventListener('visibilitychange', () => document.hidden && this.release());
    this._steerPad(steer);
    this._pedal(gas, 'touchGas');
    this._pedal(brake, 'touchBrake');
  }

  release() {
    this.down.clear();
    this.touchGas = this.touchBrake = false;
    this.pad = 0;
  }

  _steerPad(el) {
    const knob = el.querySelector('i');
    let id = null, x0 = 0;
    const move = (e) => {
      const reach = el.clientWidth * 0.36;
      this.pad = -clamp((e.clientX - x0) / reach, -1, 1);
      knob.style.transform = `translateX(${-this.pad * reach}px)`;
    };
    el.addEventListener('pointerdown', (e) => {
      if (id !== null) return;
      id = e.pointerId;
      el.setPointerCapture(id);
      const r = el.getBoundingClientRect();
      x0 = r.left + r.width / 2;
      el.classList.add('held');
      move(e);
      e.preventDefault();
    });
    el.addEventListener('pointermove', (e) => e.pointerId === id && move(e));
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      this.pad = 0;
      knob.style.transform = '';
      el.classList.remove('held');
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  _pedal(el, name) {
    const set = (on) => (e) => {
      if (on) el.setPointerCapture(e.pointerId);
      this[name] = on;
      if (on) this.poked = true; // so a tap shorter than one frame still counts
      el.classList.toggle('held', on);
      e.preventDefault();
    };
    el.addEventListener('pointerdown', set(true));
    el.addEventListener('pointerup', set(false));
    el.addEventListener('pointercancel', set(false));
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** True if anything is pressed that should take over from the autopilot. */
  get active() {
    return this.poked || this.down.size > 0 || this.touchGas || this.touchBrake || Math.abs(this.pad) > 0.15;
  }

  /** Read the controls into the simulator. One pedal goes, the other stops and then backs up. */
  apply(sim, dt) {
    const d = this.down;
    const ease = (now, on, up) => clamp(now + (on ? up : -5) * dt, 0, 1);
    this.gas = ease(this.gas, d.has('gas') || this.touchGas, 2.6);
    this.brake = ease(this.brake, d.has('brake') || this.touchBrake, 3.2);
    const v = sim.speed, c = sim.controls;
    const back = this.brake > 0 && this.gas === 0 && v < 0.35;
    const still = this.gas === 0 && this.brake === 0;
    c.steer = clamp((d.has('left') ? 1 : 0) - (d.has('right') ? 1 : 0) + this.pad, -1, 1);
    c.reverse = back;
    c.throttle = back ? this.brake * 0.8 : this.gas;
    c.brake = back ? 0 : v < -0.3 && this.gas ? this.gas : this.brake;
    c.hold = d.has('hold') || (still && Math.abs(v) < 0.35);
  }
}

/** Drags, pinches, wheel and taps on the picture. */
export function gestures(el, { drag, pan, zoom, tap }) {
  const points = new Map();
  let travelled = 0, started = 0, most = 0;
  el.addEventListener('pointerdown', (e) => {
    el.setPointerCapture(e.pointerId);
    if (!points.size) {
      travelled = most = 0;
      started = performance.now();
    }
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    most = Math.max(most, points.size);
  });
  el.addEventListener('pointermove', (e) => {
    const p = points.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    const before = spread(points);
    p.x = e.clientX;
    p.y = e.clientY;
    travelled += Math.abs(dx) + Math.abs(dy);
    if (points.size > 1) {
      const after = spread(points);
      if (before && after) zoom(before / after);
      pan(dx / points.size, dy / points.size);
    } else if (e.buttons & 6 || e.shiftKey) pan(dx, dy);
    else if (travelled > 4) drag(dx, dy);
  });
  const end = (e) => {
    if (!points.delete(e.pointerId) || points.size) return;
    if (e.type === 'pointerup' && most === 1 && travelled < 9 && performance.now() - started < 500 && e.button === 0) tap(e.clientX, e.clientY);
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('wheel', (e) => {
    zoom(Math.exp(clamp(e.deltaY * (e.deltaMode ? 16 : 1), -120, 120) * 0.0016));
    e.preventDefault();
  }, { passive: false });
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}

function spread(points) {
  if (points.size < 2) return 0;
  const [a, b] = [...points.values()];
  return Math.hypot(a.x - b.x, a.y - b.y);
}
