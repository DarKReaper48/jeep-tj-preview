// The winch points in reach, as buttons on the picture.
import * as THREE from 'three';

const ROOM = 8, HALF = 22; // pixels: between two labels, and half of what a finger needs

export class WinchPoints {
  constructor(box) {
    this.box = box;
    this.list = [];
  }

  /** `points` are the winch's, best first, and `best` is the one it would take. */
  show(points, best, pick) {
    this.list = points.map((point) => {
      const button = document.createElement('button'), dot = document.createElement('i'), label = document.createElement('span'), name = document.createElement('b');
      const { plant, solid, reach } = point;
      button.type = 'button';
      button.className = `${solid ? '' : 'weak'} ${point === best ? 'best' : ''}`;
      name.textContent = plant ? `${Math.round(plant.thick * 100)} cm tree` : 'Rock';
      label.append(name, ` ${Math.round(reach)} m`);
      button.setAttribute('aria-label', `${name.textContent}, ${Math.round(reach)} metres${solid ? '' : ', may give way'}`);
      button.append(dot, label);
      return { point, best: point === best, button, label, at: new THREE.Vector3(point.x, point.y, point.z), seen: new THREE.Vector3() };
    });
    // The last one lies on top, so the best comes last. The keyboard goes through them in that order backwards.
    this.box.replaceChildren(...this.list.map((p) => p.button).reverse());
    this.box.hidden = false;
    this.box.onclick = (e) => {
      // Buttons overlap where trees stand close together, so the nearest dot counts. The keyboard has no position.
      const own = this.list.find((p) => p.button === e.target.closest('button')), { left, top } = this.box.getBoundingClientRect();
      const away = (p) => Math.hypot(p.x - e.clientX + left, p.y - e.clientY + top);
      if (own) pick((e.detail ? this.list.filter((p) => p.on).reduce((a, b) => (away(b) < away(a) ? b : a), own) : own).point);
    };
    for (const p of this.list) p.wide = p.label.offsetWidth;
  }

  hide() {
    this.list = [];
    this.box.replaceChildren();
    this.box.hidden = true;
  }

  /** Follow the camera. A label only shows where it covers no other point or label: the better ones go first. */
  update(camera, width, height) {
    const taken = [];
    for (const p of this.list) {
      p.seen.copy(p.at).project(camera);
      p.x = ((p.seen.x + 1) / 2) * width;
      p.y = ((1 - p.seen.y) / 2) * height;
      p.on = p.seen.z < 1 && p.x > 0 && p.x < width && p.y > 0 && p.y < height;
      p.button.style.visibility = p.on ? '' : 'hidden';
      p.button.style.transform = `translate(${(p.x - HALF).toFixed(1)}px, ${(p.y - HALF).toFixed(1)}px)`;
      if (p.on) taken.push([p.x - 9, p.y - 9, p.x + 9, p.y + 9, p]);
    }
    for (const p of this.list.toSorted((a, b) => b.best - a.best)) {
      if (!p.on) continue;
      const flip = p.x + 16 + p.wide > width - 6, x = flip ? p.x - 16 - p.wide : p.x + 16, y = p.y - 13;
      const free = p.best || x > 0 && !taken.some(([l, t, r, b, own]) => own !== p && x < r + ROOM && x + p.wide > l - ROOM && y < b + 2 && y + 26 > t - 2);
      p.button.classList.toggle('flip', flip);
      p.button.classList.toggle('plain', !free);
      if (free) taken.push([x, y, x + p.wide, y + 26, null]);
    }
  }
}
