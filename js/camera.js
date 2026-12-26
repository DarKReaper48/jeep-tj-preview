// The camera: a few views that ride along with the Jeep, each of which can be dragged around.
import * as THREE from 'three';
import { Crew } from './crew.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const wrap = (a) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));
const UP = new THREE.Vector3(0, 1, 0);
const FORWARD = new THREE.Quaternion().setFromAxisAngle(UP, Math.PI / 2); // camera -Z onto model -X

// yaw 0 looks the way the Jeep is going; `at` is the point looked at, in the model frame.
export const VIEWS = {
  chase: { label: 'Chase', at: [1.35, 0.95, 0], yaw: 0, pitch: 0.24, distance: 7.4, fov: 42, follow: true },
  front: { label: 'Front', at: [1.1, 0.85, 0], yaw: -2.62, pitch: 0.1, distance: 6.4, fov: 42 },
  axle: { label: 'Axle', at: [0.15, 0.5, 0], yaw: -2.85, pitch: 0.02, distance: 2.7, fov: 48 },
  driver: { label: 'Driver', fov: 66 },
  cinematic: { label: 'Cinematic', fov: 42 }, // cuts between shots by itself, see crew.js
  survey: { label: 'Survey', yaw: 0, pitch: 0.95, distance: 1, fov: 46 }, // from above, wide enough for a list of points, see survey()
  orbit: { label: 'Orbit', at: [1.3, 0.95, 0], yaw: -2.5, pitch: 0.16, distance: 6.6, fov: 38 },
};

export class CameraRig {
  /** `scout` is what the film crew of the Cinematic view needs to know about the place, see crew.js. */
  constructor(aspect, terrain, scout = {}) {
    this.camera = new THREE.PerspectiveCamera(42, aspect, 0.06, terrain.sight ?? 420);
    this.terrain = terrain;
    this.view = 'chase';
    this.look = { yaw: 0, pitch: 0, zoom: 1 };
    this.shift = new THREE.Vector3(); // panned or zoomed-to point, model frame
    this.shiftGoal = new THREE.Vector3();
    this.heading = 0;
    this.quiet = 0; // seconds since the last drag
    this.blend = 0;
    this.from = { offset: new THREE.Vector3(), turn: new THREE.Quaternion(), fov: 42 };
    this.base = new THREE.Vector3(); // where the Jeep is
    this.goal = { position: new THREE.Vector3(), turn: new THREE.Quaternion(), fov: 42 };
    this.anchor = new THREE.Vector3();
    this.inset = { top: 0, bottom: 0, right: 0 }; // what the controls cover, and where the picture has got to with that
    this.room = { ...this.inset };
    this.spread = 0; // 0..1, steps back to fit the exploded view
    this.still = false; // skip the glide between views
    this.crew = new Crew(terrain, scout);
    this.ride = { speed: 0, steer: 0, auto: false }; // how the Jeep is being driven, for the crew
    this.ear = new THREE.Matrix4(); // where the picture is heard from
  }

  set(view, look = {}) {
    // Out of photo mode the crew picks up the shot it left. Otherwise it starts a new one.
    if (view === 'cinematic' && this.view !== 'orbit') this.crew.restart();
    if (view !== this.view) {
      this.glide();
      this.sweep = view === 'survey' || this.view === 'survey'; // a long way, but never through the Jeep
    }
    this.view = view;
    this.look = { yaw: 0, pitch: 0, zoom: 1, ...look };
    this.shiftGoal.set(0, 0, 0);
  }

  /** Rise and step back until all these points of the world fit into the picture. */
  survey(points) {
    this.set('survey');
    this.points = points;
    this.fitted = '';
  }

  /** Where to look, and from how far, so that the points just fill what the controls leave free. */
  _fit() {
    const { width, height, inset, heading } = this, key = [width, height, inset.top, inset.bottom].map(Math.round).join();
    if (key === this.fitted) return;
    this.fitted = key;
    const v = VIEWS.survey, half = Math.tan((Math.min(84, v.fov * this.widen) * Math.PI) / 360);
    const up = half * (Math.max(0.4 * height, height - inset.top - inset.bottom - 50) / height), side = (half * Math.max(0.6 * width, width - 130)) / height; // pixels left for the dots and labels
    const back = new THREE.Vector3(Math.cos(heading) * Math.cos(v.pitch), Math.sin(v.pitch), -Math.sin(heading) * Math.cos(v.pitch));
    const right = new THREE.Vector3().crossVectors(UP, back).normalize(), over = new THREE.Vector3().crossVectors(back, right), p = new THREE.Vector3();
    const at = new THREE.Box3().setFromPoints(this.points).getCenter(new THREE.Vector3());
    let d = 0;
    for (let k = 0; k < 8; k++) {
      const seen = this.points.map((q) => [p.copy(q).sub(at).dot(right), p.dot(over), p.dot(back)]);
      d = Math.max(12, ...seen.map(([x, y, z]) => z + Math.max(Math.abs(x) / side, Math.abs(y) / up)));
      const middle = (i) => {
        const all = seen.map((s) => s[i] / (d - s[2]));
        return ((Math.min(...all) + Math.max(...all)) / 2) * d;
      };
      at.addScaledVector(right, middle(0)).addScaledVector(over, middle(1));
    }
    Object.assign(this, { middle: at, far: Math.min(110, d) });
  }

  /** Move smoothly from wherever the camera is now to wherever it should be next. */
  glide() {
    if (this.still) return;
    this.from.offset.copy(this.camera.position).sub(this.base);
    this.from.turn.copy(this.camera.quaternion);
    this.from.fov = this.camera.fov;
    this.blend = 1;
    this.leaving = true;
  }

  drag(dx, dy, height) {
    if (this.view === 'cinematic') return this.crew.turn((dx / height) * 3.4, (dy / height) * 2.4);
    const k = this.view === 'driver' ? 1.5 : 3.4;
    this.look.yaw -= (dx / height) * k;
    this.look.pitch += (dy / height) * k * 0.7;
    this.quiet = 0;
    if (this.view === 'driver') {
      this.look.yaw = clamp(this.look.yaw, -2.4, 2.4);
      this.look.pitch = clamp(this.look.pitch, -0.9, 1);
    } else {
      const base = VIEWS[this.view].pitch;
      this.look.pitch = clamp(this.look.pitch, -0.5 - base, 1.5 - base);
    }
  }

  zoom(factor) {
    if (this.view === 'cinematic') return this.crew.zoom(factor);
    const [lo, hi] = this.view === 'orbit' ? [0.12, 2.6] : [0.35, 2.6];
    this.look.zoom = clamp(this.look.zoom * factor, lo, hi);
    this.quiet = 0;
  }

  /** Slide sideways and up, in pixels. Only used while inspecting. */
  pan(dx, dy, height) {
    const d = this.distance * 2 * Math.tan((this.camera.fov * Math.PI) / 360) / height;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const move = right.multiplyScalar(-dx * d).addScaledVector(up, dy * d);
    move.applyAxisAngle(UP, -this.heading);
    this.shiftGoal.add(move).clampLength(0, 3.4);
    this.quiet = 0;
  }

  /** Into the free view of photo mode with the picture the crew has just now. */
  keep() {
    const { crew } = this, orbit = VIEWS.orbit, half = (fov) => Math.tan((fov * Math.PI) / 360);
    const back = crew.position.clone().sub(crew.target), d = Math.max(0.3, back.length()), fov = Math.min(84, orbit.fov * this.widen);
    this.set('orbit', {
      yaw: wrap(Math.atan2(-back.z, back.x) - this.heading - orbit.yaw), pitch: Math.asin(clamp(back.y / d, -1, 1)) - orbit.pitch,
      zoom: clamp((d * half(crew.fov)) / (orbit.distance * this.fit * half(fov)), 0.12, 2.6),
    });
    this.shiftGoal.copy(crew.target).sub(new THREE.Vector3(...orbit.at).applyMatrix4(crew.pose.matrix)).applyAxisAngle(UP, -this.heading).clampLength(0, 3.4);
    this.shift.copy(this.shiftGoal);
  }

  /** Look closely at a point given in the model frame. */
  closeUp(point, size) {
    this.glide();
    this.shiftGoal.set(point.x - VIEWS.orbit.at[0], point.y - VIEWS.orbit.at[1], point.z - VIEWS.orbit.at[2]).clampLength(0, 3.4);
    this.shift.copy(this.shiftGoal);
    this.look.zoom = clamp((size * 2.6 + 0.35) / VIEWS.orbit.distance, 0.12, 1.2);
  }

  get distance() {
    if (this.view === 'survey') return this.far * this.look.zoom;
    return (VIEWS[this.view].distance ?? 1) * this.look.zoom * this.fit * (1 + 0.85 * this.spread);
  }

  resize(width, height) {
    this.width = width;
    this.height = height;
    const aspect = (this.camera.aspect = width / height);
    // Tall screens step back and widen so the whole Jeep still fits.
    this.fit = aspect < 1.25 ? 1 + (1.25 - aspect) * 0.62 : 1;
    this.widen = aspect < 1 ? 1 + (1 - aspect) * 0.42 : 1;
  }

  /**
   * jeep: model-to-world matrix; eye: the driver's eye in the model frame;
   * moving: true while the Jeep is being driven.
   */
  update(dt, jeep, eye, moving) {
    const v = VIEWS[this.view], cam = this.camera, e = jeep.elements;
    const fx = -e[0], fz = -e[2];
    if (Math.hypot(fx, fz) > 0.35) {
      const now = Math.atan2(fz, -fx);
      this.heading = this.started ? this.heading + wrap(now - this.heading) * (1 - Math.exp(-dt * 4.5)) : now;
    }
    this.quiet += dt;
    this.shift.lerp(this.shiftGoal, 1 - Math.exp(-dt * 9));
    // Swing back behind the Jeep once it is moving and nobody is dragging.
    if (v.follow && moving && this.quiet > 1.6) {
      const k = 1 - Math.exp(-dt * 1.5);
      this.look.yaw -= wrap(this.look.yaw) * k;
      this.look.pitch -= this.look.pitch * k;
    }
    const goal = this.goal;
    this.base.set(e[12], e[13], e[14]);
    goal.fov = Math.min(84, v.fov * this.widen);
    if (this.view === 'cinematic') {
      const { crew } = this, free = Math.max(0.35 * this.height, this.height - this.room.top - this.room.bottom);
      if (!this.started) crew.restart();
      crew.still = this.still;
      if (crew.film(dt, jeep, this.ride, { width: this.width, height: this.height, free })) this.blend = 0;
      this.anchor.copy(crew.target);
      goal.position.copy(crew.position);
      goal.turn.setFromRotationMatrix(new THREE.Matrix4().lookAt(goal.position, crew.look, crew.up));
      goal.fov = crew.fov;
    } else if (this.view === 'driver') {
      goal.position.copy(eye).applyMatrix4(jeep);
      const body = new THREE.Quaternion().setFromRotationMatrix(jeep);
      const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.13 + this.look.pitch, -this.look.yaw, 0, 'YXZ'));
      goal.turn.copy(body).multiply(FORWARD).multiply(turn);
    } else {
      const at = new THREE.Vector3(), survey = this.view === 'survey';
      if (survey) {
        this._fit();
        at.copy(this.middle);
      } else {
        at.fromArray(v.at).applyMatrix4(jeep);
        at.add(this.shift.clone().applyAxisAngle(UP, this.heading));
        at.y += 0.35 * this.spread;
      }
      // Ride over bumps a little more smoothly than the Jeep does.
      if (!this.started || survey) this.anchor.copy(at);
      this.anchor.x = at.x;
      this.anchor.z = at.z;
      this.anchor.y += (at.y - this.anchor.y) * (1 - Math.exp(-dt * 14));
      if (Math.abs(this.anchor.y - at.y) > 0.6) this.anchor.y = at.y + Math.sign(this.anchor.y - at.y) * 0.6;
      const yaw = this.heading + v.yaw + this.look.yaw, pitch = v.pitch + this.look.pitch, d = this.distance;
      const back = new THREE.Vector3(Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.sin(yaw) * Math.cos(pitch));
      goal.position.copy(this.anchor).addScaledVector(back, d);
      if (this.terrain.steep) this._clear(goal.position, back, dt);
      // Stay above the ground.
      const { x, z } = goal.position, floor = (this.terrain.top?.(x, z) ?? this.terrain.heightAt(x, z)) + 0.22;
      if (floor > -20 || this.terrain.steep) goal.position.y = Math.max(goal.position.y, floor);
      goal.turn.setFromRotationMatrix(new THREE.Matrix4().lookAt(goal.position, this.anchor, UP));
    }
    const was = this.from.offset.clone().add(this.base);
    // From one side of the Jeep to another the way would lead through it, so that is a cut.
    if (this.leaving && !this.sweep && (was.distanceTo(goal.position) > 9 || was.clone().sub(this.anchor).angleTo(goal.position.clone().sub(this.anchor)) > 1)) this.blend = 0;
    this.leaving = false;
    this.blend = this.started ? Math.max(0, this.blend - dt / (this.sweep ? 1.1 : 0.75)) : 0;
    const k = this.blend * this.blend * (3 - 2 * this.blend);
    cam.position.copy(goal.position).lerp(was, k);
    cam.quaternion.copy(goal.turn).slerp(this.from.turn, k);
    cam.fov = goal.fov + (this.from.fov - goal.fov) * k;
    // Centre the picture in the space the controls leave free. They come and go in the Cinematic view and round a survey, and the picture follows gently.
    const { room } = this, k2 = (this.view === 'cinematic' || (this.sweep && this.blend)) && this.started ? 1 - Math.exp(-dt / 0.3) : 1;
    for (const side in room) room[side] += (this.inset[side] - room[side]) * k2;
    const lift = (room.bottom - room.top) / 2, aside = room.right / 2;
    if (this.view === 'driver') cam.clearViewOffset();
    else cam.setViewOffset(this.width, this.height, aside, lift, this.width, this.height);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this._listen();
    this.started = true;
  }

  /** The microphone is where the camera is, but the crew's stays near the Jeep, or every cut would jump in loudness. */
  _listen() {
    const { camera, ear, anchor } = this;
    ear.copy(camera.matrixWorldInverse);
    if (this.view !== 'cinematic') return;
    const d = camera.position.distanceTo(anchor), near = Math.min(d, 3.5 + 0.25 * d);
    ear.elements[14] += d - near;
  }

  /** Come closer when a canyon wall is in the way, and ease back out once it is not. */
  _clear(position, back, dt) {
    const d = this.distance, T = this.terrain, p = new THREE.Vector3();
    let free = 1;
    for (let k = 3; k <= 14; k++) {
      p.copy(this.anchor).addScaledVector(back, (d * k) / 14);
      const over = p.y + 0.1 * k * back.y - T.ground(p.x, p.z);
      if (over > -0.55 * (k / 14)) continue; // low ground only lifts the camera a little
      free = (k - 1) / 14;
      break;
    }
    free = Math.max(0.3, free);
    this.near = !this.started || free < (this.near ?? 1) ? free : this.near + (free - this.near) * (1 - Math.exp(-dt * 1.2));
    position.copy(this.anchor).addScaledVector(back, d * this.near);
  }

  /** Metres covered by one screen pixel at the Jeep. */
  pixelSize(scale) {
    const d = this.camera.position.distanceTo(this.anchor);
    return this.view === 'driver' ? 0.0005 : (Math.max(0.3, d - 1.6) * 2 * Math.tan((this.camera.fov * Math.PI) / 360)) / (this.height * scale);
  }

  /** Ray through a point on the page. */
  ray(x, y) {
    const c = new THREE.Raycaster();
    c.setFromCamera(new THREE.Vector2((x / this.width) * 2 - 1, 1 - (y / this.height) * 2), this.camera);
    return c.ray;
  }
}
