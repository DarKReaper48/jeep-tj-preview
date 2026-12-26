// Keeps the drawing quick enough for the computer it runs on: finds out what the graphics card can do, and takes the
// sharpness and the detail from that. What it draws with is up to the app, see `_draw()` in app.js.

const KEY = 'jeep-picture';
/** What the Picture buttons in Settings offer. `most` is how many dots are drawn for each dot of the page, at most. */
export const PICTURES = {
  auto: { name: 'Automatic', most: 1.5 },
  sharp: { name: 'Sharp', most: 2 },
  quick: { name: 'Smooth', most: 1 },
};
const LEAST = 0.6; // no fewer dots than this
const STEADY = 0.0185; // s a frame may take on average. More, and frames are being skipped on a screen that shows 60 a second
const ROOM = 11; // ms to aim for, which leaves some of the 16.7 for the browser and for harder places
const FULL = 13.5; // ms of work at which a frame no longer makes it in time
const LOOK = 0.8; // s between two looks at the pace

export class Pace {
  /** `dots` is how many dots of the screen make one of the page. */
  constructor(dots, { phone = false } = {}) {
    this.dots = dots;
    this.phone = phone;
    this.choice = 'auto';
    try {
      const saved = localStorage.getItem(KEY);
      if (Object.hasOwn(PICTURES, saved ?? '')) this.choice = saved;
    } catch { /* This visit only. */ }
    this.again();
    this._recall();
  }

  choose(choice) {
    this.choice = choice;
    try { localStorage.setItem(KEY, choice); } catch { /* This visit only. */ }
    this.again();
  }

  /** Begin where the last visit ended, so that a slow computer doesn't have to be found out again. */
  _recall() {
    if (this.choice !== 'auto') return;
    try {
      const { share, eased, detail } = JSON.parse(localStorage.getItem(`${KEY}-found`)) ?? {};
      if (!(share > 0 && share <= 1 && detail > 0 && detail <= 1)) return;
      Object.assign(this, { scale: Math.max(Math.min(LEAST, this.best), share * this.best), eased: Boolean(eased), detail });
    } catch { /* Start with the best. */ }
  }

  _keep() {
    try { localStorage.setItem(`${KEY}-found`, JSON.stringify({ share: this.scale / this.best, eased: this.eased, detail: this.detail })); } catch { /* This visit only. */ }
  }

  /** Start from the best picture that was asked for. */
  again() {
    const { choice, dots, phone } = this, best = Math.min(dots, phone ? Math.min(1.6, PICTURES[choice].most) : PICTURES[choice].most);
    this.best = choice === 'quick' ? 0.8 * best : best;
    this.scale = this.best;
    this.eased = choice === 'quick'; // simpler shadows and ground
    this.detail = choice === 'quick' ? 0.5 : 1; // share of the grass
    this.slow = 1 / 60;
    this.since = 0;
    this.wait = LOOK * 2;
    this.patience = 1;
    this.timed = null;
    this.took = null;
  }

  /**
   * After every frame, with the seconds since the last one and the time this one was begun. `finish()` waits for the
   * graphics card. Returns true if the picture has to change.
   */
  frame(real, began, finish, now = () => performance.now()) {
    if (this.timed) {
      finish();
      this.timed.push(now() - began);
      if (this.timed.length < 4) return false;
      const took = (this.took = this.timed.slice(1).sort((a, b) => a - b)[1]); // the first one also waits for the frames before it
      this.timed = null;
      return this._judge(took);
    }
    this.pauses = real > 0.25 ? (this.pauses ?? 0) + 1 : 0;
    if (this.pauses === 1 || this.pauses === 2) return false; // a pause, not a slow frame
    this.slow += (real - this.slow) * (1 - Math.exp(-real / 0.4));
    this.since += real;
    if (this.since < this.wait) return false;
    this.since = 0;
    this.wait = LOOK;
    if (this.choice !== 'auto') return false;
    // Too slow, or once in a while when it was: how long does a frame really take?
    this.quiet = this.slow > STEADY ? 0 : (this.quiet ?? 0) + 1;
    if (this.quiet === 0 || ((this.scale < this.best || this.eased) && this.quiet > 20 * this.patience)) this.timed = [];
    return false;
  }

  _judge(took) {
    const least = Math.min(LEAST, this.best), { scale } = this;
    if (took > FULL && (scale > least || !this.eased)) {
      // Most of the time goes into the dots. Simpler shadows and ground come first: they save about a third, and are harder to see.
      const left = this.eased ? took : 0.67 * took;
      this.scale = Math.max(least, scale * Math.max(0.6, Math.min(this.eased ? 0.9 : 1, Math.sqrt(ROOM / left))));
      this.detail = Math.max(0.35, this.detail * 0.8);
      this.eased = true;
      if (this.raised) this.patience = Math.min(16, this.patience * 2); // sharper was too much
      this.raised = false;
    } else if (this.quiet && took < 0.6 * ROOM && scale < this.best) {
      this.scale = Math.min(this.best, scale * 1.15);
      this.detail = Math.min(1, this.detail / 0.8);
      this.raised = true;
    } else if (this.quiet && this.eased && scale >= this.best && took < 0.45 * ROOM) {
      this.eased = false;
      this.detail = 1;
      this.raised = true;
    } else {
      // The browser or the screen holds the pace down, or nothing is left to give up. Asking costs a few frames, so ask less often.
      this.wait = Math.min(LOOK * 32, (this.held = Math.min(32, (this.held ?? 1) * 2)) * LOOK);
      return false;
    }
    this._keep();
    this.held = 1;
    this.quiet = 0;
    this.slow = 1 / 60;
    this.wait = LOOK * 2;
    return true;
  }
}
