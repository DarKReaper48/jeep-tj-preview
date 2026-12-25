import { AMC, GROUPS, SLIDERS, STOCK, VOICES, readTune, unit } from './tuning.js';

const KEY = 'jeep.audio.tune.v1';
const $ = (id) => document.getElementById(id);

export class Tuner {
  constructor(sound, say) {
    this.sound = sound;
    this.say = say;
    this.panel = $('tuner');
    this.compare = false;
    this.values = { ...STOCK };
    try { this.values = readTune(localStorage.getItem(KEY)); } catch { /* Storage blocked. */ }
    this.groups = new Map();
    this.rows = new Map();
    for (const name of [...Object.keys(GROUPS), 'Clips']) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = name;
      button.addEventListener('click', () => this.select(name));
      this.groups.set(name, button);
      $('tuneTabs').append(button);
    }
    for (const spec of SLIDERS) this.slider(spec);
    this.voices = new Map(Object.entries(VOICES).map(([id, { label }]) => {
      const button = this.button(label, () => {
        this.values.voice = id;
        this.change();
        this.save();
      });
      $('voices').append(button);
      return [id, button];
    }));
    this.clips = new Map(Object.values(sound.clips.slots).map((slot) => [slot.id, this.clip(slot)]));
    $('clips').append(...[...this.clips.values()].map((c) => c.row));
    sound.clips.onChange = (slot) => this.clips.get(slot.id).sync();
    this.select('Engine');
    this.apply();
    $('tune').addEventListener('click', () => this.toggle());
    $('closeTune').addEventListener('click', () => this.toggle(false));
    $('compareTune').addEventListener('click', () => {
      this.compare = !this.compare;
      this.apply();
    });
    $('resetTune').addEventListener('click', () => {
      this.values = { ...STOCK };
      this.change();
      this.save();
    });
    for (const button of this.panel.querySelectorAll('[data-preview]')) {
      button.addEventListener('click', () => {
        const id = button.dataset.preview;
        sound.mechanics?.closePanel(id, id === 'hood' ? 1.42 : 1.86);
      });
    }
  }

  button(text, press) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.addEventListener('click', press);
    return button;
  }

  /** One sound that can be swapped for a recording: hear it, choose a file, set its level, or go back. */
  clip(slot) {
    const { clips } = this.sound, row = document.createElement('div'), name = document.createElement('span'), title = document.createElement('b');
    title.textContent = slot.label;
    const play = this.button('Play', () => clips.play(slot.id, this.sound.master, 0.6));
    const back = this.button('Undo', () => clips.drop(slot.id).catch((e) => this.say(e.message)));
    const choose = document.createElement('label'), file = document.createElement('input');
    choose.className = 'choose';
    choose.append('Choose file', file);
    file.type = 'file';
    file.accept = 'audio/*,video/mp4,video/webm';
    file.setAttribute('aria-label', `Choose a file for ${slot.label}`);
    file.addEventListener('change', () => {
      if (file.files[0]) clips.pick(slot.id, file.files[0]).catch((e) => this.say(e.message));
      file.value = '';
    });
    const gain = document.createElement('input');
    gain.type = 'range';
    gain.min = 0;
    gain.max = 200;
    gain.setAttribute('aria-label', `Level of ${slot.label}`);
    const fill = () => gain.style.setProperty('--fill', gain.value / 2 + '%');
    gain.addEventListener('input', () => {
      slot.gain = gain.value / 100;
      fill();
    });
    gain.addEventListener('change', () => clips.trimGain(slot.id, gain.value / 100));
    gain.addEventListener('pointerup', () => gain.blur());
    row.append(title, name, choose, play, back, gain);
    const sync = () => {
      name.textContent = slot.name ?? 'Built-in sound';
      play.hidden = gain.hidden = !slot.buffer;
      back.hidden = !slot.own;
      gain.value = Math.round(slot.gain * 100);
      fill();
    };
    sync();
    return { row, sync };
  }

  toggle(open = this.panel.hidden) {
    if (open && $('tune').disabled) return;
    if (!open && !this.panel.hidden) {
      if (this.panel.contains(document.activeElement)) $('tune').focus({ preventScroll: true });
      this.compare = false;
      this.apply();
    }
    this.panel.hidden = !open;
    $('tune').setAttribute('aria-expanded', open);
  }

  select(group) {
    for (const [name, button] of this.groups) button.setAttribute('aria-pressed', name === group);
    $('tuneRows').replaceChildren(...(GROUPS[group] ?? []).map(([key]) => this.rows.get(key).label));
    $('muffler').hidden = group !== 'Engine';
    $('clipList').hidden = group !== 'Clips';
    this.panel.querySelector('footer').hidden = group === 'Clips';
    $('audition').hidden = group !== 'Mechanical';
    $('cabinHint').hidden = group !== 'Cabin';
    this.panel.querySelector('.tuneBody').scrollTop = 0;
  }

  slider({ key, label: text, min, max, initial, unit }) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    const value = document.createElement('span');
    const scale = unit === '%' ? 100 : 1;
    const display = (v) => Math.round(v * scale);
    label.append(text, value, input);
    input.type = 'range';
    input.setAttribute('aria-label', text);
    input.min = display(min);
    input.max = display(max);
    input.step = unit === '%' ? 1 : 10;
    input.title = 'Double-click to reset';
    input.addEventListener('input', () => {
      this.values[key] = Number(input.value) / scale;
      this.change();
    });
    input.addEventListener('change', () => this.save());
    input.addEventListener('pointerup', () => input.blur());
    input.addEventListener('dblclick', () => {
      this.values[key] = initial;
      this.change();
      this.save();
    });
    this.rows.set(key, { label, sync: (v) => {
      const formatted = display(v) + (unit === '%' ? '%' : ' Hz');
      if (value.textContent === formatted) return;
      input.value = display(v);
      value.textContent = formatted;
      input.setAttribute('aria-valuetext', value.textContent);
      input.style.setProperty('--fill', (100 * (v - min)) / (max - min) + '%');
      label.classList.toggle('edited', v !== initial);
    } });
  }

  change() {
    this.compare = false;
    this.apply();
  }

  save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.values)); } catch { /* Session only. */ }
  }

  apply() {
    // Keep one object shared with the active audio graph. Comparing never
    // overwrites the user's settings, and moving a fader resumes their mix.
    Object.assign(this.sound.tune, this.compare ? STOCK : this.values);
    for (const [key, row] of this.rows) row.sync(this.values[key]);
    for (const [id, button] of this.voices) button.setAttribute('aria-pressed', id === this.values.voice);
    const stock = Object.keys(STOCK).every((key) => this.values[key] === STOCK[key]);
    $('resetTune').disabled = $('compareTune').disabled = stock;
    $('compareTune').setAttribute('aria-pressed', this.compare);
    $('compareTune').textContent = this.compare ? 'Hear my mix' : 'Hear stock';
  }

  update(now, motor) {
    if (this.panel.hidden || now < this.next) return;
    this.next = now + 100;
    $('rpmValue').textContent = Math.round(motor.rpm);
    $('loadValue').textContent = Math.round(100 * motor.load) + '%';
    $('rpmBar').style.transform = 'scaleX(' + unit(motor.rpm / AMC.redlineRpm) + ')';
    $('loadBar').style.transform = 'scaleX(' + unit(motor.load) + ')';
  }
}
