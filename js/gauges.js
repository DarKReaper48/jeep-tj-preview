// The dash strip: speed, and an inclinometer whose little Jeeps are drawn from the model.
import * as THREE from 'three';

const DEG = 180 / Math.PI;

export class Gauges {
  constructor(root) {
    this.root = root;
    this.el = Object.fromEntries([...root.querySelectorAll('[data-g]')].map((e) => [e.dataset.g, e]));
    this.clock = 1;
    this.shown = {};
  }

  /** Photograph the Jeep from behind and from the side to make the inclinometer shapes. */
  portraits(renderer, jeep, rest) {
    const keep = { matrix: jeep.object.matrix.clone(), target: renderer.getRenderTarget(), alpha: renderer.getClearAlpha(), colour: renderer.getClearColor(new THREE.Color()), shadows: renderer.shadowMap.autoUpdate };
    const off = [];
    jeep.pose(rest);
    jeep.object.matrix.identity();
    for (const p of jeep.pieces) {
      if (p.assembly === '07 Interior') off.push(p.node);
      for (const m of p.meshes) if (m.material.transparent) off.push(m);
    }
    const were = off.map((o) => o.visible);
    off.forEach((o) => (o.visible = false));
    // Only the outline matters, so everything is drawn in one plain colour.
    const stage = new THREE.Scene(), parent = jeep.object.parent;
    stage.overrideMaterial = new THREE.MeshBasicMaterial();
    stage.add(jeep.object);
    jeep.object.updateMatrixWorld(true);
    renderer.shadowMap.autoUpdate = false;
    renderer.setClearColor(0, 0);
    const c = jeep.box.getCenter(new THREE.Vector3()), s = jeep.box.getSize(new THREE.Vector3());
    const shoot = (name, from, wide, high) => {
      const W = 360, H = Math.round((W * high) / wide);
      const target = new THREE.WebGLRenderTarget(W, H, { samples: 4 });
      const cam = new THREE.OrthographicCamera(-wide / 2, wide / 2, high / 2, -high / 2, 0.1, 20);
      cam.position.copy(c).addScaledVector(from, 8);
      cam.lookAt(c);
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(stage, cam);
      const px = new Uint8Array(W * H * 4);
      renderer.readRenderTargetPixels(target, 0, 0, W, H, px);
      target.dispose();
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const g = canvas.getContext('2d'), image = g.createImageData(W, H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) image.data[(y * W + x) * 4 + 3] = px[((H - 1 - y) * W + x) * 4 + 3];
      g.putImageData(image, 0, 0);
      this.root.style.setProperty(`--${name}`, `url(${canvas.toDataURL()})`);
      this.root.style.setProperty(`--${name}-ratio`, `${W} / ${H}`);
    };
    shoot('rear', new THREE.Vector3(1, 0, 0), s.z * 1.04, s.y * 1.03);
    shoot('side', new THREE.Vector3(0, 0, 1), s.x * 1.02, s.y * 1.03);
    off.forEach((o, i) => (o.visible = were[i]));
    renderer.setRenderTarget(keep.target);
    renderer.setClearColor(keep.colour, keep.alpha);
    renderer.shadowMap.autoUpdate = keep.shadows;
    parent?.add(jeep.object);
    stage.overrideMaterial.dispose();
    jeep.object.matrix.copy(keep.matrix);
    jeep.object.updateMatrixWorld(true);
  }

  update(dt, sim) {
    const { pitch, roll } = sim.attitude;
    const turn = (name, deg) => {
      const v = deg.toFixed(1);
      if (this.shown[name] === v) return;
      this.shown[name] = v;
      this.el[name].style.transform = `rotate(${v}deg)`;
    };
    turn('rollShape', -roll * DEG);
    turn('pitchShape', pitch * DEG);
    turn('frontAxle', -sim.front.roll * DEG);
    turn('rearAxle', -sim.rear.roll * DEG);
    this.clock += dt;
    if (this.clock < 0.1) return;
    this.clock = 0;
    const text = (name, v, warn = false) => {
      const el = this.el[name];
      if (this.shown[name] !== v) el.textContent = this.shown[name] = v;
      el.classList.toggle('warn', warn);
    };
    const whole = (v) => `${Math.round(Math.abs(v * DEG))}°`;
    text('speed', String(Math.round(Math.abs(sim.speed) * 3.6)));
    text('roll', whole(roll), Math.abs(roll) > 0.55);
    text('pitch', whole(pitch), Math.abs(pitch) > 0.6);
    text('frontFlex', whole(sim.front.roll));
    text('rearFlex', whole(sim.rear.roll));
  }
}
