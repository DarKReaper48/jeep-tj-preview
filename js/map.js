// The map in the Navigate menu: the lie of the land from above, the trail, its waypoints and the Jeep.

const PIN = 9; // radius of a waypoint's pin, in CSS pixels
// Soft ground, in full sun and in full shade.
const SOFT = { mud: [[122, 90, 64], [52, 37, 27]], snow: [[252, 253, 255], [150, 166, 192]], sand: [[252, 232, 184], [150, 122, 82]], water: [[126, 176, 204], [84, 134, 166]] };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export class TrailMap {
  constructor(canvas) {
    this.canvas = canvas;
    this.picked = null; // the waypoint pointed at, on the map or in the list
  }

  /** Lay out another trail. `tones` are the ground's colours in full sun and in full shade. */
  open(terrain, tones) {
    Object.assign(this, { terrain, tones, land: null, picked: null });
  }

  /** Match the size of the canvas on the page and fit the whole trail in it. North is up. */
  _fit() {
    const { canvas, terrain } = this, w = canvas.clientWidth, h = canvas.clientHeight, sharp = Math.min(devicePixelRatio, 2);
    if (!w || !h) return false;
    if (this.land && canvas.width === Math.round(w * sharp)) return true;
    canvas.width = Math.round(w * sharp);
    canvas.height = Math.round(h * sharp);
    const xs = terrain.loop.points.map((p) => p[0]), zs = terrain.loop.points.map((p) => p[1]), mid = (v) => (Math.min(...v) + Math.max(...v)) / 2, wide = (v) => Math.max(...v) - Math.min(...v);
    const scale = Math.min((w - 48) / wide(xs), (h - 48) / wide(zs)); // CSS pixels in a metre
    Object.assign(this, { w, h, sharp, scale, x: mid(xs), z: mid(zs) });
    this._survey();
    this._pins();
    return true;
  }

  _at([x, z]) {
    return [(x - this.x) * this.scale + this.w / 2, (z - this.z) * this.scale + this.h / 2];
  }

  /** Shade the ground as if the sun stood in the northwest, the way maps do, and draw the trail on it. */
  _survey() {
    const { terrain, tones: [sun, shade], w, h, sharp, scale } = this, land = (this.land = document.createElement('canvas')), W = (land.width = this.canvas.width), H = (land.height = this.canvas.height);
    const g = land.getContext('2d'), image = g.createImageData(W, H), step = 1 / (scale * sharp), heights = new Float32Array((W + 1) * (H + 1));
    for (let j = 0, k = 0; j <= H; j++) for (let i = 0; i <= W; i++) heights[k++] = terrain.survey(this.x + (i - W / 2) * step, this.z + (j - H / 2) * step);
    for (let j = 0, p = 0; j < H; j++) {
      for (let i = 0; i < W; i++) {
        const k = j * (W + 1) + i, dx = ((heights[k + 1] - heights[k]) / step) * 1.6, dz = ((heights[k + W + 1] - heights[k]) / step) * 1.6;
        const lit = clamp((0.72 + 0.5 * (dx + dz)) / Math.sqrt(1 + dx * dx + dz * dz), 0, 1);
        const x = this.x + (i - W / 2) * step, z = this.z + (j - H / 2) * step, soft = SOFT[terrain.creek?.levelAt(x, z) > -Infinity ? 'water' : terrain.coverAt?.(x, z)?.kind], a = soft?.[0] ?? sun, b = soft?.[1] ?? shade;
        for (let c = 0; c < 3; c++) image.data[p++] = b[c] + (a[c] - b[c]) * lit;
        image.data[p++] = 255;
      }
    }
    g.putImageData(image, 0, 0);
    g.scale(sharp, sharp);
    g.lineJoin = g.lineCap = 'round';
    g.beginPath();
    for (const p of terrain.loop.points) g.lineTo(...this._at(p));
    if (terrain.loop.closed ?? true) g.closePath();
    for (const [width, colour] of [[5, '#17232b'], [2.4, '#fff']]) {
      g.lineWidth = width;
      g.strokeStyle = colour;
      g.stroke();
    }
  }

  /** One pin for each waypoint. Neighbours too close to tell apart at this size share a pin, such as 6-8. */
  _pins() {
    this.pins = [];
    Object.entries(this.terrain.places).forEach(([key, p], i) => {
      const [x, y] = this._at([p.x, p.z]), spot = { key, x, y, number: i + 1 }, last = this.pins.at(-1);
      if (last && Math.hypot(x - last.spots[0].x, y - last.spots[0].y) < 2 * PIN) last.spots.push(spot);
      else this.pins.push({ spots: [spot] });
    });
    const place = (pin) => {
      const { spots } = pin, mean = (k) => spots.reduce((sum, s) => sum + s[k], 0) / spots.length;
      return Object.assign(pin, { x: mean('x'), y: mean('y'), text: spots.length > 1 ? `${spots[0].number}\u2013${spots.at(-1).number}` : `${spots[0].number}` });
    };
    this.pins.forEach(place);
    // A shared pin is wider, and may reach over the next one. Then those two share one as well.
    const half = ({ text }) => Math.max(PIN, 3.6 * text.length + 5);
    for (let i = 1; i < this.pins.length; i++) {
      const a = this.pins[i - 1], b = this.pins[i];
      if (Math.abs(a.x - b.x) > half(a) + half(b) || Math.abs(a.y - b.y) > 2 * PIN) continue;
      a.spots.push(...b.spots);
      place(a);
      this.pins.splice(i, 1);
      i = 0;
    }
  }

  /** The waypoint under a point on the canvas, if any. */
  find(x, y) {
    let best = null, least = 20;
    for (const { spots } of this.pins ?? []) {
      for (const s of spots) {
        const d = Math.hypot(s.x - x, s.y - y);
        if (d < least) [least, best] = [d, s.key];
      }
    }
    return best;
  }

  draw(sim) {
    if (!this._fit()) return;
    const g = this.canvas.getContext('2d'), { sharp, pins, picked } = this;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.land, 0, 0);
    g.scale(sharp, sharp);
    g.font = `650 12px ${getComputedStyle(this.canvas).fontFamily}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const pin = (x, y, text, on) => {
      const half = Math.max(PIN, g.measureText(text).width / 2 + 5);
      g.beginPath();
      g.roundRect(x - half, y - PIN, 2 * half, 2 * PIN, PIN);
      g.fillStyle = on ? '#f2a71b' : '#17232b';
      g.fill();
      g.lineWidth = 1.5;
      g.strokeStyle = '#fff';
      g.stroke();
      g.fillStyle = on ? '#1d1503' : '#fff';
      g.fillText(text, x, y + 0.5);
    };
    let chosen = null;
    for (const { x, y, text, spots } of pins) {
      chosen ??= spots.find((s) => s.key === picked) ?? null;
      pin(x, y, text, false);
    }
    // The Jeep: an arrow the colour of the real one.
    const [x, y] = this._at([sim.pos[0], sim.pos[2]]);
    g.save();
    g.translate(x, y);
    g.rotate(Math.atan2(-sim.R[6], -sim.R[0]) + Math.PI / 2);
    g.beginPath();
    for (const [a, b] of [[0, -11], [7.5, 8], [0, 4], [-7.5, 8]]) g.lineTo(a, b);
    g.closePath();
    g.lineJoin = 'round';
    g.lineWidth = 4;
    g.strokeStyle = '#17232b';
    g.stroke();
    g.fillStyle = '#ffc531';
    g.fill();
    g.restore();
    if (chosen) pin(chosen.x, chosen.y, `${chosen.number}`, true);
  }
}
