// Efectos exteriores vistos desde la cabina: bocanadas del RCS en las toberas de la nariz (según el empuje real
// de los propulsores) y estelas del túnel de pliegue durante el tránsito (ficción del motor, rotulada como tal).
import * as THREE from 'three';
import type { Simulation } from '../sim/simulation.ts';

const N = 420;

/** Toberas visibles desde el asiento (marco de la nave, origen en su centro): posición y dirección del escape. */
const NOZZLES = [
  { id: 'L', p: new THREE.Vector3(13.75, 1.83, 0.63), d: new THREE.Vector3(0.05, 1, -0.15) },    // escape a babor (cuádruple bajo la ventana lateral)
  { id: 'R', p: new THREE.Vector3(13.75, -1.83, 0.63), d: new THREE.Vector3(0.05, -1, -0.15) },  // escape a estribor
  { id: 'T', p: new THREE.Vector3(12.9, 0, 2.55), d: new THREE.Vector3(0.1, 0, 1) },            // escape hacia arriba (sobre la cabina)
  { id: 'FL', p: new THREE.Vector3(14.0, 1.62, 0.66), d: new THREE.Vector3(1, 0.12, 0) },         // escape hacia adelante
  { id: 'FR', p: new THREE.Vector3(14.0, -1.62, 0.66), d: new THREE.Vector3(1, -0.12, 0) },
];

export class ShipEffects {
  puffMat!: THREE.ShaderMaterial;
  /** Tamaño de las partículas en píxeles del búfer: sigue a la resolución de render (incluida la dinámica). */
  setPixelRatio(pr: number) { this.puffMat.uniforms.uScale.value = pr * 380; }
  group = new THREE.Group();
  private pos = new Float32Array(N * 3); private alpha = new Float32Array(N); private size = new Float32Array(N);
  private vel: THREE.Vector3[] = []; private life = new Float32Array(N); private maxLife = new Float32Array(N);
  private next = 0; private jit = new Float32Array(N); private acc: Record<string, number> = {};
  private puffs: THREE.Points;
  /** Densidad de partículas elegida en los ajustes (0 apagadas … 1 completas). */
  density = 1;
  private streaks: THREE.LineSegments; private streakPos: Float32Array; private streakState: { r: number; a: number; z: number; v: number }[] = [];

  constructor() {
    for (let i = 0; i < N; i++) this.vel.push(new THREE.Vector3());
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1));
    g.setAttribute('psize', new THREE.BufferAttribute(this.size, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uScale: { value: Math.min(2, window.devicePixelRatio || 1) * 380 } },
      vertexShader: `uniform float uScale; attribute float alpha; attribute float psize; varying float vA; void main(){ vA = alpha; vec4 mv = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*mv; gl_PointSize = psize * uScale / max(0.5, -mv.z); }`,
      fragmentShader: `varying float vA; void main(){ vec2 p = gl_PointCoord-0.5; float r = length(p)*2.0; float a = exp(-r*r*3.0) * vA; gl_FragColor = vec4(vec3(0.85,0.92,1.0)*a, a); }`,
    });
    this.puffs = new THREE.Points(g, mat);
    this.puffMat = mat;
    this.puffs.frustumCulled = false;
    this.group.add(this.puffs);
    // túnel de pliegue: estelas alrededor del eje de avance
    const S = 260;
    this.streakPos = new Float32Array(S * 6);
    for (let i = 0; i < S; i++) this.streakState.push({ r: 6 + Math.random() * 60, a: Math.random() * Math.PI * 2, z: Math.random() * 400, v: 250 + Math.random() * 350 });
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(this.streakPos, 3));
    this.streaks = new THREE.LineSegments(sg, new THREE.LineBasicMaterial({ color: 0xc8b8ff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.streaks.frustumCulled = false; this.streaks.visible = false;
    this.group.add(this.streaks);
  }

  update(sim: Simulation, dt: number, shipQ: THREE.Quaternion) {
    const act = sim.lastAct;
    const transit = sim.warp.phase === 'transit';
    // ── RCS: qué toberas de la nariz disparan según la fuerza y el par reales del RCS (marco de la nave) ──
    if (act && act.mdotRcs > 1e-6 && !sim.ship.docked && !transit) {
      const f = act.forceBody, t = act.torqueRcs;
      const fire: Record<string, number> = {
        L: Math.max(0, -f.y / 900, -t.z / 1500), R: Math.max(0, f.y / 900, t.z / 1500),
        T: Math.max(0, -f.z / 900, t.y / 1500), FL: Math.max(0, -f.x / 1400), FR: Math.max(0, -f.x / 1400),
      };
      for (const nz of NOZZLES) {
        const k = Math.min(1, fire[nz.id]);
        if (k <= 0.02) continue;
        this.acc[nz.id] = (this.acc[nz.id] ?? 0) + dt * 260 * k * this.density;
        while (this.acc[nz.id] >= 1) { this.acc[nz.id] -= 1; this.spawn(nz.p, nz.d, shipQ); }
      }
    }
    // ── partículas ──
    for (let i = 0; i < N; i++) {
      if (this.life[i] <= 0) { this.alpha[i] = 0; continue; }
      this.life[i] -= dt;
      const v = this.vel[i];
      this.pos[i * 3] += v.x * dt; this.pos[i * 3 + 1] += v.y * dt; this.pos[i * 3 + 2] += v.z * dt;
      const u = 1 - this.life[i] / this.maxLife[i];
      this.alpha[i] = Math.max(0, 0.62 * (1 - u) * (1 - u) * this.jit[i]);
      this.size[i] = (0.04 + 0.5 * u) * (0.7 + 0.6 * this.jit[i]);
    }
    const ga = this.puffs.geometry.attributes;
    (ga.position as THREE.BufferAttribute).needsUpdate = true; (ga.alpha as THREE.BufferAttribute).needsUpdate = true; (ga.psize as THREE.BufferAttribute).needsUpdate = true;
    // ── túnel de pliegue: estelas que corren hacia atrás a lo largo del eje de avance ──
    this.streaks.visible = transit && this.density > 0;
    this.streaks.geometry.setDrawRange(0, Math.round(this.streakState.length * this.density) * 2);
    if (transit) {
      const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(shipQ), up = new THREE.Vector3(0, 0, 1).applyQuaternion(shipQ);
      const side = new THREE.Vector3().crossVectors(up, fwd);
      const prog = sim.warp.transit ? Math.min(1, (sim.t - sim.warp.transit.tStart) / 30) : 1;
      this.streakState.forEach((st, i) => {
        st.z -= st.v * dt * (0.4 + prog);
        if (st.z < -60) { st.z = 400; st.a = Math.random() * Math.PI * 2; st.r = 6 + Math.random() * 60; }
        const len = 6 + 40 * prog;
        const c = Math.cos(st.a) * st.r, s = Math.sin(st.a) * st.r;
        const p0 = fwd.clone().multiplyScalar(st.z).addScaledVector(side, c).addScaledVector(up, s);
        const p1 = p0.clone().addScaledVector(fwd, len);
        this.streakPos.set([p0.x, p0.y, p0.z, p1.x, p1.y, p1.z], i * 6);
      });
      (this.streaks.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  private spawn(local: THREE.Vector3, dir: THREE.Vector3, q: THREE.Quaternion) {
    const i = this.next; this.next = (this.next + 1) % N;
    const p = local.clone().applyQuaternion(q);
    this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
    const d = dir.clone().normalize().multiplyScalar(5 + Math.random() * 4).add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(3.5));
    this.vel[i].copy(d.applyQuaternion(q));
    this.maxLife[i] = this.life[i] = 0.22 + Math.random() * 0.22;
    this.jit[i] = 0.6 + Math.random() * 0.4;
  }
}
