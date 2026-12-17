import * as THREE from 'three';
import { createNeuralHeart } from './heart.js';

export class HeartbeatScene {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({canvas, antialias:true, alpha:true});
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    this.renderer.setClearColor(0x080e12, 0);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.5;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 1, .1, 100);
    this.camera.position.set(0, 1, 22);
    this.camera.lookAt(0, .5, 0);
    this.scene.add(new THREE.HemisphereLight(0xc1e9ee, 0x24101e, 2));
    const key = new THREE.DirectionalLight(0xffc4c1, 4); key.position.set(-4, 6, 8); this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x63d8eb, 3); rim.position.set(5, 2, -2); this.scene.add(rim);
    this.heart = createNeuralHeart(); this.scene.add(this.heart.root);
    this.epoch = performance.now(); this.engaged = 0; this.target = 0; this.idle = 0; this.kick = 0;
    this.last = performance.now(); this.onFrame = null;
    this.resize = () => {
      const area = document.getElementById('center-hud').getBoundingClientRect();
      canvas.parentElement.style.cssText = `left:${area.left}px;top:${area.top}px;width:${area.width}px;height:${area.height}px;`;
      this.renderer.setSize(area.width, area.height);
      this.camera.aspect = area.width / area.height; this.camera.updateProjectionMatrix();
    };
    new ResizeObserver(this.resize).observe(document.getElementById('center-hud'));
    window.addEventListener('resize', this.resize); this.resize();
    this.renderer.setAnimationLoop(() => {
      const now = performance.now(), dt = Math.min((now - this.last) / 1000, .1); this.last = now;
      this.engaged += (this.target - this.engaged) * dt * 3;
      this.kick *= Math.exp(-dt * 4);
      const seconds = (now - this.epoch) / 1000;
      const beat = this.heart.update(seconds, this.engaged, this.idle, this.kick);
      this.renderer.render(this.scene, this.camera);
      // Lets DOM layers (title, ECG) ride the exact same beat as the organ.
      this.onFrame?.({ seconds, beat, engaged: this.engaged, kick: this.kick, dt });
    });
  }
  setIdleRatio(r) { this.idle = Math.min(1, Math.max(0,r)); }
  setEngaged(on) { this.target = on ? 1 : 0; if(on) this.epoch = performance.now(); }
  setCadence() {}
  pulse(strength=1) { this.kick = strength; }
  glitchBurst() {}
}
