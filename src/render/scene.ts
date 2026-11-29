// Ventana de la cabina (Three.js). Muestra lo que la LUZ permite ver: cuerpos visibles por su magnitud aparente
// o tamaño angular, en su posición retardada. Etiquetas y marcadores salen del modelo (HUD), no de acá.
import * as THREE from 'three';
import { PERF } from './perf.ts';
import { ROOMS } from './roomSpecs.ts';
import type { RoomSpec } from './roomSpecs.ts';
import type { StationRoom } from './stationRoom.ts';
import { STATIONS } from '../universe/stations.ts';
import { PORT_Z } from './station.ts';
import type { Simulation } from '../sim/simulation.ts';
import type { Vec3 } from '../core/vec3.ts';
import { sub, len, norm, scale, v3, add, cross } from '../core/vec3.ts';
import { qRotate } from '../core/quat.ts';
import type { BodyDef } from '../universe/system.ts';
import { stellarFromSpectral, blackbodyRGB, absMag } from '../universe/stellar.ts';
import { retardedState, reflectedFlux, appMag } from '../sensors/instruments.ts';
import { SHIP } from '../ship/config.ts';
import { hashSeed, Rng } from '../core/rng.ts';
import type { Cockpit } from './cockpit/cockpit.ts';
import { COCKPIT_LAYER } from './cockpit/cockpit.ts';
const AMB_DAY = new THREE.Color(0x26303f), AMB_NIGHT = new THREE.Color(0x3a0c08);
import { ShipEffects } from './effects.ts';
import { buildShipExterior, GLASS_LAYER } from './exterior.ts';
import { buildAlbatrosExterior } from './albatros.ts';
import { buildStationModel } from './station.ts';
import { buildDepotModel } from './depot.ts';
import { buildPlanet, shineColor } from './planets.ts';
import { buildStar } from './stars.ts';
import { WarpTunnel } from './warpTunnel.ts';
import { transitProgress } from '../ship/warp.ts';
import type { StarVisual } from './stars.ts';
import type { PlanetVisual } from './planets.ts';
import type { StationModel } from './station.ts';
import { stationOps, thrustLevel } from '../sim/stationOps.ts';
import type { ShipExterior } from './exterior.ts';

const NEAR_LIMIT = 2e4;      // m: hasta acá, escala real
const COMPRESS = 2e4;        // posición comprimida: r' = NEAR·(1 + ln(r/NEAR))

function compress(d: number) { return d <= NEAR_LIMIT ? d : COMPRESS * (1 + Math.log(d / COMPRESS)); }

export class CockpitScene {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  external = false;
  extYaw = 2.5; extPitch = 0.3; extDist = 52;
  /** Punto de la nave (marco propio) alrededor del cual orbita la cámara externa (doble clic sobre una parte). */
  extTarget = new THREE.Vector3();
  // valores suavizados que sigue la cámara (los de arriba son los pedidos por el ratón)
  private extS = { yaw: 2.5, pitch: 0.3, dist: 52, target: new THREE.Vector3() };
  private extRay = new THREE.Raycaster();
  fovDeg = 66;
  /** Campo visual de cabina: 66° vertical; en ventanas angostas se abre para conservar ≥ 64° horizontales. */
  baseFov = 66;
  private stars: THREE.Points | null = null;
  private starsSys = '';
  private bodies = new Map<string, THREE.Object3D>();
  private shipMesh: THREE.Group;
  private exterior: ShipExterior;
  /** Un modelo exterior por nave (se arma la primera vez que hace falta). */
  private exteriors = new Map<string, ShipExterior>();
  private exteriorModel = 'golondrina';
  private sunLight = new THREE.DirectionalLight(0xffffff, 2.2);
  private ambient = new THREE.AmbientLight(0x223040, 0.18);
  private starGlow: THREE.Sprite;
  private starVis = new Map<string, StarVisual>();
  private tunnel = new WarpTunnel();
  private plume: THREE.Mesh | null = null;
  private sky: THREE.Mesh;
  private fx = new ShipEffects();
  private sunHalo: THREE.Sprite;
  cockpit: Cockpit;
  private planetShine = new THREE.DirectionalLight(0xffffff, 0);
  private interiorAmbient = new THREE.AmbientLight(0x26303f, 0.09);

  /** Escala de resolución de render (1 = nativa hasta 2× de densidad; > 1 sobremuestreo). */
  renderScale = 1;
  /** Resolución dinámica: escala adicional (0,5…1) sobre la elegida, regulada por el tiempo real de GPU de cada cuadro
   *  para sostener la meta de cuadros por segundo. */
  dynRes = true; dynScale = 1; targetFps = 60;
  /** Piso de la resolución dinámica (elegido en Ajustes): nunca baja de esta escala. */
  dynMin = 0.5;
  /** Aviso a quien depende del tamaño del búfer (la cabina usa su alto para el grosor de las líneas del HUD). */
  onResize: () => void = () => {};
  private basePR = 1;
  private gpuExt: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null | undefined = undefined;
  private gpuPending: WebGLQuery[] = []; private gpuActive: WebGLQuery | null = null; private gpuSamples: number[] = [];
  private dynHold = 0; private dynFrameMs: number[] = []; private dynNoDown = 0; private dynSettle = false; private scalePending = false;
  /** Escala que ya se probó y no se sostuvo: no se vuelve a intentar hasta dynCeilUntil (evita el sube y baja). */
  private dynCeil = 2; private dynCeilUntil = 0; private dynLastUp = -1e9; private dynCeilWait = 30;
  private dynProbe: { prev: number; dtBefore: number } | null = null;
  /** Factor del campo visual de base elegido en los ajustes. */
  fovScale = 1;
  /** Halo amplio alrededor de la estrella (resplandor en el ojo y el cristal). */
  glow = true;
  private vw = 1; private vh = 1;
  /** Exposición elegida en los ajustes; la adaptación ocular la modula. */
  private userExposure = 1;
  /** Adaptación ocular (0 oscuridad … ~1,5 sol en la vista): rápida al encandilarse, lenta al volver a la oscuridad. */
  adapt = 0.3;
  // entorno para los reflejos del exterior (cielo, planetas, estrella): se regenera cada pocos segundos en la vista V
  private pmrem: THREE.PMREMGenerator | null = null;
  /** Sala de mando visible (para el puntero y la consola), o null. */
  currentRoom: StationRoom | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private envT = -1e9;
  private roomSpec: RoomSpec | null = null;
  /** Constructor de las salas: módulo aparte, cargado al empezar el primer paso por la escotilla. */
  private buildRoom: ((id: string) => StationRoom) | null = null;
  private roomLoad: Promise<void> | null = null;
  private loadRooms() { this.roomLoad ??= import('./stationRoom.ts').then(m => { this.buildRoom = m.buildStationRoom; }); return this.roomLoad; }
  // ── sala de mando de la estación y paso por la escotilla ──
  /** Estación en cuya sala de mando está el piloto (null: en la cabina de la nave). */
  stationView: string | null = null;
  private rooms = new Map<string, StationRoom>();
  /** Paso entre la cabina y la sala: fundido, recorrido por el túnel de acople y fundido (tiempo real, s). */
  transfer: { t0: number; id: string; toStation: boolean } | null = null;
  /** Negro del fundido (0…1) y rótulo del paso, para la capa de la interfaz. */
  transferFade = 0;
  transferLabel = '';
  private stObj = new THREE.Object3D();
  /** Empieza el paso a la sala de mando de la estación id (o de vuelta a la cabina). */
  beginTransfer(id: string, toStation: boolean) {
    if (this.transfer || !ROOMS[id]) return;
    void this.loadRooms();
    this.transfer = { t0: performance.now() / 1000, id, toStation };
    this.transferLabel = toStation ? `Por la escotilla hacia ${STATIONS[id]?.name ?? 'la estación'}…` : 'De vuelta a la cabina de la Golondrina…';
  }
  /** Posición (escena) y orientación de una estación: la misma que la de su modelo (+Z = eje del puerto). */
  private stationPose(sim: Simulation, id: string) {
    const d = STATIONS[id], sys = sim.u.sys(d.systemId);
    const pos = this.toScene(sub(sys.posOf(id, sim.t), sim.ship.r)), ax = sim.portAxis(sim.t, id);
    const o = this.stObj; o.position.copy(pos); o.up.set(0, 0, 1); o.lookAt(pos.x + ax.x, pos.y + ax.y, pos.z + ax.z);
    return { pos, q: o.quaternion.clone() };
  }
  private envPos: { x: number; y: number; z: number } | null = null;
  private envSys = '';
  private envSun: THREE.Vector3 | null = null;
  /** Distancia al cuerpo (no estrella) visible más cercano en este cuadro: escala de lo que cambia el entorno al moverse. */
  private nearBodyD = Infinity;
  private shadowCasters: THREE.Object3D[] | null = null;
  private shadowKey: number[] = [];
  private shadowCur: number[] = [];
  /** Dirección a la estrella (mundo) en el cuadro actual; null en tránsito o en eclipse. */
  private sunWorld: THREE.Vector3 | null = null;
  /** Modelos de las estaciones (Umbral, Selene), creados la primera vez que se ven. */
  private stations = new Map<string, StationModel>();
  /** Planetas y lunas procedurales (sombreador por píxel). */
  private planetVis = new Map<string, PlanetVisual>();
  /** Destello de lente de la cámara externa (fantasmas a lo largo de la línea sol → centro). */
  private flare: { s: THREE.Sprite; t: number; size: number; a: number }[] = [];
  private flareRay = new THREE.Raycaster();
  /** Objetos de la cabina que no se dibujan al verla desde afuera (espejos, manchas del vidrio, HUD, polvo). */
  private interiorHide: THREE.Object3D[] | null = null;
  private interiorMats: THREE.Material[] | null = null;
  private glassMask: THREE.MeshBasicMaterial | null = null;
  /** Prepasada de profundidad de la cabina (sólo piezas opacas) y la lista de lo que no debe tapar en ella. */
  private prepassMat = new THREE.MeshBasicMaterial({ colorWrite: false });
  private prepassHide: THREE.Object3D[] = [];
  private prepassWas: boolean[] = [];
  /** Diámetro en píxeles del planeta o luna más grande en pantalla (la prepasada sólo conviene si es grande). */
  private bigBodyPx = 0;
  private frameNo = 0;
  private shadowDirty = true;
  /** Velocidad angular de la nave (rad/s): si gira, las sombras se recalculan en cada cuadro. */
  private shipSpin = 0;
  private bounceK = 0; private tmpBounce = new THREE.Color();
  private glassMeshes: THREE.Mesh[] | null = null;
  private frustum = new THREE.Frustum(); private projView = new THREE.Matrix4(); private frustumFrame = -1;
  private tmpBoxV = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement, cockpit: Cockpit, opts: { antialias?: boolean } = {}) {
    // en desarrollo se conserva el búfer para poder capturar la imagen aunque la pestaña esté oculta
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: opts.antialias ?? true, logarithmicDepthBuffer: true, preserveDrawingBuffer: import.meta.env.DEV, stencil: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    // exposición fija y mapeo tonal: el exterior y la cabina comparten luz; las pantallas no se mapean (legibles siempre)
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.autoClear = false;
    this.camera = new THREE.PerspectiveCamera(this.fovDeg, 1, 0.02, 1e9);
    this.camera.up.set(0, 0, 1);
    this.cockpit = cockpit;
    // pantallas de la cabina: sólo se actualizan las que están en el cuadro (y ninguna con la cámara exterior lejos,
    // donde detrás del vidrio tintado ocupan unos pocos píxeles)
    cockpit.screenVisible = (m) => {
      if (this.external && Math.max(this.extS.dist, this.extDist) > 25) return false;
      if (this.frustumFrame !== this.frameNo) {
        this.frustumFrame = this.frameNo;
        this.frustum.setFromProjectionMatrix(this.projView.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse));
      }
      return this.frustum.intersectsObject(m);
    };
    // el sol ilumina el exterior y proyecta las sombras de los marcos sobre la cabina
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    const sc = this.sunLight.shadow.camera as THREE.OrthographicCamera;
    sc.left = -1.6; sc.right = 1.6; sc.top = 1.6; sc.bottom = -1.6; sc.near = 0.1; sc.far = 8;
    sc.layers.set(COCKPIT_LAYER);
    this.sunLight.shadow.bias = -0.0004; this.sunLight.shadow.normalBias = 0.01;
    for (const l of [this.sunLight, this.ambient, this.planetShine]) { l.layers.enable(0); l.layers.enable(COCKPIT_LAYER); l.layers.enable(GLASS_LAYER); }
    this.interiorAmbient.layers.set(COCKPIT_LAYER);
    this.scene.add(this.sunLight, this.sunLight.target, this.ambient, this.planetShine, this.planetShine.target, this.interiorAmbient);
    this.scene.add(cockpit.rig, cockpit.hud.group);
    this.starGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.scene.add(this.starGlow);
    this.sunHalo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: 0xffffff, transparent: true, opacity: 0.25, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.scene.add(this.sunHalo);
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(4e8, 64, 32), new THREE.MeshBasicMaterial({ map: milkyWayTexture(), side: THREE.BackSide, depthWrite: false, depthTest: false, toneMapped: false }));
    // opaca y con renderOrder bajo: se dibuja primero, y el sol, los planetas y la estación quedan encima
    this.sky.rotation.x = Math.PI / 2;
    this.sky.renderOrder = -20;
    this.sky.frustumCulled = false;
    this.scene.add(this.sky);
    this.scene.add(this.fx.group);
    this.scene.add(this.tunnel.group);
    this.exterior = buildShipExterior();
    this.exteriors.set('golondrina', this.exterior);
    this.shipMesh = this.exterior.group;
    this.scene.add(this.shipMesh);
    this.scene.add(this.exterior.jets);
  }

  /** Distancia inicial de la cámara externa (la Albatros mide 72 m y despliega 94 m de radiadores). */
  get extHome() { return this.exteriorModel === 'albatros' ? 120 : 52; }

  /** Cambia el modelo exterior al de la nave elegida (y olvida lo que dependía del anterior). */
  private useExterior(model: string) {
    if (model === this.exteriorModel) return;
    const ext = this.exteriors.get(model) ?? (model === 'albatros' ? buildAlbatrosExterior() : buildShipExterior());
    this.exteriors.set(model, ext);
    this.scene.remove(this.shipMesh, this.exterior.jets);
    const oldHome = this.extHome;
    this.exteriorModel = model;
    if (this.extDist === oldHome) this.extDist = this.extHome;   // la cámara sin tocar: el encuadre de la nave nueva
    this.exterior = ext; this.shipMesh = ext.group;
    this.scene.add(this.shipMesh, ext.jets);
    this.glassMeshes = null; this.shadowCasters = null; this.shadowDirty = true;
    if (this.envRT) ext.setEnv(this.envRT.texture, 1);
  }

  /** Activa o apaga la resolución dinámica, fija la meta (el límite de cuadros elegido, o 60) y el piso de la escala. */
  setDynamic(on: boolean, targetFps: number, minScale = 0.5) {
    this.dynRes = on; this.targetFps = Math.max(20, targetFps);
    this.dynMin = Math.min(1, Math.max(0.5, minScale));
    if (!on && this.dynScale !== 1) this.applyScale(1);
    else if (on && this.dynScale < this.dynMin) { this.applyScale(this.dynMin); this.dynCeil = 2; }   // subir el piso sube la imagen ya
  }
  /** Cambia la escala; el lienzo se redimensiona al principio del cuadro siguiente, antes de dibujar. Redimensionar un
   *  lienzo lo borra: hacerlo después de dibujar dejaba ese cuadro en negro (un parpadeo cada vez que cambiaba). */
  private applyScale(s: number) {
    this.dynScale = s;
    this.scalePending = true;
  }
  private commitScale() {
    if (!this.scalePending) return;
    this.scalePending = false;
    if (PERF.viewportScale) {
      // el lienzo no cambia: sólo la escala efectiva (viewport, tamaño de los puntos, alto en px de la cabina)
      if (this.renderer.getPixelRatio() !== this.basePR) { this.renderer.setPixelRatio(this.basePR); this.renderer.setSize(this.vw, this.vh, false); }
      this.vpScale = this.dynScale;
      this.pointScale();
      this.onResize();
      return;
    }
    this.vpScale = 1;
    this.renderer.setPixelRatio(this.basePR * this.dynScale);
    this.resize(this.vw, this.vh);
  }
  /** Escala efectiva de la imagen dentro del búfer (resolución dinámica por viewport; 1 = búfer completo). */
  private vpScale = 1;
  private upTex: THREE.FramebufferTexture | null = null;
  private upScene: THREE.Scene | null = null;
  private upCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private upMat: THREE.ShaderMaterial | null = null;
  private tmpV2 = new THREE.Vector2();
  /** Estrellas y partículas: tamaño en píxeles del búfer, proporcional a la resolución efectiva. */
  private pointScale() {
    const pr = this.renderer.getPixelRatio() * this.vpScale;
    if (this.stars) (this.stars.material as THREE.ShaderMaterial).uniforms.uScale.value = pr;
    this.fx.setPixelRatio(pr);
    this.tunnel.setPixelRatio(pr);
  }
  /**
   * Estira la imagen dibujada en el rectángulo reducido (abajo a la izquierda del búfer) a toda la pantalla: copia de la
   * zona (con MSAA el navegador la resuelve al leerla) y un cuadro de pantalla completa con filtro bilineal, como hacía
   * el navegador al estirar un lienzo chico. Los colores ya están mapeados: se copian tal cual.
   */
  private upscale() {
    const r = this.renderer, buf = r.getDrawingBufferSize(this.tmpV2);
    const w = Math.max(1, Math.round(buf.x * this.vpScale)), h = Math.max(1, Math.round(buf.y * this.vpScale));
    if (!this.upTex || this.upTex.image.width !== w || this.upTex.image.height !== h) {
      this.upTex?.dispose();
      this.upTex = new THREE.FramebufferTexture(w, h);
      this.upTex.minFilter = THREE.LinearFilter; this.upTex.magFilter = THREE.LinearFilter;
      if (!this.upMat) {
        this.upMat = new THREE.ShaderMaterial({
          uniforms: { uTex: { value: null } }, depthTest: false, depthWrite: false, toneMapped: false,
          vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
          fragmentShader: 'uniform sampler2D uTex; varying vec2 vUv; void main(){ gl_FragColor = texture2D(uTex, vUv); }',
        });
        this.upScene = new THREE.Scene();
        const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.upMat); q.frustumCulled = false; this.upScene.add(q);
      }
      this.upMat.uniforms.uTex.value = this.upTex;
    }
    r.copyFramebufferToTexture(this.upTex, null);
    r.setViewport(0, 0, this.vw, this.vh);
    const auto = r.autoClear; r.autoClear = false;
    r.render(this.upScene!, this.upCam);
    r.autoClear = auto;
  }

  resize(w: number, h: number) {
    this.vw = w; this.vh = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    const wasBase = Math.abs(this.fovDeg - this.baseFov) < 0.01;
    this.baseFov = Math.min(110, Math.max(40, Math.min(88, Math.max(66, 2 * Math.atan(Math.tan(32 * Math.PI / 180) / (w / h)) * 180 / Math.PI)) * this.fovScale));
    if (wasBase) this.fovDeg = this.baseFov;
    this.camera.updateProjectionMatrix();
    this.pointScale();
    this.onResize();
  }

  /**
   * Contacto del modelo más cercano a un punto de la pantalla (px desde la esquina del lienzo), a menos de ~30 px.
   * Sirve para elegir el objetivo con un clic sobre el cielo (cabina o vista externa).
   */
  pickContact(sim: Simulation, px: number, py: number, w: number, h: number): string | null {
    const est = sim.shipEst();
    const fwd = new THREE.Vector3();
    this.camera.getWorldDirection(fwd);
    const pr = new THREE.Vector3();
    let best: string | null = null, bestD = 30;
    for (const { tr } of sim.targetCandidates()) {
      const p = tr.id === sim.targetId && sim.navCtx?.target ? null : sim.kb.predict(tr.id, sim.t);
      const rel = p ? sub(p.r, est.r) : sim.navCtx?.target?.rRel;
      if (!rel || len(rel) < 1) continue;
      const d = norm(rel);
      if (d.x * fwd.x + d.y * fwd.y + d.z * fwd.z < 0.05) continue;
      pr.set(this.camera.position.x + d.x * 1000, this.camera.position.y + d.y * 1000, this.camera.position.z + d.z * 1000).project(this.camera);
      const sx = (pr.x + 1) * 0.5 * w, sy = (1 - pr.y) * 0.5 * h;
      const dist = Math.hypot(sx - px, sy - py);
      if (dist < bestD) { bestD = dist; best = tr.id; }
    }
    return best;
  }

  /** Doble clic en la vista externa: el punto de la nave bajo el puntero (marco propio) o null. */
  pickShip(ndcX: number, ndcY: number): THREE.Vector3 | null {
    this.extRay.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    this.extRay.layers.set(0);
    const hit = this.extRay.intersectObject(this.shipMesh, true).find(h => (h.object as THREE.Mesh).isMesh && h.object.visible);
    return hit ? this.shipMesh.worldToLocal(hit.point.clone()) : null;
  }

  /** Tamaño real del búfer de render (px). */
  bufferSize() { const v = this.renderer.getDrawingBufferSize(new THREE.Vector2()); return { w: Math.round(v.x * this.vpScale), h: Math.round(v.y * this.vpScale) }; }

  /** Ajustes gráficos (se aplican en caliente, salvo el suavizado MSAA que exige recrear el contexto). */
  setGraphics(o: { renderScale: number; shadows: number; exposure: number; glow: boolean; fovScale: number; particles: number }) {
    this.renderScale = o.renderScale;
    this.basePR = Math.min(2.5, Math.min(2, window.devicePixelRatio) * o.renderScale);
    this.renderer.setPixelRatio(PERF.viewportScale ? this.basePR : this.basePR * this.dynScale);
    this.pointScale();
    const sl = this.sunLight, want = o.shadows > 0;
    sl.castShadow = want;
    if (want && sl.shadow.mapSize.x !== o.shadows) { sl.shadow.mapSize.set(o.shadows, o.shadows); sl.shadow.map?.dispose(); sl.shadow.map = null; }
    this.userExposure = o.exposure;
    this.glow = o.glow;
    this.fx.density = o.particles;
    this.tunnel.density = o.particles;
    this.fovScale = o.fovScale;
    this.resize(this.vw, this.vh);
  }

  /** Vector relativo a la nave → posición de escena (comprimida). */
  toScene(rel: Vec3): THREE.Vector3 {
    const d = len(rel);
    if (d < 1e-9) return new THREE.Vector3();
    const k = compress(d) / d;
    return new THREE.Vector3(rel.x * k, rel.y * k, rel.z * k);
  }
  sizeScale(d: number) { return d <= NEAR_LIMIT ? 1 : compress(d) / d; }

  private buildStars(sim: Simulation) {
    const sid = sim.ship.systemId === 'transito' ? sim.warp.transit?.fromSystem ?? 'hr7703' : sim.ship.systemId;
    if (this.starsSys === sid || !sim.u.catalog) return;
    this.starsSys = sid;
    if (this.stars) { this.scene.remove(this.stars); this.stars.geometry.dispose(); }
    const here = sim.u.sys(sid).def.galPos;
    const pos: number[] = [], col: number[] = [], size: number[] = [];
    for (const s of sim.u.catalog.stars) {
      const d = Math.hypot(s.p[0] - here.x, s.p[1] - here.y, s.p[2] - here.z);
      if (d < 0.05) continue; // la estrella local se dibuja aparte
      const sp = stellarFromSpectral(s.spec);
      const M = absMag(sp.lum);
      const m = M + 5 * Math.log10((d * 0.3066) / 10);
      if (m > 7.5) continue;
      const dir = norm(v3(s.p[0] - here.x, s.p[1] - here.y, s.p[2] - here.z));
      const R = 5e8;
      pos.push(dir.x * R, dir.y * R, dir.z * R);
      const [r, g, b] = blackbodyRGB(sp.teff);
      const br = Math.min(2.2, Math.pow(10, -0.4 * (m - 1.2)) * 1.3 + 0.28);
      col.push(r * br, g * br, b * br);
      size.push(Math.max(1.6, 7.0 - m * 0.75));
    }
    // fondo difuso de la Vía Láctea: estrellas tenues sintéticas concentradas en el plano galáctico (b≈0)
    const rng = new Rng(hashSeed('via-lactea'));
    for (let i = 0; i < 16000; i++) {
      const l = rng.next() * Math.PI * 2;
      const conc = 1 + 2.5 * Math.exp(-Math.pow(((l + Math.PI) % (2 * Math.PI)) - Math.PI, 2) / 1.2); // más denso hacia el centro galáctico
      const b = rng.gauss(0, 0.09 + 0.25 * rng.next() / conc);
      const R = 5e8;
      pos.push(Math.cos(b) * Math.cos(l) * R, Math.cos(b) * Math.sin(l) * R, Math.sin(b) * R);
      const k = 0.1 + rng.next() * 0.16 * conc;
      col.push(k * 0.9, k * 0.95, k * 1.1);
      size.push(1.2 + rng.next() * 0.6);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('size', new THREE.Float32BufferAttribute(size, 1));
    const mat = new THREE.ShaderMaterial({
      vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uScale: { value: this.renderer.getPixelRatio() }, uBright: { value: 1 } },
      vertexShader: `uniform float uScale; uniform float uBright; attribute float size; varying vec3 vC; void main(){ vC = color * uBright; vec4 mv = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*mv; gl_PointSize = size * uScale; }`,
      // núcleo nítido y halo gaussiano: las estrellas brillantes se ven como estrellas, no como discos
      fragmentShader: `varying vec3 vC; void main(){ vec2 p = gl_PointCoord-0.5; float r = length(p)*2.0; float core = exp(-r*r*14.0); float halo = exp(-r*r*3.5)*0.35; float a = clamp(core + halo, 0.0, 1.0); gl_FragColor = vec4(vC*a, a); }`,
    });
    // compat con logarithmicDepthBuffer: los puntos están "en el infinito" sin escribir profundidad
    this.stars = new THREE.Points(g, mat);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -10;
    this.scene.add(this.stars);
  }

  private bodyMesh(b: BodyDef): THREE.Object3D {
    let o = this.bodies.get(b.id);
    if (o) return o;
    if (b.kind === 'station') { const st = STATIONS[b.id]?.depot ? buildDepotModel() : buildStationModel(b.id === 'selene' ? 'selene' : 'umbral'); this.stations.set(b.id, st); o = st.group; o.up.set(0, 0, 1); if (this.envRT) st.setEnv(this.envRT.texture, 1); }
    else if (b.kind === 'probe') o = buildProbe();
    else if (b.kind === 'star') {
      const sv = buildStar(b);
      this.starVis.set(b.id, sv);
      o = sv.mesh;
    } else {
      const pv = buildPlanet(b);
      this.planetVis.set(b.id, pv);
      o = pv.mesh;
      if (b.id === 'ambar') {
        // penacho del polo sur (−Y del cuerpo): cono con el vértice en la superficie
        this.plume = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.1, 24, 1, true), new THREE.MeshBasicMaterial({ color: 0xbfe6ff, transparent: true, opacity: 0.0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
        this.plume.position.set(0, -1.55, 0);
        o.add(this.plume);
      }
    }
    o.name = b.id;
    this.scene.add(o);
    this.bodies.set(b.id, o);
    return o;
  }

  /** Tormenta de plasma en curso (0…1) y sacudón pendiente, para la cabina y el sonido. */
  get warpStorm() { return this.tunnel.storm; }
  takeWarpJolt() { return this.tunnel.takeJolt(); }

  render(sim: Simulation, dtReal: number) {
    this.buildStars(sim);
    const s = sim.ship;
    const inTransit = s.systemId === 'transito';
    // cámara: cabina (mirando +X de la nave) o externa
    const up = qRotate(s.q, v3(0, 0, 1));
    const shipQ = new THREE.Quaternion(s.q.x, s.q.y, s.q.z, s.q.w);
    this.shipSpin = Math.hypot(s.w.x, s.w.y, s.w.z);
    this.useExterior(s.model ?? 'golondrina');
    this.shipMesh.quaternion.copy(shipQ);
    // paso por la escotilla: fases (fundido, túnel, fundido); a mitad del recorrido cambia de lugar
    let corridor: { id: string; k: number; toStation: boolean } | null = null;
    if (this.transfer) {
      const tr = this.transfer, e = performance.now() / 1000 - tr.t0;
      if (e < 0.6) this.transferFade = e / 0.6;
      else if (e < 2.0) { corridor = { id: tr.id, k: (e - 0.6) / 1.4, toStation: tr.toStation }; this.transferFade = e < 0.8 ? 1 - (e - 0.6) / 0.2 : e > 1.8 ? (e - 1.8) / 0.2 : 0; }
      else { this.stationView = tr.toStation ? tr.id : null; this.transferFade = Math.max(0, 1 - (e - 2.0) / 0.6); if (e > 2.6) { this.transfer = null; this.transferFade = 0; } }
    }
    // en la sala sólo si la nave sigue acoplada a esa estación
    if (this.stationView && s.docked !== this.stationView) this.stationView = null;
    let roomId = !this.external && !corridor ? this.stationView : null;
    // la sala todavía no se cargó: negro hasta que esté (dura lo que tarda en llegar el módulo)
    if (roomId && !this.rooms.has(roomId) && !this.buildRoom) { void this.loadRooms(); this.transferFade = 1; roomId = null; }
    let room: StationRoom | null = null, roomPose: { pos: THREE.Vector3; q: THREE.Quaternion } | null = null;
    if (roomId) {
      room = this.rooms.get(roomId) ?? null;
      if (!room) { room = this.buildRoom!(roomId); this.rooms.set(roomId, room); this.scene.add(room.group); }
      roomPose = this.stationPose(sim, roomId);
      room.group.position.copy(roomPose.pos); room.group.quaternion.copy(roomPose.q); room.group.updateMatrixWorld(true);
      room.update(sim, roomId, performance.now() / 1000);
    }
    for (const [id, rm] of this.rooms) rm.group.visible = id === roomId;
    const outside = this.external || !!roomId || !!corridor;   // la nave se ve desde afuera (vista externa, sala o túnel)
    this.roomSpec = room ? room.spec : null;
    this.currentRoom = room;
    // reflejos de la sala: su propio mapa de entorno (luz rebotada en los bastidores), capturado al entrar y al cambiar la luz
    if (room && room.envDirty) { this.pmrem ??= new THREE.PMREMGenerator(this.renderer); room.captureEnv(this.renderer, this.scene, this.pmrem); }
    this.cockpit.hud.group.visible = !roomId && !corridor;
    this.shipMesh.visible = outside;
    this.exterior.jets.quaternion.copy(shipQ);
    // la cabina va montada en la nave: punto de diseño de los ojos en la proa
    const eye = qRotate(s.q, v3(SHIP.length / 2 - 2, 0, 1.5));
    const rig = this.cockpit.rig;
    rig.position.set(eye.x, eye.y, eye.z);
    rig.quaternion.copy(shipQ);
    rig.updateMatrixWorld(true);
    rig.visible = !outside;
    this.cockpit.view.fovDeg = this.fovDeg;
    if (this.external) {
      // cámara orbital suave alrededor de un punto de la nave
      const E = this.extS, k = Math.min(1, dtReal * 7);
      let dy = this.extYaw - E.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      E.yaw += dy * k; E.pitch += (this.extPitch - E.pitch) * k;
      E.dist *= Math.pow(this.extDist / E.dist, k);
      E.target.lerp(this.extTarget, Math.min(1, dtReal * 4));
      const cy = Math.cos(E.yaw), sy = Math.sin(E.yaw), cp = Math.cos(E.pitch), sp = Math.sin(E.pitch);
      const offLocal = v3(cp * cy * E.dist, cp * sy * E.dist, sp * E.dist);
      const off = qRotate(s.q, offLocal);
      const tgt = qRotate(s.q, { x: E.target.x, y: E.target.y, z: E.target.z });
      this.camera.position.set(tgt.x + off.x, tgt.y + off.y, tgt.z + off.z);
      // en una tormenta de plasma también tiembla la cámara externa
      const sk = this.tunnel.storm * 0.35;
      if (sk > 0.002) this.camera.position.add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(sk));
      this.camera.up.set(up.x, up.y, up.z);
      this.camera.lookAt(tgt.x, tgt.y, tgt.z);
    } else if (corridor && s.systemId === STATIONS[corridor.id]?.systemId) {
      // recorrido por el túnel de acople (marco de la estación): de la nariz de la nave al nodo, o al revés
      const { pos, q } = this.stationPose(sim, corridor.id), k = corridor.k * corridor.k * (3 - 2 * corridor.k);
      const z = corridor.toStation ? PORT_Z + 1.4 + (51.2 - PORT_Z - 1.4) * k : 51.2 + (PORT_Z + 1.4 - 51.2) * k;
      const p = new THREE.Vector3(0.05, 0, z).applyQuaternion(q).add(pos);
      const look = new THREE.Vector3(0, 0, corridor.toStation ? -1 : 1).applyQuaternion(q);
      this.camera.position.copy(p); this.camera.up.copy(new THREE.Vector3(1, 0, 0).applyQuaternion(q));
      this.camera.lookAt(p.x + look.x, p.y + look.y, p.z + look.z);
    } else if (room && roomPose) {
      // sala de mando: la cabeza del piloto en el marco de la sala (+X hacia la consola, +Z hacia el puerto)
      const qr = roomPose.q.clone().multiply(room.frame);
      const lp = this.cockpit.view.localPos().applyQuaternion(qr);
      const e = room.spec.eye.clone().applyQuaternion(roomPose.q).add(roomPose.pos);
      this.camera.position.set(e.x + lp.x, e.y + lp.y, e.z + lp.z);
      this.camera.quaternion.copy(qr).multiply(this.cockpit.view.localQuat());
    } else {
      // cabeza del piloto: posición y orientación propias en el marco de la nave (separadas de la actitud)
      const lp = this.cockpit.view.localPos().applyQuaternion(shipQ);
      this.camera.position.set(eye.x + lp.x, eye.y + lp.y, eye.z + lp.z);
      this.camera.quaternion.copy(shipQ).multiply(this.cockpit.view.localQuat());
    }
    this.camera.updateMatrixWorld(true);
    this.fx.update(sim, Math.min(0.05, dtReal), shipQ);
    // túnel de pliegue: paredes de plasma, partículas, nebulosas, descargas y agujeros negros (sólo en tránsito)
    this.tunnel.update(sim.warp.phase === 'transit' || inTransit, Math.min(0.05, dtReal), shipQ, sim.warp.transit ? transitProgress(sim.warp.transit, sim.t) : 0.5);
    this.cockpit.warpFlash = this.tunnel.flash;
    this.cockpit.warpEnv = this.tunnel.intensity;
    // vista externa: lente de 42° (menos distorsión que el gran angular de la cabina)
    const fovNow = this.external ? 42 : this.fovDeg;
    if (Math.abs(this.camera.fov - fovNow) > 0.01) { this.camera.fov = fovNow; this.camera.updateProjectionMatrix(); }
    // exterior de la nave: radiadores, anillo, tobera y pluma, antena, luces (sólo se ve en la vista externa)
    if (outside) { this.exterior.setCamera(this.camera.position); this.exterior.update(sim, Math.min(0.1, dtReal), performance.now() / 1000); }
    this.exterior.updateJets(sim, Math.min(0.1, dtReal), performance.now() / 1000);

    for (const o of this.bodies.values()) o.visible = false;
    this.starGlow.visible = false;
    this.sunHalo.visible = false;
    this.sky.position.copy(this.camera.position);
    (this.sky.material as THREE.MeshBasicMaterial).color.setRGB(inTransit ? 0.7 : 1, inTransit ? 0.55 : 1, inTransit ? 1.2 : 1);
    if (inTransit) {
      // dentro de la burbuja: el cielo se ve distorsionado (ficción del motor)
      if (this.stars) { this.stars.visible = true; this.stars.rotation.z += dtReal * 0.02; }
      this.renderer.setClearColor(0x05030c);
      this.planetShine.intensity = 0;
      this.cockpit.sunDirLocal = null;
      this.sunWorld = null; this.updateFlare();
      this.finish(dtReal);
      return;
    }
    if (this.stars) this.stars.rotation.set(0, 0, 0);
    this.renderer.setClearColor(0x000000);
    const sys = sim.u.sys(s.systemId);
    const t = sim.t;
    const starPos = sys.posOf(sys.star.id, t);
    const toStar = sub(starPos, s.r);
    const dStar = len(toStar);
    const sd = norm(toStar);
    // luz direccional centrada en la cabina (la dirección es la que importa; la sombra cubre ±1,6 m)
    // sombras del sol: en cabina, ±1,6 m alrededor del piloto; en la vista externa, toda la nave (±24 m)
    const sc = this.sunLight.shadow.camera as THREE.OrthographicCamera;
    const ext = this.external;
    // vista externa: el encuadre de la sombra sigue a la cámara (de cerca, más resolución sobre lo que se mira)
    const rs = this.roomSpec;
    const half = ext ? Math.round(Math.max(7, Math.min(70, this.extS.dist * 0.7 + this.extS.target.length() * 0.3))) : rs ? rs.shadowHalf : 1.6, reach = ext ? 60 : rs ? rs.shadowHalf * 2 : 4;
    if (sc.right !== half || sc.layers.mask !== (ext ? 1 : 1 << COCKPIT_LAYER)) {
      sc.left = -half; sc.right = half; sc.top = half; sc.bottom = -half; sc.near = 0.1; sc.far = reach * 2;
      sc.layers.set(ext ? 0 : COCKPIT_LAYER);
      this.sunLight.shadow.bias = ext ? -0.0006 : -0.0004; this.sunLight.shadow.normalBias = ext ? 0.04 : 0.01;
      sc.updateProjectionMatrix();
      this.shadowDirty = true;   // encuadre nuevo: el mapa anterior ya no sirve
    }
    const focus = ext ? (() => { const f = qRotate(s.q, { x: this.extS.target.x, y: this.extS.target.y, z: this.extS.target.z }); return new THREE.Vector3(f.x, f.y, f.z); })() : rs ? this.camera.position.clone() : rig.position;
    this.sunLight.target.position.copy(focus);
    this.sunLight.position.set(focus.x + sd.x * reach, focus.y + sd.y * reach, focus.z + sd.z * reach);
    this.sunLight.target.updateMatrixWorld();
    let shine = { k: 0, dir: v3(1, 0, 0), col: [1, 1, 1] as [number, number, number] };
    this.bigBodyPx = 0;
    this.cockpit.sunDirLocal = new THREE.Vector3(sd.x, sd.y, sd.z).applyQuaternion(shipQ.clone().invert());
    const lumFactor = Math.min(3, Math.max(0.15, ((sys.star.lum ?? 3.8e26) / (4 * Math.PI * dStar * dStar)) / 400));
    // eclipse: la sombra del planeta apaga el sol (con penumbra: fracción iluminada del disco)
    const illum = Math.max(0, Math.min(1, sim.illumination));
    this.sunLight.intensity = (1.2 + lumFactor) * illum;
    if (illum < 0.02) this.cockpit.sunDirLocal = null;
    this.sunWorld = illum < 0.02 ? null : new THREE.Vector3(sd.x, sd.y, sd.z);
    this.sunLight.color.setRGB(...blackbodyRGB(sys.star.teff ?? 5000));
    const vpH = this.renderer.domElement.height || 800;
    const pxPerRad = vpH / (this.fovDeg * Math.PI / 180);
    this.nearBodyD = Infinity;
    for (const b of sys.order) {
      const ret = retardedState(sys, b.id, s.r, t);
      const rel = sub(ret.r, s.r);
      const d = len(rel);
      const angPx = (2 * b.radius / d) * pxPerRad;
      let visible = false;
      if (b.kind === 'star') visible = true;
      else if (b.kind === 'station' || b.kind === 'probe') visible = d < (b.radius > 100 ? 250e3 : 60e3) && reflectedFlux(sys, b, ret.r, s.r, ret.tEmit) > 0;
      else visible = angPx > 0.6 || appMag(reflectedFlux(sys, b, ret.r, s.r, ret.tEmit)) < 6.5;
      // luz reflejada por planetas y lunas cercanos (albedo × ángulo sólido × fase)
      if (b.kind !== 'star' && b.kind !== 'station' && b.kind !== 'probe' && d > b.radius) {
        const toB = scale(rel, 1 / d);
        const sunFromB = norm(sub(starPos, ret.r));
        const phase = Math.max(0, (1 - (toB.x * sunFromB.x + toB.y * sunFromB.y + toB.z * sunFromB.z)) / 2);
        const k = b.surface.albedo * (b.radius / d) ** 2 * phase;
        if (k > shine.k) shine = { k, dir: toB, col: shineColor(b) };   // el color real de su superficie (paleta)
      }
      if (!visible) continue;
      if (b.kind !== 'star') this.nearBodyD = Math.min(this.nearBodyD, Math.max(1, d - b.radius));
      const o = this.bodyMesh(b);
      o.visible = true;
      o.position.copy(this.toScene(rel));
      const k = this.sizeScale(d);
      if (b.kind === 'station' || b.kind === 'probe') o.scale.setScalar(Math.max(1, k));
      else o.scale.setScalar(Math.max(b.radius * k, (d * k) * 0.0015 / pxPerRad * 2));
      const pv = this.planetVis.get(b.id);
      if (pv) this.bigBodyPx = Math.max(this.bigBodyPx, angPx);
      // subdivisión de la esfera según su tamaño en pantalla (al menos el tamaño mínimo con que se dibuja)
      pv?.setLod(Math.max(3, angPx), pxPerRad * b.radius / Math.max(1, d - b.radius)); this.starVis.get(b.id)?.setLod(Math.max(3, angPx));
      if (pv && b.parent) {
        // orientación: polo (+Y) perpendicular al plano orbital, meridiano 0 (+X) hacia el padre en los acoplados por
        // marea; los que rotan giran con su período (las bandas de los gaseosos se ven pasar)
        const pp = sys.posOf(b.parent, ret.tEmit); const dirP = norm(sub(pp, ret.r));
        // polo: perpendicular al plano orbital, inclinado por la oblicuidad (fija en el espacio: las estaciones)
        // el eje real si se conoce (planetas del Sol, polos de la IAU); los acoplados por marea, el eje de su órbita (así el
        // meridiano 0 mira al planeta y el hemisferio delantero queda a 90° O, como en los mapas reales)
        const Y = new THREE.Vector3(0, 0, 1);
        const obl = b.surface.obliquity ?? 0;
        if (b.surface.pole) { const pw = qRotate(sys.def.plane, b.surface.pole); Y.set(pw.x, pw.y, pw.z); }
        else if (b.surface.tidallyLocked) {
          const sb = sys.stateOf(b.id, ret.tEmit), sp = sys.stateOf(b.parent, ret.tEmit);
          const h = cross(sub(sb.r, sp.r), sub(sb.v, sp.v)); const hl = len(h);
          if (hl > 0) Y.set(h.x / hl, h.y / hl, h.z / hl);
        } else if (obl) Y.applyAxisAngle(new THREE.Vector3(1, 0, 0), obl);
        const X = new THREE.Vector3(dirP.x, dirP.y, dirP.z); X.addScaledVector(Y, -X.dot(Y)); if (X.lengthSq() < 1e-8) X.set(1, 0, 0).addScaledVector(Y, -Y.x); X.normalize();
        const rp = b.surface.rotationPeriod;
        if (rp && !b.surface.tidallyLocked) X.applyAxisAngle(Y, ((t / rp) % 1) * Math.PI * 2);
        const Zb = new THREE.Vector3().crossVectors(X, Y);
        o.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Zb));
        // luz: dirección real del cuerpo a su estrella, con la irradiancia a SU distancia (no a la de la nave)
        const sunFromB = norm(sub(starPos, ret.r));
        const dB = len(sub(starPos, ret.r));
        const kI = Math.min(3, Math.max(0.25, (dStar / dB) ** 2));
        const sunCol = this.sunLight.color.clone().multiplyScalar((1.2 + lumFactor) * kI);
        // lunas: luz reflejada por el planeta padre (albedo × ángulo sólido × fase)
        let fillDir: THREE.Vector3 | undefined, fillCol: THREE.Color | undefined;
        const par = sys.byId.get(b.parent);
        if (par && par.kind !== 'star') {
          const dp = len(sub(pp, ret.r));
          const sunFromP = norm(sub(starPos, pp));
          const phaseP = Math.max(0, (1 - (dirP.x * sunFromP.x + dirP.y * sunFromP.y + dirP.z * sunFromP.z)) / 2);
          fillDir = new THREE.Vector3(dirP.x, dirP.y, dirP.z);
          fillCol = sunCol.clone().multiplyScalar(Math.min(0.4, par.surface.albedo * (par.radius / dp) ** 2 * phaseP * 4));
          { const pc = shineColor(par); fillCol.r *= pc[0]; fillCol.g *= pc[1]; fillCol.b *= pc[2]; }   // con el color del planeta
        }
        pv.update(new THREE.Vector3(sunFromB.x, sunFromB.y, sunFromB.z), sunCol, t, fillDir, fillCol);
      }
      const stM = b.kind === 'station' ? this.stations.get(b.id) : undefined;
      if (stM) {
        // +Z del modelo = eje del puerto; el balanceo usa el mismo "arriba" (Z del mundo) que la nave acoplada
        const ax = sim.portAxis(t, b.id); o.lookAt(o.position.x + ax.x, o.position.y + ax.y, o.position.z + ax.z);
        const sunL = this.sunWorld ? this.sunWorld.clone().applyQuaternion(o.quaternion.clone().invert()) : null;
        // la antena de alta ganancia de una estación que orbita una luna apunta al planeta (Selene → la Tierra)
        const moonOf = b.parent ? sys.byId.get(b.parent) : undefined, homeId = moonOf?.parent && sys.byId.get(moonOf.parent)?.kind === 'planet' ? moonOf.parent : null;
        let homeL: THREE.Vector3 | null = null;
        if (homeId) { const hp = sub(sys.posOf(homeId, t), ret.r); homeL = new THREE.Vector3(hp.x, hp.y, hp.z).normalize().applyQuaternion(o.quaternion.clone().invert()); }
        const so = stationOps(sim, b.id);
        stM.update(t, performance.now() / 1000, sunL, homeL, { thrK: thrustLevel(so, t), hga: so.hga, floods: so.floods });
        stM.setNear(d < 400);
        stM.setDocked(s.docked === b.id, performance.now() / 1000);
        o.updateMatrixWorld(true);
        stM.setViewer(this.camera.position, vpH / (this.camera.fov * Math.PI / 180));
      }
      if (b.id === 'ambar' && this.plume) {
        const phase = Math.acos(Math.max(-1, Math.min(1, (sd.x * -rel.x + sd.y * -rel.y + sd.z * -rel.z) / d)));
        // dispersión frontal: la pluma brilla a contraluz
        (this.plume.material as THREE.MeshBasicMaterial).opacity = Math.max(0, (Math.cos(Math.PI - phase) - 0.3)) * 0.5;
      }
      if (b.kind === 'star') {
        this.starVis.get(b.id)?.update(t);
        // de cerca el disco tiene detalle (limbo, granulación, manchas): el resplandor aditivo se atenúa para no taparlo
        const glowK = Math.max(0.12, Math.min(1, 14 / Math.max(1, angPx)));
        (this.starGlow.material as THREE.SpriteMaterial).opacity = glowK;
        (this.sunHalo.material as THREE.SpriteMaterial).opacity = 0.25 * Math.max(0.3, glowK);
        this.starGlow.visible = true;
        this.starGlow.position.copy(o.position);
        const gl = o.scale.x * 9 + (d * k) * 0.02;
        this.starGlow.scale.set(gl, gl, 1);
        (this.starGlow.material as THREE.SpriteMaterial).color.setRGB(...blackbodyRGB(b.teff ?? 5000));
        // halo amplio y tenue (dispersión en el ojo y en el cristal): se nota sin encandilar
        this.sunHalo.visible = this.glow;
        this.sunHalo.position.copy(o.position);
        this.sunHalo.scale.set(gl * 6, gl * 6, 1);
        (this.sunHalo.material as THREE.SpriteMaterial).color.setRGB(...blackbodyRGB(b.teff ?? 5000));
      }
    }
    this.planetShine.intensity = Math.min(1.5, this.sunLight.intensity * shine.k * 3);
    this.planetShine.color.setRGB(...shine.col);
    this.planetShine.target.position.copy(rig.position);
    this.planetShine.position.set(rig.position.x + shine.dir.x * 4, rig.position.y + shine.dir.y * 4, rig.position.z + shine.dir.z * 4);
    this.planetShine.target.updateMatrixWorld();
    if (this.external) this.updateEnv(sim);
    this.updateFlare();
    this.adaptEyes(dtReal);
    // ambiente interior: de noche, rojo y más tenue
    // luz rebotada: con el sol entrando por el parabrisas y el techo vidriado, las superficies iluminadas rellenan el
    // resto de la cabina (más fuerte cuanto más alto y adelante está el sol, y con su color)
    const sl = this.cockpit.sunDirLocal;
    const sunIn = sl ? Math.max(0, Math.min(1, (sl.z + 0.25) * 1.3)) * Math.max(0, Math.min(1, sl.x + 0.7)) * Math.min(1, this.sunLight.intensity / 2.5) : 0;
    this.bounceK += (sunIn - this.bounceK) * Math.min(1, dtReal * 3);
    this.interiorAmbient.color.lerp(this.cockpit.night ? AMB_NIGHT : AMB_DAY, Math.min(1, dtReal * 4));
    if (this.bounceK > 0.01) this.interiorAmbient.color.lerp(this.tmpBounce.copy(this.sunLight.color).multiplyScalar(0.55).lerp(AMB_DAY, 0.35), this.bounceK * 0.7);
    this.interiorAmbient.intensity += ((this.cockpit.night ? 0.045 : 0.09) + 0.22 * this.bounceK - this.interiorAmbient.intensity) * Math.min(1, dtReal * 4);
    this.finish(dtReal);
  }

  /** Destello de lente (sólo vista externa, con «resplandor» activo): fantasmas de colores sobre la línea que une el
   *  sol con el centro de la imagen, más intensos cuanto más centrado está; desaparece si la nave tapa el sol. */
  private updateFlare() {
    if (!this.flare.length) {
      const ring = (() => {
        const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d')!;
        const gr = x.createRadialGradient(64, 64, 34, 64, 64, 62);
        gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.5)'); gr.addColorStop(0.75, 'rgba(255,255,255,0.15)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
        x.fillStyle = gr; x.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c);
      })();
      const disc = glowTexture();
      // [posición sobre la línea (1 = sol, 0 = centro, <0 = al otro lado), tamaño relativo, intensidad, color, anillo]
      const G: [number, number, number, number, boolean][] = [[0.62, 0.05, 0.35, 0xffd9a0, false], [0.35, 0.09, 0.18, 0x9fd0ff, true], [-0.15, 0.04, 0.3, 0xb8ffc8, false],
        [-0.45, 0.16, 0.12, 0xc9a8ff, true], [-0.8, 0.07, 0.22, 0xffb0a0, false], [-1.15, 0.24, 0.08, 0x9fe0ff, true]];
      for (const [t, size, a, col, isRing] of G) {
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: isRing ? ring : disc, color: col, transparent: true, opacity: 0, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
        sp.renderOrder = 50; sp.visible = false; this.scene.add(sp);
        this.flare.push({ s: sp, t, size, a });
      }
    }
    const sun = this.sunWorld;
    let k = 0;
    const cam = this.camera;
    const p = new THREE.Vector3();
    if (this.external && this.glow && sun) {
      p.copy(cam.position).addScaledVector(sun, 1000).project(cam);
      if (p.z < 1 && Math.abs(p.x) < 1.15 && Math.abs(p.y) < 1.15) {
        // ¿la nave tapa el sol?
        this.flareRay.set(cam.position, sun); this.flareRay.camera = cam; this.flareRay.layers.set(0);
        const hit = this.flareRay.intersectObject(this.shipMesh, true).some(h => (h.object as THREE.Mesh).isMesh && h.object.visible && !((h.object as THREE.Mesh).material as THREE.Material).transparent);
        if (!hit) k = Math.min(1, 2.2 * Math.max(0, 1 - Math.hypot(p.x, p.y) / 1.8));
      }
    }
    for (const f of this.flare) {
      f.s.visible = k > 0.01;
      if (!f.s.visible) continue;
      const q = new THREE.Vector3(p.x * f.t, p.y * f.t, 0.5).unproject(cam).sub(cam.position).normalize();
      f.s.position.copy(cam.position).addScaledVector(q, 10);
      const sz = 10 * f.size * Math.tan((cam.fov * Math.PI) / 360) * 2;
      f.s.scale.set(sz, sz, 1);
      (f.s.material as THREE.SpriteMaterial).opacity = f.a * k;
    }
  }

  /** Firma de lo que determina el mapa de sombras: dirección del sol en el marco de la nave, encuadre y pose local de
   *  cada pieza que proyecta sombra (de la nave y de la cabina). Si no cambió, el mapa anterior sigue valiendo. */
  private shadowChanged(): boolean {
    if (!this.shadowCasters) {
      const list: THREE.Object3D[] = [];
      for (const root of [this.shipMesh, this.cockpit.rig]) root.traverse(o => { if ((o as THREE.Mesh).isMesh && o.castShadow) for (let p: THREE.Object3D | null = o; p && p !== root; p = p.parent) if (!list.includes(p)) list.push(p); });
      this.shadowCasters = list;
    }
    // se compara con el estado del último mapa (no con el cuadro anterior): los movimientos lentos se acumulan hasta
    // pasar la tolerancia. Tolerancias: 1 mm, ≈ 0,2° en las piezas, ≈ 0,03° en el sol
    const k = this.shadowKey, cur = this.shadowCur; let i = 0, changed = false;
    const put = (v: number, tol: number) => { if (i >= k.length || Math.abs(k[i] - v) > tol) changed = true; cur[i++] = v; };
    const sl = this.cockpit.sunDirLocal, cam = this.sunLight.shadow.camera as THREE.OrthographicCamera;
    put(sl ? sl.x : 9, 5e-4); put(sl ? sl.y : 9, 5e-4); put(sl ? sl.z : 9, 5e-4);
    put(cam.right, 1e-6); put(this.external ? 1 : 0, 0);
    if (this.external) { put(this.extS.target.x, 1e-3); put(this.extS.target.y, 1e-3); put(this.extS.target.z, 1e-3); }
    for (const o of this.shadowCasters) {
      put(o.position.x, 1e-3); put(o.position.y, 1e-3); put(o.position.z, 1e-3);
      put(o.quaternion.x, 2e-3); put(o.quaternion.y, 2e-3); put(o.quaternion.z, 2e-3); put(o.quaternion.w, 2e-3);
      put(o.visible ? 1 : 0, 0);
    }
    if (i !== k.length) changed = true;
    if (changed) { k.length = i; for (let j = 0; j < i; j++) k[j] = cur[j]; }
    return changed;
  }

  /** Mapa de entorno visto desde la nave (sin la nave): los metales, el vidrio y la MLI reflejan el planeta, la
   *  estrella y el cielo reales. Barato (cubo de 128 px) y espaciado: el cielo cambia despacio. Con PERF.lazyShadowEnv
   *  se rehace sólo cuando cambia lo que refleja: la nave se movió más de 0,3 % de la distancia al cuerpo más cercano
   *  (o 20 m), el sol giró más de 0,5° o pasó a otro sistema; si no, cada 30 s (cada pasada son 6 caras de toda la escena). */
  private updateEnv(sim: Simulation) {
    const now = performance.now() / 1000;
    if (PERF.lazyShadowEnv && this.envRT) {
      const s = sim.ship, moved = this.envPos ? len(sub(s.r, this.envPos)) : Infinity;
      const sunTurn = this.sunWorld && this.envSun ? this.sunWorld.angleTo(this.envSun) : 0;
      if (s.systemId === this.envSys && moved < Math.max(20, 0.003 * this.nearBodyD) && sunTurn < 0.0087 && now - this.envT < 30) return;
    } else if (now - this.envT < 2.5 && this.envRT) return;
    this.envT = now;
    this.envPos = { ...sim.ship.r }; this.envSys = sim.ship.systemId; this.envSun = this.sunWorld?.clone() ?? null;
    this.pmrem ??= new THREE.PMREMGenerator(this.renderer);
    const hide: THREE.Object3D[] = [this.shipMesh, this.exterior.jets, this.fx.group, this.sunHalo, this.cockpit.hud.group, ...this.flare.map(f => f.s)];
    const was = hide.map(o => o.visible);
    hide.forEach(o => { o.visible = false; });
    const exp = this.renderer.toneMappingExposure;
    const old = this.envRT;
    this.envRT = this.pmrem.fromScene(this.scene, 0.015, 1, 1e9, { size: 128 });
    this.renderer.toneMappingExposure = exp;
    hide.forEach((o, i) => { o.visible = was[i]; });
    this.exterior.setEnv(this.envRT.texture, sim.ship.systemId === 'transito' ? 0.4 : 1);
    for (const st of this.stations.values()) st.setEnv(this.envRT.texture, 1);
    old?.dispose();
  }

  /** Adaptación ocular: con el sol cerca de la línea de vista, la cabina iluminada o las pantallas brillantes, el ojo
   *  se cierra y las estrellas débiles y la Vía Láctea se apagan; en la oscuridad (modo nocturno, pantallas tenues)
   *  aparecen más. Rápida al encandilarse (≈ 0,4 s), lenta al volver a la oscuridad (≈ 5 s). */
  private adaptEyes(dt: number) {
    const ck = this.cockpit, sun = ck.sunDirLocal, look = ck.view.lookDir();
    let sunView = sun ? Math.pow(Math.max(0, look.dot(sun)), 4) * 1.2 * (1 - ck.visorSunBlock) : 0;
    let sunCabin = sun ? 0.12 * Math.max(0, Math.min(1, (sun.x + 0.3) / 0.8)) : 0;
    if (this.external) {
      // cámara externa: el sol en el encuadre y la nave iluminada llenando la imagen cierran el diafragma
      // (como en una foto real, junto al casco al sol no se ven las estrellas débiles)
      const fwd = new THREE.Vector3(); this.camera.getWorldDirection(fwd);
      sunView = this.sunWorld ? Math.pow(Math.max(0, fwd.dot(this.sunWorld)), 6) * 1.2 : 0;
      const lit = Math.min(1, this.sunLight.intensity / 2.5);
      sunCabin = lit * Math.min(0.9, 22 / Math.max(8, this.extS.dist)) * 0.55;
    }
    const cabin = this.external ? 0 : (ck.night ? 0.04 : 0.16) + 0.16 * ck.screenBright;
    const planet = Math.min(0.35, this.planetShine.intensity * 0.3);
    const target = Math.min(1.5, sunView + sunCabin + cabin + planet);
    this.adapt += (target - this.adapt) * Math.min(1, dt / (target > this.adapt ? 0.4 : 5));
    const k = THREE.MathUtils.clamp(1.3 - this.adapt * 1.15, 0.1, 1.3);
    if (this.stars) (this.stars.material as THREE.ShaderMaterial).uniforms.uBright.value = k;
    (this.sky.material as THREE.MeshBasicMaterial).color.multiplyScalar(THREE.MathUtils.clamp(k, 0.15, 1.2));
    this.renderer.toneMappingExposure = this.userExposure * (1.1 - 0.22 * Math.min(1, this.adapt));
  }

  private finish(dtReal: number) {
    this.commitScale();
    this.gpuBegin();
    const scaled = this.vpScale < 0.999;
    if (scaled) this.renderer.setViewport(0, 0, this.vw * this.vpScale, this.vh * this.vpScale);
    this.passes();
    if (scaled) this.upscale();
    this.gpuEnd();
    this.regulate(dtReal);
  }

  /** Mide el tiempo de GPU de las pasadas con una consulta de temporizador (sin bloquear: se lee cuadros después). */
  private gpuBegin() {
    if (!this.dynRes) return;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (this.gpuExt === undefined) this.gpuExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    if (!this.gpuExt || this.gpuPending.length > 5) return;
    const q = gl.createQuery(); if (!q) return;
    gl.beginQuery(this.gpuExt.TIME_ELAPSED_EXT, q); this.gpuActive = q;
  }
  private gpuEnd() {
    if (!this.gpuActive || !this.gpuExt) return;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    gl.endQuery(this.gpuExt.TIME_ELAPSED_EXT); this.gpuPending.push(this.gpuActive); this.gpuActive = null;
  }
  /**
   * Regulador de resolución. La señal principal es el intervalo real entre cuadros: sólo se baja la resolución cuando de
   * verdad se pierde la meta (mediana > 112 % del cuadro) y, si hay temporizador de GPU, cuando la GPU es la causa (si
   * el cuello es la CPU, bajar la resolución no ayuda). Baja en proporción (el costo va con el área: raíz del cociente,
   * a lo sumo 20 %). Para subir no sirve el tiempo de GPU: una placa integrada ociosa baja su frecuencia y el mismo
   * cuadro «tarda» más; entonces, con los cuadros a tiempo, prueba +5 % cada 1,5 s, y tras bajar espera 8 s. Pasos de
   * 5 %, entre 50 y 100 % de la resolución elegida. Cada bajada se verifica: si los cuadros no mejoran al menos 7 %, el
   * cuello no era la resolución (CPU, compositor del navegador): vuelve a la anterior y no baja más por 20 s. La ventana
   * que sigue a un cambio se descarta (el cambio de tamaño del búfer produce un tirón).
   */
  private regulate(dtReal: number) {
    if (!this.dynRes) return;
    const gl = this.renderer.getContext() as WebGL2RenderingContext, ext = this.gpuExt;
    while (ext && this.gpuPending.length) {
      const q = this.gpuPending[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT) as number;
      const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT) as boolean;
      gl.deleteQuery(q); this.gpuPending.shift();
      if (!disjoint) this.gpuSamples.push(ns / 1e6);
    }
    if (dtReal > 0 && dtReal < 0.25) this.dynFrameMs.push(dtReal * 1000);
    if (this.dynFrameMs.length < 24) return;
    const med = (a: number[]) => { const o = [...a].sort((x, y) => x - y); return o[o.length >> 1]; };
    const dt = med(this.dynFrameMs), gpu = this.gpuSamples.length ? med(this.gpuSamples) : null;
    this.dynFrameMs.length = 0; this.gpuSamples.length = 0;
    const frame = 1000 / this.targetFps, now = performance.now() / 1000;
    if (this.dynSettle) { this.dynSettle = false; return; }
    if (this.dynProbe) {
      const p = this.dynProbe; this.dynProbe = null;
      if (dt > p.dtBefore * 0.93) { this.dynNoDown = now + 20; this.dynSettle = true; this.applyScale(p.prev); return; }
    }
    let s = this.dynScale;
    const late = dt > frame * 1.12, gpuBound = gpu === null || gpu > frame * 0.6;
    if (late && gpuBound && now > this.dynNoDown) s *= Math.max(0.8, Math.sqrt(frame / dt));
    else if (!late && dt <= frame * 1.04 && now > this.dynHold && s < 1) {
      const up = Math.min(1, Math.round(s * 1.05 * 20) / 20);
      if (up < this.dynCeil || now > this.dynCeilUntil) { s = up; this.dynHold = now + 1.5; this.dynLastUp = now; }
    }
    s = Math.min(1, Math.max(this.dynMin, Math.round(s * 20) / 20));
    if (s < this.dynScale) {
      this.dynHold = now + 8; this.dynProbe = { prev: this.dynScale, dtBefore: dt };
      // bajó poco después de subir: esa escala no se sostiene; no se reintenta por 30 s, y el doble cada vez (hasta 4 min)
      if (now - this.dynLastUp < 6) { this.dynCeil = this.dynScale; this.dynCeilUntil = now + this.dynCeilWait; this.dynCeilWait = Math.min(240, this.dynCeilWait * 2); }
    }
    if (s !== this.dynScale) this.dynSettle = true;
    if (s !== this.dynScale) this.applyScale(s);
  }

  /** Dos pasadas: exterior (capa 0) y cabina + simbología (capa 1) sobre un búfer de profundidad limpio. */
  private passes() {
    const r = this.renderer;
    r.clear();
    if (!this.external && this.bigBodyPx > 150) this.cockpitDepthPrepass();   // sólo con un planeta grande detrás del tablero
    this.camera.layers.set(0);
    // sombras: si la nave casi no gira, el sol no se mueve respecto de la cabina y el mapa anterior sigue valiendo; se
    // recalculan cada 4 cuadros en la cabina (sólo se mueven la palanca y el mando) y cada 2 afuera (radiadores, chorros)
    this.frameNo++;
    // con PERF.lazyShadowEnv: sólo cuando cambia algo que proyecta o recibe la sombra (el sol respecto de la nave, el
    // encuadre, la pose de una pieza que proyecta: palancas, radiadores, antena), con un repaso cada 60 cuadros
    const shadowNow = PERF.lazyShadowEnv
      ? this.shipSpin > 0.004 || this.shadowDirty || this.shadowChanged() || this.frameNo % 60 === 0
      : this.frameNo % (this.external ? 2 : 4) === 0 || this.shipSpin > 0.004 || this.shadowDirty;
    this.shadowDirty = false;
    if (this.external && shadowNow) r.shadowMap.needsUpdate = true;
    r.render(this.scene, this.camera);
    if (this.external) {
      // tijera: el vidrio, el interior y la máscara sólo se dibujan dentro del rectángulo de pantalla que ocupan los
      // vidrios. Con la profundidad logarítmica el sombreador escribe la profundidad y la GPU no puede descartar por
      // esténcil antes de sombrear; la tijera sí descarta antes (el interior pasa de ~7 ms a casi nada lejos de la cabina)
      const box = this.glassScreenBox();
      if (!box) { this.camera.layers.set(0); return; }
      const k = this.vpScale;   // con resolución dinámica por viewport, la imagen ocupa el rectángulo reducido
      r.setScissor(box.x * k, box.y * k, box.w * k, box.h * k); r.setScissorTest(true);
      // de cerca, el interior de la cabina se ve a través de los vidrios (misma geometría que ve el piloto): se dibuja
      // con la profundidad del exterior (el casco lo tapa) y sin espejos, reflejos ni simbología; el vidrio va al final
      if (this.extS.dist < 45) {
        if (!this.interiorHide) {
          const fx = this.cockpit.model.glassFx, hideMats = new Set<THREE.Material>([fx.dust, fx.smudge, ...fx.screenGhosts]);
          const list: THREE.Object3D[] = [this.cockpit.hud.group, this.cockpit.dust.points, ...fx.mirrors, fx.mirrorFront];
          // desde afuera, detrás del vidrio tintado, las piezas de menos de 10 cm no se distinguen: no se dibujan
          this.cockpit.model.group.updateMatrixWorld(true);
          this.cockpit.model.group.traverse(o => {
            const mesh = o as THREE.Mesh, m = mesh.material as THREE.Material | undefined;
            if (m && hideMats.has(m)) { list.push(o); return; }
            if (mesh.isMesh) { mesh.geometry.computeBoundingSphere(); const sc = mesh.getWorldScale(new THREE.Vector3()); if (mesh.geometry.boundingSphere!.radius * Math.max(sc.x, sc.y, sc.z) < 0.1) list.push(o); }
          });
          this.interiorHide = list;
        }
        // máscara: sólo donde hay vidrio visible (esténcil = 1); fuera de ella el interior no se dibuja aunque sobresalga del casco
        this.glassMask ??= new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, stencilWrite: true, stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp });
        this.camera.layers.set(GLASS_LAYER);
        this.scene.overrideMaterial = this.glassMask;
        r.render(this.scene, this.camera);
        this.scene.overrideMaterial = null;
        if (!this.interiorMats) { const set = new Set<THREE.Material>(); this.cockpit.model.group.traverse(o => { const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined; if (m) for (const mm of Array.isArray(m) ? m : [m]) set.add(mm); }); this.interiorMats = [...set]; }
        for (const m of this.interiorMats) { m.stencilWrite = true; m.stencilFunc = THREE.EqualStencilFunc; m.stencilRef = 1; m.stencilZPass = THREE.KeepStencilOp; m.stencilFail = THREE.KeepStencilOp; m.stencilZFail = THREE.KeepStencilOp; m.stencilWriteMask = 0; }
        const was = this.interiorHide.map(o => o.visible);
        this.interiorHide.forEach(o => { o.visible = false; });
        this.cockpit.rig.visible = true;
        this.camera.layers.set(COCKPIT_LAYER);
        r.render(this.scene, this.camera);
        this.cockpit.rig.visible = false;
        this.interiorHide.forEach((o, i) => { o.visible = was[i]; });
        for (const m of this.interiorMats) { m.stencilWrite = false; m.stencilFunc = THREE.AlwaysStencilFunc; m.stencilWriteMask = 0xff; }
      }
      this.camera.layers.set(GLASS_LAYER);
      r.render(this.scene, this.camera);
      r.setScissorTest(false);
      this.camera.layers.set(0);
      return;
    }
    if (this.shipMesh.visible) { this.camera.layers.set(GLASS_LAYER); r.render(this.scene, this.camera); }
    r.clearDepth();
    if (shadowNow) r.shadowMap.needsUpdate = true;
    this.camera.layers.set(COCKPIT_LAYER);
    r.render(this.scene, this.camera);
    this.camera.layers.set(0);
  }

  /**
   * Rendimiento: la profundidad de las piezas opacas de la cabina se escribe antes de la pasada exterior. Los planetas
   * calculan su profundidad logarítmica en el vértice (no en el fragmento), así que la GPU descarta lo que tapa el
   * tablero o los parantes ANTES de ejecutar su sombreador, el más caro de todos. Después se limpia la profundidad y la
   * cabina se dibuja igual que siempre: la imagen no cambia. No tapan en esta pasada: lo transparente, lo que no escribe
   * profundidad o color, lo que usa recorte alfa, puntos y líneas, y lo que tiene onBeforeRender (espejos, pantallas: no
   * deben volver a dibujar su textura).
   */
  private cockpitDepthPrepass() {
    const hide = this.prepassHide, was = this.prepassWas; hide.length = 0; was.length = 0;
    const base = THREE.Object3D.prototype.onBeforeRender;
    this.scene.traverseVisible(o => {
      if (!o.layers.isEnabled(COCKPIT_LAYER)) return;
      const mesh = o as THREE.Mesh, m = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (!m) return;
      const ok = mesh.isMesh && !Array.isArray(m) && !m.transparent && m.depthWrite && m.colorWrite && m.opacity >= 1 && !(m.alphaTest > 0) && o.onBeforeRender === base;
      if (!ok) { hide.push(o); was.push(o.visible); }
    });
    for (const o of hide) o.visible = false;
    this.camera.layers.set(COCKPIT_LAYER);
    this.scene.overrideMaterial = this.prepassMat;
    this.renderer.render(this.scene, this.camera);
    this.scene.overrideMaterial = null;
    for (let i = 0; i < hide.length; i++) hide[i].visible = was[i];
  }

  /** Rectángulo de pantalla (px lógicos, origen abajo a la izquierda) que cubren los vidrios de la cabina vistos desde
   *  afuera; null si quedan fuera de la imagen. Si algún vértice de su caja queda detrás de la cámara, toda la pantalla. */
  private glassScreenBox(): { x: number; y: number; w: number; h: number } | null {
    if (!this.glassMeshes) {
      this.glassMeshes = [];
      this.shipMesh.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && m.layers.mask === 1 << GLASS_LAYER) { m.geometry.computeBoundingBox(); this.glassMeshes!.push(m); } });
    }
    const W = this.vw, H = this.vh, v = this.tmpBoxV;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const m of this.glassMeshes) {
      const b = m.geometry.boundingBox!;
      for (let k = 0; k < 8; k++) {
        v.set(k & 1 ? b.max.x : b.min.x, k & 2 ? b.max.y : b.min.y, k & 4 ? b.max.z : b.min.z).applyMatrix4(m.matrixWorld);
        v.applyMatrix4(this.camera.matrixWorldInverse);
        if (v.z > -this.camera.near) return { x: 0, y: 0, w: W, h: H };   // la caja cruza el plano de la cámara
        v.applyMatrix4(this.camera.projectionMatrix);
        x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
      }
    }
    if (!this.glassMeshes.length) return { x: 0, y: 0, w: W, h: H };
    x0 = Math.max(-1, x0); y0 = Math.max(-1, y0); x1 = Math.min(1, x1); y1 = Math.min(1, y1);
    if (x0 >= x1 || y0 >= y1) return null;
    const px = Math.floor((x0 + 1) / 2 * W) - 2, py = Math.floor((y0 + 1) / 2 * H) - 2;
    return { x: px, y: py, w: Math.ceil((x1 - x0) / 2 * W) + 4, h: Math.ceil((y1 - y0) / 2 * H) + 4 };
  }

  /** Proyección de una dirección inercial a la pantalla (para el HUD). null si está detrás. */
  project(dir: Vec3, w: number, h: number): { x: number; y: number } | null {
    const p = new THREE.Vector3(dir.x * 1e5, dir.y * 1e5, dir.z * 1e5).add(this.camera.position);
    const v = p.project(this.camera);
    if (v.z > 1 || v.z < -1) return null;
    const camDir = new THREE.Vector3();
    this.camera.getWorldDirection(camDir);
    if (camDir.dot(new THREE.Vector3(dir.x, dir.y, dir.z)) <= 0) return null;
    return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h };
  }
  pxPerRad(h: number) { return h / (this.fovDeg * Math.PI / 180); }
}

// ── Modelos ──────────────────────────────────────────────────────────────────────
function buildProbe(): THREE.Group {
  const g = new THREE.Group();
  const bus = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.6, 1.2), new THREE.MeshStandardMaterial({ color: 0xc9a227, roughness: 0.5, metalness: 0.6 }));
  const dish = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 0.2, 0.5, 24), new THREE.MeshStandardMaterial({ color: 0xdddddd }));
  dish.position.z = 1.1; dish.rotation.z = 0.4;
  const rtg = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 2.2, 10), new THREE.MeshStandardMaterial({ color: 0x555555, emissive: 0x220800 }));
  rtg.position.set(1.8, 0, 0); rtg.rotation.z = Math.PI / 2;
  g.add(bus, dish, rtg);
  return g;
}

/** Vía Láctea equirectangular: banda en b = 0, núcleo cálido hacia l = 0 (+X), franjas de polvo, nubes de brillo. */
function milkyWayTexture(): THREE.Texture {
  const W = 2048, H = 1024;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d')!;
  const img = x.createImageData(W, H);
  const rng = new Rng(hashSeed('milky-way-sky'));
  const noise = makeNoise(rng);
  for (let j = 0; j < H; j++) {
    const b = Math.PI / 2 - Math.PI * (j + 0.5) / H;
    for (let i = 0; i < W; i++) {
      const l = Math.PI + 2 * Math.PI * (i + 0.5) / W;            // u → longitud galáctica (centro en +X)
      const lw = Math.atan2(Math.sin(l), Math.cos(l));             // −π…π, 0 = centro galáctico
      const px = Math.cos(b) * Math.cos(l), py = Math.cos(b) * Math.sin(l), pz = Math.sin(b);
      const core = Math.exp(-(lw * lw) / 0.32);                     // abultamiento hacia el centro
      const width = 0.045 + 0.06 * core;
      const band = Math.exp(-(b * b) / (2 * width * width));
      const n1 = noise(px * 6, py * 6, pz * 6), n2 = noise(px * 22, py * 22, pz * 22), n3 = noise(px * 60, py * 60, pz * 60);
      const clumps = Math.pow(Math.max(0, 0.55 + 0.4 * n1 + 0.22 * n2), 1.8) * (0.75 + 0.5 * Math.max(0, n3));
      const dust = Math.max(0, 1 - 0.75 * Math.max(0, noise(px * 9 + 3, py * 9, pz * 30) * 1.3) * Math.exp(-(b * b) / (2 * (width * 0.45) ** 2)));
      let v = band * clumps * dust * (0.05 + 0.2 * core);
      v += 0.004 * (0.5 + 0.5 * n2);                                // fondo difuso muy tenue
      if (rng.next() < 0.0025 * (0.3 + band)) v += 0.15 + rng.next() * 0.25;      // estrellas no resueltas
      v = Math.max(0, v);
      const k = (j * W + i) * 4;
      img.data[k] = Math.min(255, 255 * v * (0.95 + 0.25 * core));
      img.data[k + 1] = Math.min(255, 255 * v * (0.9 + 0.05 * core));
      img.data[k + 2] = Math.min(255, 255 * v * (1.05 - 0.3 * core));
      img.data[k + 3] = 255;
    }
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function glowTexture(): THREE.Texture {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d')!;
  const gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.08, 'rgba(255,255,255,0.8)');
  gr.addColorStop(0.25, 'rgba(255,255,255,0.18)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

function makeNoise(rng: Rng) {
  const g: number[] = []; for (let i = 0; i < 512; i++) g.push(rng.next() * 2 - 1);
  const h = (x: number, y: number, z: number) => g[((Math.floor(x) * 73856093) ^ (Math.floor(y) * 19349663) ^ (Math.floor(z) * 83492791)) & 511];
  return (x: number, y: number, z: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const xf = x - xi, yf = y - yi, zf = z - zi;
    const s = (t: number) => t * t * (3 - 2 * t);
    const u = s(xf), v = s(yf), w = s(zf);
    const L = (a: number, b: number, t: number) => a + (b - a) * t;
    return L(L(L(h(xi, yi, zi), h(xi + 1, yi, zi), u), L(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u), v),
      L(L(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u), L(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u), v), w);
  };
}

export { add, scale };
