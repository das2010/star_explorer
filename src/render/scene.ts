// Ventana de la cabina (Three.js). Muestra lo que la LUZ permite ver: cuerpos visibles por su magnitud aparente
// o tamaño angular, en su posición retardada. Etiquetas y marcadores salen del modelo (HUD), no de acá.
import * as THREE from 'three';
import { PERF } from './perf.ts';
import { RCS_SUN } from './rcsJet.ts';
import { blackEnvironment, compileCapture, compileSelection, kickCapture, kickSelection, programsReady, shaderSelection } from './shaderWarmup.ts';
import { loadBakedSky } from './sky.ts';
import { CabinDepth } from './cabinDepth.ts';
import { MainTarget } from './mainTarget.ts';
import { patchReversedShadowBias } from './reversedDepth.ts';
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
import { blackbodyRGB } from '../universe/stellar.ts';
import { retardedState, reflectedFlux, appMag } from '../sensors/instruments.ts';
import { SHIP } from '../ship/config.ts';
import type { DockedShip } from '../ship/service.ts';
import type { Cockpit } from './cockpit/cockpit.ts';
import { COCKPIT_LAYER } from './cockpit/cockpit.ts';
const AMB_DAY = new THREE.Color(0x26303f), AMB_NIGHT = new THREE.Color(0x3a0c08);
import { ShipEffects, PostFX } from './effects.ts';
import { buildShipExterior, GLASS_LAYER } from './exterior.ts';
import { buildAlbatrosExterior } from './albatros.ts';
import { buildHorneroExterior } from './hornero.ts';
import { buildStationModel } from './station.ts';
import { buildDepotModel, setExteriorStarlight } from './depot.ts';
import { buildPlanet, shineColor } from './planets.ts';
import { buildStar } from './stars.ts';
import { WarpTunnel } from './warpTunnel.ts';
import { WarpFold } from './warpFold.ts';
import { FoldSky } from './foldSky.ts';
import type { FoldBodies } from './foldSky.ts';
import { transitProgress, transitEnd } from '../ship/warp.ts';
import type { StarVisual } from './stars.ts';
import { UNTOE, SkyBackground, computeStarField, starFieldPoints, StarCorona } from './sky.ts';
import type { PlanetVisual } from './planets.ts';
import type { StationModel } from './station.ts';
import { stationOps, thrustLevel, depotSwapSlot } from '../sim/stationOps.ts';
import type { ShipExterior } from './exterior.ts';

/** Radio mínimo (px) con que se ve el disco de la estrella del sistema (sumado en cuadratura al real). */
const STAR_MIN_PX = 4;
const NEAR_LIMIT = 2e4;      // m: hasta acá, escala real
const COMPRESS = 2e4;        // posición comprimida: r' = NEAR·(1 + ln(r/NEAR))

function compress(d: number) { return d <= NEAR_LIMIT ? d : COMPRESS * (1 + Math.log(d / COMPRESS)); }

/** Diámetro en pantalla (px) hasta el que un cuerpo puede seguir con la variante lejana mientras compila su programa. */
const FAR_MAX_PX = 24;
type Prog = { isReady(): boolean };

export class CockpitScene {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  external = false;
  /** El precargador controla los cuadros mientras espera a la GPU; el RAF normal no puede adelantarse. */
  preloading = false;
  extYaw = 2.5; extPitch = 0.3; extDist = 52;
  /** Nave acoplada que se le pasa a la estación (un solo objeto, sin basura por cuadro). */
  private dockSvc: DockedShip = { model: 'golondrina', state: {}, demand: { lh2: false, n2h4: false, swapSlot: null } };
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
  /** Plegado del espacio al formar el campo y despliegue al llegar (warpFold.ts). */
  readonly fold = new WarpFold();
  /** El cielo a través de los pliegues, durante el tránsito (foldSky.ts). */
  private foldSky = new FoldSky(UNTOE);
  /** Los astros que se ven a través del pliegue (null: en tránsito, o sin plegado), si se está formando y si hay un plan. */
  private foldBodies: FoldBodies | null = null; private foldForming = false; private foldWarm = false;
  private tmpFoldAxis = new THREE.Vector3();
  private plume: THREE.Mesh | null = null;
  /** Vía Láctea y nebulosas (cubo horneado) y corona/destello de la estrella del sistema (ver sky.ts). */
  private sky = new SkyBackground();
  private corona = new StarCorona();
  private fx = new ShipEffects();
  private sunHalo: THREE.Sprite;
  cockpit: Cockpit;
  private planetShine = new THREE.DirectionalLight(0xffffff, 0);
  /** Relleno interior (capa de la cabina): no plano sino con dirección, como la luz real de una cabina, que llega de
   *  arriba (plafones, el techo vidriado) y apenas de abajo (el piso oscuro): lo de arriba del tablero y las consolas
   *  queda más claro que lo de abajo, y las piezas tienen volumen en vez de flotar en un gris parejo. El «cielo» sigue
   *  al techo de la nave (ver render). */
  private interiorAmbient = new THREE.HemisphereLight(0x26303f, 0x26303f, 0.09);
  private interiorTone = new THREE.Color(0x26303f);
  /** Intensidad del relleno exterior (skyFill). */
  skyFillK = 0.4;
  /** Relleno parejo en la vista externa (adentro sigue el de la cabina). */
  ambientExt = 0.05;
  /** Relleno exterior (capa 0): luz difusa del cielo, la Vía Láctea y la dispersión del propio casco, orientada con el
   *  sol. El lado en sombra no queda en negro plano sino en un azul profundo con volumen (más claro hacia el limbo
   *  iluminado), como en las fotos de la EEI con la Tierra fuera de cuadro. Sólo naves y estaciones vistas desde afuera. */
  private skyFill = new THREE.HemisphereLight(0x4a4844, 0x41587e, 0);
  /** Contraluz exterior (capa 0, sin sombra): luz fría y tenue desde atrás del sujeto y del lado opuesto al sol (la que
   *  devuelven la galaxia, un planeta o una nave vecina). Separa la silueta del fondo con un filo especular en los
   *  bordes del lado en sombra, como el «kicker» de la fotografía de producto. */
  private rimLight = new THREE.DirectionalLight(0x9db8ff, 0);
  /** Intensidad del contraluz exterior. */
  rimK = 1.15;
  /** Luz devuelta por el planeta o la luna más brillante del cielo (capa 0: naves y estaciones). No direccional sino
   *  hemisférica: de cerca un planeta llena medio cielo, así que no sólo lo que lo mira de frente recibe su luz, también
   *  los costados (a medias) y nada lo que mira al lado opuesto. Con el color de su superficie al sol (la Tierra tiñe de
   *  azul y blanco la panza de la nave; Ceniza, de un gris tibio). La direccional planetShine queda para la cabina. */
  private planetFill = new THREE.HemisphereLight(0xffffff, 0x000000, 0);
  /** Intensidad de la luz devuelta por el planeta (1 = física: irradiancia ≈ sol × albedo × ángulo sólido × fase). */
  planetFillK = 1.7;
  /** Oclusión ambiental: lo que no se dibuja en la pasada de normales (transparentes, puntos, sprites, espejos y
   *  pantallas con su propio dibujo), por raíz; y el estado de visibilidad a restaurar. */
  private aoSkip = new Map<THREE.Object3D, THREE.Object3D[]>();
  private aoHide: THREE.Object3D[] = [];
  /** Estación cercana dentro del encuadre de la sombra (sus módulos proyectan sombra sobre sí mismos y sobre la nave). */
  private stShadow: StationModel | null = null;
  private stSphere = new Map<StationModel, THREE.Sphere>();
  private shipShadowHalf = 1.6;
  /** Refuerzo del cielo dentro del mapa de entorno (reflejos de la galaxia en el metal; ver updateEnv). */
  envSkyBoost = 4;
  /** Fuerza de la oclusión ambiental (1 = la calibrada; 0 = sin ella, para comparar). */
  aoScale = 1;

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
  /** La oclusión del sol por la nave se prueba a 8 Hz: intersectar el casco entero cada cuadro es caro y el destello
   *  cambia despacio. El resultado se reutiliza entre pruebas; los fantasmas se siguen moviendo cada cuadro. */
  private flareT = -1;
  private flareBlocked = false;
  private flareP = new THREE.Vector3();
  private flareQ = new THREE.Vector3();
  /** Objetos de la cabina que no se dibujan al verla desde afuera (espejos, manchas del vidrio, HUD, polvo). */
  private interiorHide: THREE.Object3D[] | null = null;
  /** Máscara de profundidad: los vidrios escriben el plano lejano, así el interior pasa el test sólo bajo su geometría. */
  private glassDepthMask: THREE.ShaderMaterial | null = null;
  /** Marca en el esténcil los vidrios visibles de la cabina (vista exterior): ver passes(). */
  private glassStencil: THREE.MeshBasicMaterial | null = null;
  private interiorMats: THREE.Material[] | null = null;
  /** Materiales de lo que se dibuja de la cabina vista desde afuera (se recogen una vez: el modelo no cambia). */
  private interiorMaterials(): THREE.Material[] {
    if (!this.interiorMats) {
      const set = new Set<THREE.Material>();
      this.cockpit.rig.traverse(o => { const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined; if (m) for (const x of Array.isArray(m) ? m : [m]) set.add(x); });
      this.interiorMats = [...set];
    }
    return this.interiorMats;
  }
  /** Prepasada de profundidad de la cabina (sólo piezas opacas) y la lista de lo que no debe tapar en ella. */
  private prepassMat = new THREE.MeshBasicMaterial({ colorWrite: false });
  /** Cabina y salas sin profundidad logarítmica (ver cabinDepth.ts); la vista externa vuelve a la logarítmica. */
  private cabinDepth = new CabinDepth(COCKPIT_LAYER);
  /** Búfer propio de coma flotante donde se arma la imagen (mainTarget.ts); null: se dibuja en el lienzo. */
  private mainTarget: MainTarget | null = null;
  /** Profundidad de coma flotante invertida en lugar de la logarítmica (PERF.floatDepth; se decide al arrancar). */
  readonly floatDepth: boolean;
  /** Con la logarítmica, la cabina y las salas usan su propia convención de profundidad (cabinDepth.ts). */
  private get cabinStd() { return PERF.cabinStdDepth && !this.floatDepth; }
  /** El prefiltro del entorno; con la profundidad invertida, sus capturas de la escena llevan profundidad de 32 bits
   *  en coma flotante (three.js las arma con 24: un planeta lejano y su atmósfera caerían en el mismo valor). */
  private getPmrem(): THREE.PMREMGenerator {
    if (this.pmrem) return this.pmrem;
    const p = this.pmrem = new THREE.PMREMGenerator(this.renderer);
    const a = p as unknown as { _allocateTargets?: () => THREE.WebGLRenderTarget };
    if (this.floatDepth) {
      if (typeof a._allocateTargets === 'function') {
        const alloc = a._allocateTargets.bind(p);
        a._allocateTargets = () => { const rt = alloc(); rt.depthTexture = new THREE.DepthTexture(rt.width, rt.height, THREE.FloatType); return rt; };
      } else console.warn('PMREMGenerator cambió: el entorno se captura con profundidad de 24 bits');
    }
    return p;
  }
  private syncCabinDepth(full = false) { this.cabinDepth.apply(this.scene, this.cabinStd && !this.external, full); }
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
  private tmpBounds = new THREE.Box3();
  /** Posproceso (resplandor, destello del sol, gradación, FXAA); null con PERF.postFx apagado. */
  private post: PostFX | null = PERF.postFx ? new PostFX() : null;
  /** MSAA del lienzo (fijado al crear el contexto); sin él, el posproceso aplica FXAA. */
  private msaa = true;
  /** Nivel gráfico deducido de los ajustes (0 Baja … 3 Ultra): regula el costo del posproceso y las sombras. */
  private tier = 2;
  private tmpSun = new THREE.Vector3();
  private sunWorldV = new THREE.Vector3();
  /** Scratch del cuadro: antes, el cuerpo más visible, cada planeta y cada estación creaban vectores, cuaterniones,
   *  matrices y colores temporales que el recolector de basura tenía que recoger cada 16 ms. Se reutilizan sin tocar
   *  ninguna cuenta (son los mismos cálculos, con los mismos operandos). */
  private tmpShipQ = new THREE.Quaternion();
  private tmpSunDir = new THREE.Vector3();
  private tmpFocus = new THREE.Vector3();
  private tmpBodyX = new THREE.Vector3();
  private tmpBodyY = new THREE.Vector3();
  private tmpBodyZ = new THREE.Vector3();
  private tmpBodyM = new THREE.Matrix4();
  private tmpBodySun = new THREE.Vector3();
  private axisX = new THREE.Vector3(1, 0, 0);
  private tmpRimV = new THREE.Vector3();
  private tmpRimOpp = new THREE.Vector3();
  private shine = { k: 0, dir: v3(1, 0, 0), col: [1, 1, 1] as [number, number, number] };

  constructor(canvas: HTMLCanvasElement, cockpit: Cockpit, opts: { antialias?: boolean } = {}) {
    // en desarrollo se conserva el búfer para poder capturar la imagen aunque la pestaña esté oculta
    this.msaa = opts.antialias ?? true;
    // (con búfer propio, PERF.hdrTarget, las muestras del MSAA son las del búfer: el lienzo sólo recibe la imagen final)
    // profundidad: de coma flotante invertida si se puede (búfer propio, EXT_clip_control y three.js como se espera);
    // si no, la logarítmica de siempre. Se prueba armando el búfer: si falla, se rehace el renderizador sobre el mismo
    // contexto con la logarítmica (el lienzo no tiene profundidad de coma flotante: la invertida ahí no alcanza).
    const make = (floatDepth: boolean) => {
      const r = new THREE.WebGLRenderer({ canvas, antialias: this.msaa && !PERF.hdrTarget, logarithmicDepthBuffer: !floatDepth, reversedDepthBuffer: floatDepth, preserveDrawingBuffer: import.meta.env.DEV, stencil: true });
      // leer el registro de cada programa en su primer uso obliga a esperar al compilador: sólo en desarrollo
      r.debug.checkShaderErrors = !!import.meta.env?.DEV;
      const t = PERF.hdrTarget ? new MainTarget(r, { samples: this.msaa ? 4 : 0, float: PERF.hdrFloat, floatDepth, stencil: PERF.mainStencil }) : null;
      return { r, t };
    };
    let made = make(PERF.floatDepth && PERF.hdrTarget);
    if (PERF.floatDepth && PERF.hdrTarget && !(made.r.capabilities.reversedDepthBuffer && made.t!.probe())) {
      console.warn('profundidad de coma flotante no disponible: se usa la logarítmica');
      made.r.state.buffers.depth.setReversed(false); made.t?.dispose(); made.r.dispose();
      made = make(false);
    }
    this.renderer = made.r; this.mainTarget = made.t;
    this.floatDepth = this.renderer.capabilities.reversedDepthBuffer;
    if (this.floatDepth) patchReversedShadowBias();
    // polygonOffset: con la profundidad logarítmica no hacía nada (el sombreador pisaba la profundidad del triángulo) y
    // todas las calcomanías, costuras y sombras de contacto del juego se ajustaron así, separadas por geometría. Con la
    // profundidad invertida volvería a actuar y cambiaría cuál gana en cada superposición: se lo deja sin efecto.
    if (this.floatDepth && PERF.floatDepthNoOffset) { const gl = this.renderer.getContext(); gl.polygonOffset = () => { /* sin efecto: ver arriba */ }; }
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    // exposición fija y mapeo tonal: el exterior y la cabina comparten luz; las pantallas no se mapean (legibles siempre)
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    // PCF por hardware con disco de Vogel rotado por píxel (el «PCFSoft» de antes ya es lo mismo en r184); el radio de
    // la penumbra se fija según la calidad en setGraphics
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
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
        this.frustum.setFromProjectionMatrix(this.projView.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse), THREE.WebGLCoordinateSystem, this.camera.reversedDepth);
      }
      return this.frustum.intersectsObject(m);
    };
    // el sol ilumina el exterior y proyecta las sombras de los marcos sobre la cabina
    this.sunLight.castShadow = true;
    // (profundidad invertida: three.js marca la cámara de la sombra al dibujar el mapa pero no le rehace la proyección, y
    // acá sólo se rehace cuando cambia el encuadre: se la marca de entrada para que toda proyección suya ya salga invertida)
    if (this.floatDepth) { (this.sunLight.shadow.camera as unknown as { _reversedDepth: boolean })._reversedDepth = true; this.sunLight.shadow.camera.updateProjectionMatrix(); }
    this.sunLight.shadow.mapSize.set(2048, 2048);
    const sc = this.sunLight.shadow.camera as THREE.OrthographicCamera;
    sc.left = -1.6; sc.right = 1.6; sc.top = 1.6; sc.bottom = -1.6; sc.near = 0.1; sc.far = 8;
    sc.layers.set(COCKPIT_LAYER);
    this.sunLight.shadow.bias = -0.0004; this.sunLight.shadow.normalBias = 0.01;
    for (const l of [this.sunLight, this.ambient, this.planetShine]) { l.layers.enable(0); l.layers.enable(COCKPIT_LAYER); l.layers.enable(GLASS_LAYER); }
    // la luz del planeta sobre el exterior la da planetFill (hemisférica); la direccional sólo en la cabina y el vidrio
    this.planetShine.layers.disable(0);
    this.planetFill.layers.set(0);
    this.interiorAmbient.layers.set(COCKPIT_LAYER);
    this.skyFill.layers.set(0);
    this.rimLight.layers.set(0);
    this.scene.add(this.sunLight, this.sunLight.target, this.ambient, this.planetShine, this.planetShine.target, this.interiorAmbient, this.skyFill, this.rimLight, this.rimLight.target, this.planetFill);
    this.scene.add(cockpit.rig, cockpit.hud.group);
    this.starGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.scene.add(this.starGlow);
    this.sunHalo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: 0xffffff, transparent: true, opacity: 0.25, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.scene.add(this.sunHalo);
    // cielo opaco y con renderOrder bajo: se dibuja primero (en el plano lejano), y el sol, los planetas y la estación quedan encima
    this.scene.add(this.sky.mesh, this.corona.mesh, this.foldSky.mesh);
    this.scene.add(this.fx.group);
    this.scene.add(this.tunnel.group);
    this.scene.add(this.fold.group);
    this.exterior = buildShipExterior();
    this.exteriors.set('golondrina', this.exterior);
    this.shipMesh = this.exterior.group;
    this.scene.add(this.shipMesh);
    this.scene.add(this.exterior.jets);
  }

  /** Distancia inicial de la cámara externa (la Albatros mide 72 m y despliega 94 m de radiadores; la Hornero, 32 m). */
  get extHome() { return this.exteriorModel === 'albatros' ? 120 : this.exteriorModel === 'hornero' ? 46 : 52; }

  /** Cambia el modelo exterior al de la nave elegida (y olvida lo que dependía del anterior). */
  private useExterior(model: string) {
    if (model === this.exteriorModel) return;
    const ext = this.exteriors.get(model) ?? (model === 'albatros' ? buildAlbatrosExterior() : model === 'hornero' ? buildHorneroExterior() : buildShipExterior());
    this.exteriors.set(model, ext);
    this.scene.remove(this.shipMesh, this.exterior.jets);
    const oldHome = this.extHome;
    this.exteriorModel = model;
    if (this.extDist === oldHome) this.extDist = this.extHome;   // la cámara sin tocar: el encuadre de la nave nueva
    this.exterior = ext; this.shipMesh = ext.group;
    this.scene.add(this.shipMesh, ext.jets);
    this.glassMeshes = null; this.shadowCasters = null; this.shadowDirty = true;
    if (this.envRT) ext.setEnv(this.envRT.texture, 1);
    this.useCockpit(model);
  }
  /** Cabina de la nave elegida (la Albatros tiene la suya): lo guardado de la anterior se olvida. */
  private useCockpit(model: string) {
    const v = this.cockpit.version;
    this.cockpit.useModel(model);
    if (this.cockpit.version === v) return;
    this.interiorMats = null; this.interiorHide = null; this.shadowCasters = null; this.shadowDirty = true;
    this.eventView = '';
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
  private upscale(image: THREE.Texture | null = null) {
    const r = this.renderer, buf = r.getDrawingBufferSize(this.tmpV2);
    const w = Math.max(1, Math.round(buf.x * this.vpScale)), h = Math.max(1, Math.round(buf.y * this.vpScale));
    if (!this.upMat || (!image && (!this.upTex || this.upTex.image.width !== w || this.upTex.image.height !== h))) {
      if (!image) {
        this.upTex?.dispose();
        this.upTex = new THREE.FramebufferTexture(w, h);
        this.upTex.minFilter = THREE.LinearFilter; this.upTex.magFilter = THREE.LinearFilter;
      }
      if (!this.upMat) {
        this.upMat = new THREE.ShaderMaterial({
          uniforms: { uTex: { value: null } }, depthTest: false, depthWrite: false, toneMapped: false,
          vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
          fragmentShader: 'uniform sampler2D uTex; varying vec2 vUv; void main(){ gl_FragColor = texture2D(uTex, vUv); }',
        });
        this.upScene = new THREE.Scene();
        const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.upMat); q.frustumCulled = false; this.upScene.add(q);
      }
    }
    // (con búfer propio la imagen ya viene en una textura; si no, se copia del lienzo)
    this.upMat!.uniforms.uTex.value = image ?? this.upTex;
    if (!image) r.copyFramebufferToTexture(this.upTex!, null);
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
    // sombras: tamaño del mapa en px (0, 1024, 2048, 4096); un valor chico (1…3) se toma como nivel (1024·2^(n−1))
    const shadowPx = o.shadows <= 0 ? 0 : o.shadows < 16 ? 1024 << Math.min(2, Math.round(o.shadows) - 1) : Math.min(8192, o.shadows);
    // nivel gráfico deducido: Baja sin sombras, Media 1024, Alta 2048, Ultra 4096 o sobremuestreo
    this.tier = shadowPx === 0 ? 0 : shadowPx <= 1024 ? 1 : shadowPx >= 4096 || o.renderScale > 1.05 ? 3 : 2;
    const sl = this.sunLight, want = shadowPx > 0;
    sl.castShadow = want;
    if (want && sl.shadow.mapSize.x !== shadowPx) { sl.shadow.mapSize.set(shadowPx, shadowPx); sl.shadow.map?.dispose(); sl.shadow.map = null; }
    // búfer de la imagen: en coma flotante desde Alta (≈ 7 % más de GPU en una integrada); Media y Baja, 8 bits
    this.mainTarget?.setFloat(PERF.hdrFloat && this.tier >= 2);
    // penumbra en texeles del mapa: más ancha con mapas finos (el disco solar subtiende ~0,5°: bordes blandos, no serruchos)
    sl.shadow.radius = [1, 1.6, 2.2, 2.8][this.tier];
    if (this.post) {
      const t = this.tier;
      // enfoque adaptativo sólo cuando se dibuja con menos resolución que la pantalla (Media 80 %, Baja 60 %)
      // oclusión ambiental: Baja sin ella; Media 8 muestras, Alta 12, Ultra 16 (a media resolución)
      // (sin los rayos finos de la corona ciliar en el destello del sol: al ampliar eran un abanico de líneas de un píxel,
      // una trama poco fotográfica; quedan las 6 puntas de difracción y el resplandor suave de StarCorona)
      this.post.quality = { bloomLevels: [4, 5, 6, 7][t], glare: o.glow, glareFine: false, fxaa: !this.msaa, aaSteps: [5, 8, 10, 10][t], sharpen: THREE.MathUtils.clamp((1 - o.renderScale) * 1.4, 0, 0.55), aoSamples: [0, 8, 12, 16][t], ca: t >= 2, shafts: [0, 0, 20, 28][t] };
    }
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

  private buildStars(sim: Simulation, prepareOnly = false) {
    const sid = sim.ship.systemId === 'transito' ? sim.warp.transit?.fromSystem ?? 'hr7703' : sim.ship.systemId;
    // hornea la Vía Láctea la primera vez (y si cambia la calidad o se pasa a otro sistema: paralaje de las nubes cercanas)
    // (en la precarga, el programa de horneado se compila en paralelo: ver sky.ts)
    if (!prepareOnly) this.sky.prepare(this.renderer, this.renderScale, sim.u.sys(sid).def.galPos);
    if (this.starsSys === sid || this.starsJob === sid || !sim.u.catalog || !this.sky.densityReady) return;
    // estrellas puntuales con su magnitud aparente desde este sistema (catálogo + campo sintético), ver starField.ts
    // (en Media y Baja, la mitad de las estrellas débiles: el grano lo completa el polvo procedural del fondo).
    // Se calculan en un Worker; hasta que llegan queda el campo anterior (al cambiar de sistema) o ninguno (en la carga,
    // que espera por ellas: ver preloadSky)
    this.starsJob = sid;
    void computeStarField(sim.u.catalog.stars, sim.u.sys(sid).def.galPos, this.sky.densityMap, this.renderScale >= 0.95).then(data => {
      if (this.starsJob !== sid) return;   // otro sistema pedido mientras tanto
      this.starsJob = null; this.starsSys = sid;
      if (this.stars) { this.scene.remove(this.stars); this.stars.geometry.dispose(); (this.stars.material as THREE.Material).dispose(); }
      this.stars = starFieldPoints(data, this.renderer.getPixelRatio() * this.vpScale);
      this.scene.add(this.stars);
    }, e => { if (this.starsJob === sid) this.starsJob = null; console.warn('campo de estrellas', e); });
  }
  /** Sistema cuyo campo de estrellas se está calculando (Worker), o null. */
  private starsJob: string | null = null;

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

  /**
   * Cuerpos chicos en pantalla con la variante lejana del planeta (color medio de la superficie, la misma luz) mientras
   * su programa completo se compila de fondo; listo, pasan al completo para siempre. El de un planeta rocoso tarda
   * 5–10 s en una placa integrada: antes la precarga lo esperaba aunque el cuerpo fuera un punto (Ascua desde Umbral) y,
   * ya jugando, cada sistema nuevo trababa el cuadro al dibujarlo. En la precarga no se pide (compite con lo que sí se
   * ve al entrar): se pide en el primer cuadro del juego. Si el cuerpo crece mucho antes de que esté, se usa el completo.
   */
  private pickPlanetMaterial(pv: PlanetVisual, angPx: number) {
    // (ya jugando, mientras se compila sigue la lejana aunque el cuerpo crezca: unos segundos de una esfera lisa, no un
    // cuadro trabado hasta que termine)
    const { full, far, mesh } = pv;
    const r = this.renderer;
    const prog = (r.properties.get(full) as { currentProgram?: { isReady(): boolean } }).currentProgram;
    if ((prog && prog.isReady()) || (angPx > FAR_MAX_PX && !(prog && mesh.material === far && !this.preloading))) { if (mesh.material !== full) mesh.material = full; return; }
    if (mesh.material !== far) mesh.material = far!;
    if (prog || this.preloading || r.getRenderTarget() !== null) return;
    const camera = this.camera.clone(); camera.layers.set(0);
    mesh.material = full;
    try { kickSelection(r, this.scene, camera, [mesh]); } finally { mesh.material = far!; }
  }

  // ── llegada de un salto ──
  private arrival: { sid: string; queue: BodyDef[]; progs: Map<string, Prog[]>; wait: number } | null = null;
  /**
   * Prepara el sistema de destino mientras se forma el campo y durante el tránsito: arma sus astros y pide de fondo (en
   * paralelo, KHR_parallel_shader_compile) sus programas y el del horneado del cielo. Se sale del salto cerca de un
   * planeta y su programa completo tarda 4–10 s en una placa integrada: antes se compilaba en el primer cuadro de la
   * llegada, con el juego trabado. De a un astro cada tanto, para no cargar un cuadro. Se compila con las luces de la
   * escena real: son las mismas al llegar (cambian de intensidad, no de número).
   */
  private prepareArrival(sim: Simulation) {
    const w = sim.warp, dest = w.phase === 'forming' ? w.plan?.destSystem : w.phase === 'transit' ? w.transit?.plan.destSystem : undefined;
    if (!dest) { if (this.arrival && this.fold.k <= 0) this.arrival = null; return; }
    if (this.arrival?.sid !== dest) {
      if (!sim.u.systems.has(dest) && !sim.u.sys(dest)) return;
      this.sky.warmBake(this.renderer);
      // primero la estrella y los que más grandes se van a ver desde la salida prevista. Las estaciones y sondas no: sólo
      // se ven a menos de 250 km
      const sys = sim.u.sys(dest), exit = (w.transit?.plan ?? w.plan)!.exit;
      const size = (b: BodyDef) => b.kind === 'star' ? Infinity : b.radius / len(sub(sys.posOf(b.id, w.transit?.tArrive ?? sim.t), exit));
      const queue = sys.order.filter(b => b.kind !== 'station' && b.kind !== 'probe').map(b => ({ b, s: size(b) })).sort((x, y) => y.s === x.s ? 0 : y.s - x.s).map(x => x.b);
      this.arrival = { sid: dest, queue, progs: new Map(), wait: 0 };
    }
    const A = this.arrival!;
    if (!A.queue.length || A.wait-- > 0) return;
    A.wait = 3;
    const b = A.queue.shift()!, had = this.bodies.has(b.id), o = this.bodyMesh(b), pv = this.planetVis.get(b.id);
    if (!had) o.visible = false;
    const r = this.renderer, camera = this.camera.clone(); camera.layers.set(0);
    const progs = new Set<Prog>(), was = pv?.mesh.material;
    const add = (ms: Set<THREE.Material>) => { for (const m of ms) { const p = (r.properties.get(m) as { currentProgram?: Prog }).currentProgram; if (p) progs.add(p); } };
    const target = r.getRenderTarget(), face = r.getActiveCubeFace(), mip = r.getActiveMipmapLevel();
    try {
      for (const mat of pv?.far ? [pv.far, pv.full] : [null]) {
        if (mat) pv!.mesh.material = mat;
        if (this.external) {   // los reflejos del casco dibujan el sistema en un cubo lineal: otra variante
          this.eventRT ??= new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
          r.setRenderTarget(this.eventRT); add(kickSelection(r, this.scene, camera, [o], true)); r.setRenderTarget(target, face, mip);
        }
        add(kickSelection(r, this.scene, camera, [o], true));
      }
    } finally { r.setRenderTarget(target, face, mip); if (pv && was) pv.mesh.material = was as THREE.ShaderMaterial; }
    A.progs.set(b.id, [...progs]);
  }
  /** ¿Falta compilar algo de ese astro del destino? (o de cualquiera, sin argumento) */
  private arrivalPending(id?: string): boolean {
    const A = this.arrival; if (!A) return false;
    if (id === undefined) return A.queue.length > 0 || [...A.progs.keys()].some(k => this.arrivalPending(k));
    const ps = A.progs.get(id); if (!ps) return A.queue.some(b => b.id === id);
    if (ps.every(p => p.isReady())) { A.progs.set(id, []); return false; }
    return true;
  }

  /** Tormenta de plasma en curso (0…1) y sacudón pendiente, para la cabina y el sonido. */
  get warpStorm() { return this.tunnel.storm; }
  takeWarpJolt() { return this.tunnel.takeJolt(); }

  render(sim: Simulation, dtReal: number) {
    if (this.preloading) return;
    this.renderFrame(sim, dtReal);
    this.warmEventLights();
  }

  /** La precarga lo enciende al terminar: antes (pantalla de inicio, cabina apagada) el estado no es el del juego y se
   *  compilarían programas que nunca se usan. */
  eventWarmOn = false;
  private eventQueue: { lights: THREE.Light[]; layer: number; roots: THREE.Object3D[] | null; rt: boolean; rig: boolean; at: number }[] = [];
  private eventView = '';
  private eventProgs = -1;
  private eventRT: THREE.WebGLRenderTarget | null = null;
  /**
   * Las luces de evento (alarma maestra y campo de pliegue en la cabina; chorro y tobera caliente en la nave) sólo
   * existen mientras están encendidas: apagadas no cuestan nada por píxel (siempre presentes con intensidad 0, las dos de
   * la cabina sumaban ≈ 9 % al cuadro; preparar sus variantes en la carga la alargaba ≈ 30 s). Pero cambian el número de luces,
   * y three.js arma otro programa para cada material que alcanzan: el primer encendido recompilaba la vista entera en el
   * cuadro (≈ 15 s la primera alarma en la cabina y ≈ 20 s el primer encendido del motor visto de afuera, Iris Xe).
   * Al entrar a cada vista, y cada vez que su estado pide programas nuevos (la cabina al encenderse, otra estación a la
   * vista…), se compilan en segundo plano (KHR_parallel_shader_compile) los programas con esas luces encendidas, con el
   * estado de la vista recién dibujada: las mismas selecciones que prepareView y, en la cabina, la de los reflejos del
   * parabrisas (a un destino lineal). Las luces se encienden sólo durante compile(), que es sincrónico, y nunca se dibuja
   * nada con ellas. De a pedazos, con un tope de tiempo y de programas nuevos por cuadro: lo que cuesta del lado del
   * navegador (armar y traducir cada sombreador) queda repartido en pausas cortas en lugar de un congelamiento.
   */
  private warmEventLights() {
    const r = this.renderer;
    if (!this.eventWarmOn || this.transfer || r.getRenderTarget() !== null) return;
    const nProg = () => (r.info.programs ?? []).length;
    const view = this.external ? 'ext:' + this.exteriorModel : this.stationView ? 'sala:' + this.stationView : 'cabina';
    if (view !== this.eventView || (!this.eventQueue.length && nProg() !== this.eventProgs)) {
      this.eventView = view; this.eventQueue = [];
      const add = (lights: THREE.Light[], layer: number, roots: THREE.Object3D[] | null = null, rt = false, rig = false) => this.eventQueue.push({ lights, layer, roots, rt, rig, at: 0 });
      if (view === 'cabina') {
        const L = this.cockpit.model.interiorLights;
        for (const lights of [[L.warn], [L.warn, L.warp]]) {   // la alarma y el pliegue son el mismo tipo de luz: 1 y 2
          add(lights, COCKPIT_LAYER); add(lights, GLASS_LAYER); add(lights, COCKPIT_LAYER, null, true);
        }
      } else if (this.external) {
        // el interior visto por los vidrios (a menos de 45 m): con la cabina en profundidad normal (cabinDepth.ts), acá
        // sus materiales usan otra variante, la logarítmica. Prepararla en la carga la alargaba ≈ 20 s; se compila de
        // fondo al entrar a la vista externa, con la cabina visible (sus luces) sólo durante compile()
        if (this.cabinStd) add([], COCKPIT_LAYER, [this.cockpit.model.group], false, true);
        const ev = this.exterior.eventLights;
        for (let i = 1; i <= ev.length; i++) { add(ev.slice(0, i), 0); add(ev.slice(0, i), 0, [this.shipMesh]); }
        // y esa misma cabina con la alarma y el pliegue encendidos (1 y 2 luces): el sensor de tensión enciende la alarma
        // en cada salto, y desde afuera trababa el juego ≈ 2,7 s
        const L = this.cockpit.model.interiorLights;
        for (const lights of [[L.warn], [L.warn, L.warp]]) add(lights, COCKPIT_LAYER, [this.cockpit.model.group], false, true);
      }
    }
    const job = this.eventQueue[0];
    if (!job) { this.eventProgs = nProg(); return; }
    const camera = this.camera.clone(); camera.layers.set(job.layer);
    const was = job.lights.map(l => l.visible), wasRig = this.cockpit.rig.visible;
    const t0 = performance.now(), p0 = nProg();
    if (job.rt) { this.eventRT ??= new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType }); r.setRenderTarget(this.eventRT); }
    try {
      job.lights.forEach(l => { l.visible = true; });
      if (job.rig) this.cockpit.rig.visible = true;
      const meshes = shaderSelection(job.roots ?? [this.scene], camera, !!job.roots).children.slice();
      // pedazos de 4 mallas hasta 2 programas nuevos o 5 ms; el orden de la selección se mantiene entre cuadros
      while (job.at < meshes.length && nProg() - p0 < 2 && performance.now() - t0 < 5) {
        const part = new THREE.Group();
        for (const m of meshes.slice(job.at, job.at + 4)) part.add(m);
        job.at += 4;
        r.compile(part, camera, this.scene);
      }
      if (job.at >= meshes.length) this.eventQueue.shift();
    } finally {
      job.lights.forEach((l, i) => { l.visible = was[i]; });
      this.cockpit.rig.visible = wasRig;
      if (job.rt) r.setRenderTarget(null);
    }
    this.eventProgs = nProg();
  }

  /** Configura la vista y sus luces sin dibujar ni capturar reflejos. */
  prepareFrame(sim: Simulation) { this.renderFrame(sim, 0, true); }

  /** Avanza sólo el trabajo pendiente del cielo (sin dibujar la vista que todavía se está compilando) y pide el campo de
   *  estrellas: listo cuando el cielo está horneado y llegaron las estrellas de este sistema. */
  preloadSky(sim: Simulation): boolean {
    this.buildStars(sim);
    const sid = sim.ship.systemId === 'transito' ? sim.warp.transit?.fromSystem ?? 'hr7703' : sim.ship.systemId;
    return this.sky.ready && (this.starsSys === sid || !sim.u.catalog);
  }

  /** Sólo el precargador dibuja mientras preloading está activo. */
  preloadFrame(sim: Simulation) { this.renderFrame(sim, 0); }

  private renderFrame(sim: Simulation, dtReal: number, prepareOnly = false) {
    this.buildStars(sim, prepareOnly);
    if (this.post) { this.post.sun.on = false; this.post.veil.k = 0; }   // el destello se vuelve a pedir si la estrella está a la vista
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
    // clima del pliegue (tormentas, calmas, sacudones) y envolvente del viaje; el túnel ya no se dibuja (lensMode): el
    // tránsito se ve como la esfera del plegado con su lente
    this.tunnel.update(sim.warp.phase === 'transit' || inTransit, Math.min(0.05, dtReal), shipQ, sim.warp.transit ? transitProgress(sim.warp.transit, sim.t) : 0.5);
    // plegado del espacio: al final de la formación, todo el tránsito (con la lente) y al llegar (deforma cielo, estrellas y astros)
    const inWarp = sim.warp.phase === 'transit' || inTransit;
    this.fold.update(sim.warp, Math.min(0.05, dtReal), shipQ, this.tmpFoldAxis.set(1, 0, 0).applyQuaternion(shipQ), this.external ? this.camera.position : null, inWarp ? this.tunnel.intensity : 1, inWarp ? this.tunnel.storm : 0, sim.warp.transit ? transitEnd(sim.warp.transit) - sim.t : Infinity);
    if (!prepareOnly && !this.preloading) this.prepareArrival(sim);
    if (this.stars) this.stars.children[0].visible = false;
    this.foldForming = sim.warp.phase === 'forming';
    if (sim.warp.plan && !this.preloading) this.foldWarm = true;
    { const k = this.fold.k, sm = THREE.MathUtils.smoothstep; this.cockpit.hud.fade = inTransit ? sm(k, 0.76, 1) : 1 - sm(k, 0.04, 0.35); }
    this.cockpit.warpFlash = Math.max(this.tunnel.flash, this.fold.flash);
    this.cockpit.warpEnv = this.tunnel.intensity;
    // vista externa: lente de 42° (menos distorsión que el gran angular de la cabina)
    const fovNow = this.external ? 42 : this.fovDeg;
    if (Math.abs(this.camera.fov - fovNow) > 0.01) { this.camera.fov = fovNow; this.camera.updateProjectionMatrix(); }
    // exterior de la nave: radiadores, anillo, tobera y pluma, antena, luces (sólo se ve en la vista externa)
    if (outside) { this.exterior.setCamera(this.camera.position); this.exterior.update(sim, Math.min(0.1, dtReal), performance.now() / 1000); }
    this.exterior.updateJets(sim, Math.min(0.1, dtReal), performance.now() / 1000, this.camera.position);

    for (const o of this.bodies.values()) o.visible = false;
    this.starGlow.visible = false;
    this.sunHalo.visible = false;
    this.corona.mesh.visible = false;
    // el tinte frío del espacio plegado entra y sale con el plegado
    this.sky.color.setRGB(1 - 0.15 * this.fold.a, 1 - 0.1 * this.fold.a, 1 + 0.1 * this.fold.a);
    this.foldBodies = null;
    if (inTransit) {
      // dentro de la burbuja: el cielo del sistema de partida, deformado por el plegado y su lente (warpFold.ts), que
      // también lo hace girar y fluir; sólo un tinte frío
      if (this.stars) { this.stars.visible = true; this.stars.rotation.set(0, 0, 0); }
      this.renderer.setClearColor(0x000000);
      this.planetShine.intensity = 0;
      this.skyFill.intensity = this.skyFillK * 0.4;
      this.cockpit.sunDirLocal = null;
      this.sunWorld = null; this.updateFlare();
      if (this.post) this.post.sun.on = false;
      this.adaptEyes(dtReal);
      if (!prepareOnly) this.finish(dtReal);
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
    const half = ext ? Math.round(Math.max(7, Math.min(70, this.extS.dist * 0.7 + this.extS.target.length() * 0.3))) : rs ? rs.shadowHalf : 2.1, reach = ext ? 60 : rs ? rs.shadowHalf * 2 : 5;
    this.shipShadowHalf = half;
    // con una estación en el encuadre de la sombra, lo fija fitStationShadow (más abajo, cuando ya se ubicaron los cuerpos)
    const stFit = ext && !!this.stShadow;
    if (!stFit && (sc.right !== half || sc.layers.mask !== (ext ? 1 : 1 << COCKPIT_LAYER))) {
      sc.left = -half; sc.right = half; sc.top = half; sc.bottom = -half; sc.near = 0.1; sc.far = reach * 2;
      sc.layers.set(ext ? 0 : COCKPIT_LAYER);
      this.sunLight.shadow.bias = ext ? -0.0006 : -0.0004; this.sunLight.shadow.normalBias = ext ? 0.04 : 0.01;
      sc.updateProjectionMatrix();
      this.shadowDirty = true;   // encuadre nuevo: el mapa anterior ya no sirve
    }
    let focus: THREE.Vector3;
    if (ext) { const f = qRotate(s.q, { x: this.extS.target.x, y: this.extS.target.y, z: this.extS.target.z }); focus = this.tmpFocus.set(f.x, f.y, f.z); }
    else if (rs) focus = this.tmpFocus.copy(this.camera.position);
    else focus = rig.position;
    this.sunLight.target.position.copy(focus);
    this.sunLight.position.set(focus.x + sd.x * reach, focus.y + sd.y * reach, focus.z + sd.z * reach);
    this.sunLight.target.updateMatrixWorld();
    const shine = this.shine;
    shine.k = 0; shine.dir.x = 1; shine.dir.y = 0; shine.dir.z = 0; shine.col[0] = shine.col[1] = shine.col[2] = 1;
    this.bigBodyPx = 0;
    this.tmpShipQ.copy(shipQ).invert();
    this.cockpit.sunDirLocal = this.tmpSunDir.set(sd.x, sd.y, sd.z).applyQuaternion(this.tmpShipQ);
    const lumFactor = Math.min(3, Math.max(0.15, ((sys.star.lum ?? 3.8e26) / (4 * Math.PI * dStar * dStar)) / 400));
    // eclipse: la sombra del planeta apaga el sol (con penumbra: fracción iluminada del disco)
    const illum = Math.max(0, Math.min(1, sim.illumination));
    this.sunLight.intensity = (1.2 + lumFactor) * illum;
    // relleno del cielo: el polo «cielo» apunta al sol; en eclipse queda sólo la parte fría (la del cielo)
    this.skyFill.position.set(sd.x, sd.y, sd.z);
    this.skyFill.intensity = rs ? 0 : this.skyFillK * (0.45 + 0.55 * illum);
    // afuera, el relleno parejo casi no existe (en el vacío no hay cielo que ilumine): la luz clave es el sol, el lado en
    // sombra lo modelan el cielo orientado, el contraluz, el planeta y los reflejos del entorno (no un gris uniforme)
    this.ambient.intensity = ext && !rs ? this.ambientExt : 0.18;
    if (illum < 0.02) this.cockpit.sunDirLocal = null;
    this.sunWorld = illum < 0.02 ? null : this.sunWorldV.set(sd.x, sd.y, sd.z);
    this.sunLight.color.setRGB(...blackbodyRGB(sys.star.teff ?? 5000));
    // luz del Sol para las plumas del RCS (se ven por la luz que dispersan; en eclipse casi desaparecen)
    RCS_SUN.dir.set(sd.x, sd.y, sd.z); RCS_SUN.col.copy(this.sunLight.color).multiplyScalar(this.sunLight.intensity);
    const vpH = this.renderer.domElement.height || 800;
    const pxPerRad = vpH / (this.fovDeg * Math.PI / 180);
    this.nearBodyD = Infinity;
    for (const b of sys.order) {
      const ret = retardedState(sys, b.id, s.r, t);
      const rel = sub(ret.r, s.r);
      const d = len(rel);
      // la dirección del sol desde el cuerpo se pedía dos veces por planeta (fase y sombreado)
      const toStarB = sub(starPos, ret.r), sunFromB = norm(toStarB), dB = len(toStarB);
      const angPx = (2 * b.radius / d) * pxPerRad;
      let visible = false;
      if (b.kind === 'star') visible = true;
      else if (b.kind === 'station' || b.kind === 'probe') visible = d < (b.radius > 100 ? 250e3 : 60e3) && reflectedFlux(sys, b, ret.r, s.r, ret.tEmit) > 0;
      else visible = angPx > 0.6 || appMag(reflectedFlux(sys, b, ret.r, s.r, ret.tEmit)) < 6.5;
      // luz reflejada por planetas y lunas cercanos (albedo × ángulo sólido × fase)
      if (b.kind !== 'star' && b.kind !== 'station' && b.kind !== 'probe' && d > b.radius) {
        const phase = Math.max(0, (1 - (rel.x * sunFromB.x + rel.y * sunFromB.y + rel.z * sunFromB.z) / d) / 2);
        const k = b.surface.albedo * (b.radius / d) ** 2 * phase;
        if (k > shine.k) {
          // relleno cálido de los cuerpos que devuelven luz al casco: color real de su superficie (paleta)
          shine.k = k; shine.dir.x = rel.x / d; shine.dir.y = rel.y / d; shine.dir.z = rel.z / d;
          const sc = shineColor(b); shine.col[0] = sc[0]; shine.col[1] = sc[1]; shine.col[2] = sc[2];
        }
      }
      if (!visible) continue;
      if (b.kind !== 'star') this.nearBodyD = Math.min(this.nearBodyD, Math.max(1, d - b.radius));
      const o = this.bodyMesh(b);
      o.visible = true;
      o.position.copy(this.toScene(rel));
      const k = this.sizeScale(d);
      if (b.kind === 'station' || b.kind === 'probe') o.scale.setScalar(Math.max(1, k));
      else if (b.kind === 'star') {
        // la estrella del sistema: disco resuelto con un radio mínimo visible (≈ 4 px, sumado en cuadratura al real): a
        // 1 UA el disco de 3 px desaparecía bajo el resplandor y se leía como una mancha; así se ve como disco, con su
        // limbo y la corona alrededor (de cerca el tamaño es el real)
        const rPx = Math.max(1e-6, b.radius / d * pxPerRad);
        o.scale.setScalar(b.radius * k * Math.hypot(rPx, STAR_MIN_PX) / rPx);
      } else o.scale.setScalar(Math.max(b.radius * k, (d * k) * 0.0015 / pxPerRad * 2));
      // recién llegada de un salto: lo que todavía se está compilando aparece cuando está, con el espacio desplegándose
      if (this.fold.k > 0 && this.arrivalPending(b.id)) { o.visible = false; continue; }
      const pv = this.planetVis.get(b.id);
      if (pv) this.bigBodyPx = Math.max(this.bigBodyPx, angPx);
      if (pv?.far) this.pickPlanetMaterial(pv, angPx);
      // subdivisión de la esfera según su tamaño en pantalla (al menos el tamaño mínimo con que se dibuja)
      pv?.setLod(Math.max(3, angPx), pxPerRad * b.radius / Math.max(1, d - b.radius)); this.starVis.get(b.id)?.setLod(Math.max(3, Math.hypot(angPx, 2 * STAR_MIN_PX)));
      if (pv && b.parent) {
        // orientación: polo (+Y) perpendicular al plano orbital, meridiano 0 (+X) hacia el padre en los acoplados por
        // marea; los que rotan giran con su período (las bandas de los gaseosos se ven pasar)
        const pp = sys.posOf(b.parent, ret.tEmit); const dirP = norm(sub(pp, ret.r));
        // polo: perpendicular al plano orbital, inclinado por la oblicuidad (fija en el espacio: las estaciones)
        // el eje real si se conoce (planetas del Sol, polos de la IAU); los acoplados por marea, el eje de su órbita (así el
        // meridiano 0 mira al planeta y el hemisferio delantero queda a 90° O, como en los mapas reales)
        const Y = this.tmpBodyY.set(0, 0, 1);
        const obl = b.surface.obliquity ?? 0;
        if (b.surface.pole) { const pw = qRotate(sys.def.plane, b.surface.pole); Y.set(pw.x, pw.y, pw.z); }
        else if (b.surface.tidallyLocked) {
          const sb = sys.stateOf(b.id, ret.tEmit), sp = sys.stateOf(b.parent, ret.tEmit);
          const h = cross(sub(sb.r, sp.r), sub(sb.v, sp.v)); const hl = len(h);
          if (hl > 0) Y.set(h.x / hl, h.y / hl, h.z / hl);
        } else if (obl) Y.applyAxisAngle(this.axisX, obl);
        const X = this.tmpBodyX.set(dirP.x, dirP.y, dirP.z); X.addScaledVector(Y, -X.dot(Y)); if (X.lengthSq() < 1e-8) X.set(1, 0, 0).addScaledVector(Y, -Y.x); X.normalize();
        const rp = b.surface.rotationPeriod;
        if (rp && !b.surface.tidallyLocked) X.applyAxisAngle(Y, ((t / rp) % 1) * Math.PI * 2);
        const Zb = this.tmpBodyZ.crossVectors(X, Y);
        o.quaternion.setFromRotationMatrix(this.tmpBodyM.makeBasis(X, Y, Zb));
        // luz: dirección real del cuerpo a su estrella, con la irradiancia a SU distancia (no a la de la nave)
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
          // (≈ física, con un margen para el ojo adaptado; la cara nocturna de una luna no se lava en gris)
          fillCol = sunCol.clone().multiplyScalar(Math.min(0.22, par.surface.albedo * (par.radius / dp) ** 2 * phaseP * 2));
          { const pc = shineColor(par); fillCol.r *= pc[0]; fillCol.g *= pc[1]; fillCol.b *= pc[2]; }   // con el color del planeta
        }
        pv.update(this.tmpBodySun.set(sunFromB.x, sunFromB.y, sunFromB.z), sunCol, t, fillDir, fillCol);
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
        // (el brazo de los depósitos planifica con la nave y su estado: alas de radiadores y puestos con tanque)
        if (s.docked === b.id) {
          const sv = this.dockSvc, dm = sv.demand!;
          sv.model = s.model ?? 'golondrina'; sv.state.wings = s.radDeployed ? 'deployed' : 'stowed'; sv.state.tankSlots = s.tankSlots;
          // lo que el brazo tiene que atender: los trasvases y, con el cambio de tanques en curso, el puesto que toca
          dm.lh2 = so.feedLH2; dm.n2h4 = so.feedN2H4; dm.swapSlot = so.swap ? depotSwapSlot(s) : null;
        }
        stM.setDocked(s.docked === b.id, performance.now() / 1000, s.docked === b.id ? this.dockSvc : undefined);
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
        // corona (escala con el disco) y destello (tamaño fijo en pantalla según el brillo aparente; con «resplandor»)
        const flux = ((b.lum ?? 3.828e26) / 3.828e26) / (d / 1.496e11) ** 2;
        this.corona.update(o.position, o.scale.x, d * k, pxPerRad, flux, blackbodyRGB(b.teff ?? 5000), this.glow, b.id === sys.star.id ? illum : 1);
        if (b.id === sys.star.id) this.sunGlare(o, flux, illum * this.fold.glare, blackbodyRGB(b.teff ?? 5000));
      }
    }
    this.fitStationShadow(sd, focus);
    // los astros se ven a través del pliegue, como el cielo (foldSky.ts); al llegar, cuando ya están sus programas
    if (this.fold.k > 0 || sim.warp.phase === 'forming') {
      if (this.arrival?.sid !== s.systemId || !this.arrivalPending()) this.foldBodies = { key: s.systemId, objects: [...this.bodies.values()].filter(o => o.visible).concat(this.corona.mesh.visible ? [this.corona.mesh] : []), near: Math.max(0.5, Math.min(1e6, 0.2 * this.toScene({ x: this.nearBodyD, y: 0, z: 0 }).length())) };
    }
    // su luz se apaga de a poco mientras el espacio se cierra alrededor de la nave
    this.sunLight.intensity *= 0.3 + 0.7 * this.fold.light; shine.k *= this.fold.light;
    this.skyFill.intensity = THREE.MathUtils.lerp(this.skyFillK * 0.4, this.skyFill.intensity, this.fold.light);
    this.planetShine.intensity = Math.min(1.5, this.sunLight.intensity * shine.k * 3);
    this.planetShine.color.setRGB(...shine.col);
    this.planetShine.target.position.copy(rig.position);
    this.planetShine.position.set(rig.position.x + shine.dir.x * 4, rig.position.y + shine.dir.y * 4, rig.position.z + shine.dir.z * 4);
    this.planetShine.target.updateMatrixWorld();
    // exterior: el polo «cielo» de la hemisférica apunta al planeta; su color, la luz del sol devuelta por la superficie
    this.planetFill.position.set(shine.dir.x, shine.dir.y, shine.dir.z);
    this.planetFill.color.setRGB(...shine.col).multiply(this.sunLight.color);
    this.planetFill.intensity = rs ? 0 : Math.min(1.4, this.sunLight.intensity * shine.k * this.planetFillK);
    // contraluz: desde atrás del sujeto (visto desde la cámara) y del lado contrario al sol
    if (ext && !rs) {
      const v = this.tmpRimV.copy(focus).sub(this.camera.position).normalize();
      const opp = this.tmpRimOpp.set(-sd.x, -sd.y, -sd.z);
      const side = opp.addScaledVector(v, -opp.dot(v));
      if (side.lengthSq() < 1e-4) side.copy(this.camera.up).addScaledVector(v, -this.camera.up.dot(v));
      const L = side.normalize().multiplyScalar(0.85).addScaledVector(v, 0.55).normalize();
      this.rimLight.target.position.copy(focus);
      this.rimLight.position.copy(focus).addScaledVector(L, 10);
      this.rimLight.target.updateMatrixWorld();
      this.rimLight.intensity = this.rimK * (0.4 + 0.6 * illum);
    } else this.rimLight.intensity = 0;
    if (this.external && !prepareOnly) this.updateEnv(sim);
    this.updateFlare();
    this.adaptEyes(dtReal);
    // ambiente interior: de noche, rojo y más tenue
    // luz rebotada: con el sol entrando por el parabrisas y el techo vidriado, las superficies iluminadas rellenan el
    // resto de la cabina (más fuerte cuanto más alto y adelante está el sol, y con su color)
    const sl = this.cockpit.sunDirLocal;
    const sunIn = sl ? Math.max(0, Math.min(1, (sl.z + 0.25) * 1.3)) * Math.max(0, Math.min(1, sl.x + 0.7)) * Math.min(1, this.sunLight.intensity / 2.5) : 0;
    this.bounceK += (sunIn - this.bounceK) * Math.min(1, dtReal * 3);
    const tone = this.interiorTone;
    tone.lerp(this.cockpit.night ? AMB_NIGHT : AMB_DAY, Math.min(1, dtReal * 4));
    if (this.bounceK > 0.01) tone.lerp(this.tmpBounce.copy(this.sunLight.color).multiplyScalar(0.55).lerp(AMB_DAY, 0.35), this.bounceK * 0.7);
    // de arriba ~1,5× el tono, de abajo ~0,4× (luz con dirección: los planos de arriba claros, los de abajo hundidos); la luz rebotada del
    // sol que entra por el parabrisas llega sobre todo de abajo y adelante (el tablero iluminado): achica la diferencia
    const ia = this.interiorAmbient;
    ia.color.copy(tone).multiplyScalar(1.5 - 0.3 * this.bounceK);
    ia.groundColor.copy(tone).multiplyScalar(0.4 + 0.4 * this.bounceK);
    const upW = this.tmpSun.set(0, 0, 1).applyQuaternion(rig.quaternion);
    ia.position.copy(upW);
    // (de día algo más: con la oclusión ambiental el relleno ya no es plano, los rincones y marcos se hunden solos)
    ia.intensity += ((this.cockpit.night ? 0.045 : 0.12) + 0.22 * this.bounceK - ia.intensity) * Math.min(1, dtReal * 4);
    if (!prepareOnly) {
      // La captura usa las luces de ESTA vista, ya actualizadas (también durante la precarga).
      if (room && room.envDirty) room.captureEnv(this.renderer, this.scene, this.getPmrem());
      this.finish(dtReal);
    }
  }

  /** Compila las pasadas reales de la vista antes del primer cuadro. No incluye otras salas ocultas. */
  async prepareView(sim: Simulation): Promise<void> {
    this.prepareFrame(sim);
    const r = this.renderer, camera = this.camera.clone();
    if (this.external) {
      this.prepareEnvFormat();
      // PMREM dibuja el entorno con capa 0, destino lineal y sin nave/partículas.
      const hidden = this.environmentHidden(), was = hidden.map(o => o.visible);
      try {
        hidden.forEach(o => { o.visible = false; });
        camera.layers.set(0);
        await compileCapture(r, this.scene, camera);
      } finally { hidden.forEach((o, i) => { o.visible = was[i]; }); }
      this.updateEnv(sim); // asigna el mapa definitivo antes de compilar los materiales del exterior
    }
    const room = this.currentRoom;
    if (room) {
      await room.prepareEnv(r, this.scene, this.getPmrem());
      room.captureEnv(r, this.scene, this.getPmrem());
    }
    // cada vista compila la cabina con su convención de profundidad (también lo oculto: lo recorre compileSelection)
    this.syncCabinDepth(true);
    // La cámara normal termina cada cuadro en capa 0: compileAsync de toda la escena mezclaba los
    // materiales de cabina/salas con las luces del exterior. Cada selección conserva su propia capa.
    for (const layer of [0, COCKPIT_LAYER, GLASS_LAYER]) {
      camera.layers.set(layer);
      await compileSelection(r, this.scene, camera);
    }
    if (this.external) {
      camera.layers.set(0);
      await compileSelection(r, this.scene, camera, [this.shipMesh], true);
      // El interior también se ve por el vidrio al acercar la cámara exterior. Con la cabina en profundidad normal
      // esa pasada usa una variante propia de cada material, que se compila de fondo (ver warmEventLights).
      if (!this.cabinStd) {
        camera.layers.set(COCKPIT_LAYER);
        const wasRig = this.cockpit.rig.visible;
        try {
          this.cockpit.rig.visible = true; // incluye sus luces, igual que passes() al mirar por el vidrio
          await compileSelection(r, this.scene, camera, [this.cockpit.model.group], true);
        } finally { this.cockpit.rig.visible = wasRig; }
      }
    }
  }

  /** Recursos de uso posterior concretos, no un barrido de todos los materiales ocultos. */
  async prepareEffects(): Promise<void> { await this.prepareFlightEffects(); await this.prepareCabinEffects(); }
  /** Chorros, partículas y túnel del pliegue: no cambian de vista, se compilan de fondo ya jugando. */
  async prepareFlightEffects(): Promise<void> {
    const camera = this.camera.clone();
    camera.layers.set(0);
    await compileSelection(this.renderer, this.scene, camera, [this.fx.group, this.tunnel.group, this.fold.group, this.exterior.jets], true);
  }
  /** Lo oculto de la cabina (luces del equipo y el HUD): antes de entrar. */
  async prepareCabinEffects(): Promise<void> {
    const camera = this.camera.clone();
    camera.layers.set(COCKPIT_LAYER);
    this.syncCabinDepth(true);
    await compileSelection(this.renderer, this.scene, camera, [this.cockpit.rig, this.cockpit.hud.group], true);
  }

  /**
   * Pide, sin esperar, todos los programas de la cabina (las selecciones de prepareView y prepareCabinEffects) y los de
   * los espejos del parabrisas: el Reflector dibuja la capa de la cabina a un destino de coma flotante, sin curva
   * fílmica, que es otra variante de cada material y se compilaba sincrónica en el primer cuadro (≈ 2 s; 10 s la
   * primera vez). La precarga lo llama apenas está armada la escena: los programas (el del planeta rocoso tarda 6–10 s)
   * se compilan de fondo mientras llegan las estrellas y se suben las texturas. Devuelve los materiales a esperar.
   */
  kickCabinPrograms(): Set<THREE.Material> {
    const r = this.renderer, camera = this.camera.clone(), all = new Set<THREE.Material>();
    const add = (s: Set<THREE.Material>) => { for (const m of s) all.add(m); };
    this.syncCabinDepth(true);
    for (const layer of [0, COCKPIT_LAYER, GLASS_LAYER]) { camera.layers.set(layer); add(kickSelection(r, this.scene, camera)); }
    camera.layers.set(COCKPIT_LAYER);
    add(kickSelection(r, this.scene, camera, [this.cockpit.rig, this.cockpit.hud.group], true));
    const target = r.getRenderTarget();
    this.eventRT ??= new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });   // como el del Reflector
    try { r.setRenderTarget(this.eventRT); add(kickSelection(r, this.scene, camera)); }
    finally { r.setRenderTarget(target); }
    r.getContext().flush();   // que el navegador empiece ya, sin esperar al próximo cuadro
    return all;
  }

  /** Vistas ya preparadas (programas y entornos): 'cabina' al entrar; 'ext' y 'sala:<id>' la primera vez que se piden. */
  readonly prepared = new Set<string>();

  /**
   * Entorno negro del exterior y las estaciones, del mismo formato que el definitivo. Va antes de compilar la cabina: las
   * estaciones se ven por el parabrisas y, con el mapa ya puesto, su programa no cambia al capturar el entorno real.
   * (La estación también entra en el cubo. Si se compila sin envMap en la primera captura, la siguiente, ya con
   * reflejos, crea otra tanda de programas durante el juego.)
   */
  prepareEnvFormat() {
    if (this.envRT) return;
    this.envRT = blackEnvironment(this.renderer, this.getPmrem());
    this.exterior.setEnv(this.envRT.texture, 0);
    for (const st of this.stations.values()) st.setEnv(this.envRT.texture, 0);
  }

  /** Cielo horneado sin conexión del sistema actual (public/sky): si está, el horneado no compila nada. */
  async loadBakedSky(sim: Simulation): Promise<boolean> {
    if (this.sky.ready) return true;
    const sid = sim.ship.systemId === 'transito' ? sim.warp.transit?.fromSystem ?? 'hr7703' : sim.ship.systemId;
    const baked = await loadBakedSky(sid, this.renderScale);
    return !!baked && this.sky.useBaked(baked, this.renderScale);
  }

  /**
   * De fondo, ya jugando: arranca en paralelo la compilación de los programas de la vista exterior (las mismas selecciones
   * que prepareView), sin dibujarla. Cada tramo pone la vista, pide la compilación y la saca en la misma tarea: ningún
   * cuadro del juego la ve cambiada. Al pedir la vista, prepareView encuentra los programas listos.
   */
  async warmExterior(sim: () => Simulation): Promise<void> {
    const r = this.renderer;
    const segment = (fn: (camera: THREE.Camera) => Set<THREE.Material>) => this.warmSegment(sim, true, null, fn);
    this.prepareEnvFormat();
    await segment(camera => {
      const hidden = this.environmentHidden(), was = hidden.map(o => o.visible);
      try { hidden.forEach(o => { o.visible = false; }); camera.layers.set(0); return kickCapture(r, this.scene, camera); }
      finally { hidden.forEach((o, i) => { o.visible = was[i]; }); }
    });
    for (const layer of [0, COCKPIT_LAYER, GLASS_LAYER]) await segment(camera => { camera.layers.set(layer); return kickSelection(r, this.scene, camera); });
    await segment(camera => { camera.layers.set(0); return kickSelection(r, this.scene, camera, [this.shipMesh], true); });
    if (!this.cabinStd) await segment(camera => {
      camera.layers.set(COCKPIT_LAYER);
      const wasRig = this.cockpit.rig.visible;
      try { this.cockpit.rig.visible = true; return kickSelection(r, this.scene, camera, [this.cockpit.model.group], true); }
      finally { this.cockpit.rig.visible = wasRig; }
    });
  }

  /** Igual que warmExterior, para la sala de mando de la estación donde está acoplada la nave (la construye si falta). */
  async warmRoom(sim: () => Simulation, id: string): Promise<void> {
    if (!ROOMS[id] || sim().ship.docked !== id) return;
    await this.loadRooms();
    if (!this.rooms.has(id)) {
      const room = this.buildRoom!(id);
      room.group.visible = false;
      this.rooms.set(id, room); this.scene.add(room.group);
    }
    const r = this.renderer, room = this.rooms.get(id)!;
    const segment = (fn: (camera: THREE.Camera) => Set<THREE.Material>) => this.warmSegment(sim, false, id, fn);
    await segment(() => room.kickEnv(r, this.scene, this.getPmrem()));
    for (const layer of [0, COCKPIT_LAYER, GLASS_LAYER]) await segment(camera => { camera.layers.set(layer); return kickSelection(r, this.scene, camera); });
  }

  /** Un tramo de la preparación de fondo: pone la vista, pide la compilación y la saca en la misma tarea; luego espera. */
  private warmSegment(sim: () => Simulation, external: boolean, room: string | null, fn: (camera: THREE.Camera) => Set<THREE.Material>): Promise<void> {
    const wasExt = this.external, wasRoom = this.stationView;
    let mats: Set<THREE.Material>;
    try {
      this.external = external; this.stationView = room;
      this.prepareFrame(sim());
      this.syncCabinDepth(true);
      mats = fn(this.camera.clone());
    } finally {
      this.external = wasExt; this.stationView = wasRoom;
      this.syncCabinDepth(true);
    }
    return programsReady(this.renderer, mats);
  }

  /**
   * Vista externa junto a una estación (a menos de ~700 m y dentro del cuadro), en Alta y Ultra: el encuadre de la sombra
   * del sol pasa a abarcar la estación y la nave, y los módulos, el anillo, los radios y las alas solares de la estación
   * proyectan sombra (sobre sí mismos y sobre la nave acoplada). El sesgo sigue al tamaño del texel. Sin estación cerca,
   * el encuadre queda el de la nave (más resolución sobre lo que se mira).
   */
  private fitStationShadow(sd: Vec3, focus: THREE.Vector3) {
    const sl = this.sunLight, sc = sl.shadow.camera as THREE.OrthographicCamera;
    let best: StationModel | null = null, bs: THREE.Sphere | null = null;
    if (this.external && sl.castShadow && this.tier >= 2 && PERF.stationShadows) {
      if (this.frustumFrame !== this.frameNo) {
        this.frustumFrame = this.frameNo;
        this.frustum.setFromProjectionMatrix(this.projView.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse), THREE.WebGLCoordinateSystem, this.camera.reversedDepth);
      }
      for (const st of this.stations.values()) {
        const g = st.group;
        if (!g.visible) continue;
        let loc = this.stSphere.get(st);
        if (!loc) {
          // esfera envolvente en el marco propio de la estación (se calcula una vez)
          g.updateMatrixWorld(true);
          const inv = g.matrixWorld.clone().invert(), box = new THREE.Box3();
          g.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && m.geometry) { m.geometry.computeBoundingBox(); box.union(m.geometry.boundingBox!.clone().applyMatrix4(m.matrixWorld.clone().premultiply(inv))); } });
          loc = box.getBoundingSphere(new THREE.Sphere());
          this.stSphere.set(st, loc);
          // sus piezas opacas pasan a proyectar sombra (la estación ya recibía la de la nave)
          g.traverse(o => { const m = o as THREE.Mesh, mt = m.material as THREE.Material | undefined; if (m.isMesh && mt && !Array.isArray(mt) && !mt.transparent && mt.depthWrite) m.castShadow = true; });
        }
        const ws = loc.clone().applyMatrix4(g.matrixWorld);
        if (ws.center.distanceTo(this.camera.position) - ws.radius > 700 || !this.frustum.intersectsSphere(ws)) continue;
        if (!bs || ws.center.distanceTo(this.camera.position) < bs.center.distanceTo(this.camera.position)) { best = st; bs = ws; }
      }
    }
    this.stShadow = best;
    if (!bs) return;
    // esfera que abarca la estación y lo que se mira de la nave
    const shipR = Math.max(12, this.shipShadowHalf * 0.5);
    const c = bs.center.clone(), d = focus.distanceTo(c);
    let R = bs.radius;
    if (d + shipR > R) { const R2 = (R + d + shipR) / 2; c.lerp(focus, (R2 - R) / Math.max(1e-6, d)); R = R2; }
    const half = Math.ceil(R * 1.02), reach = Math.ceil(R * 1.1 + 10);
    if (sc.right !== half || sc.far !== reach * 2) {
      sc.left = -half; sc.right = half; sc.top = half; sc.bottom = -half; sc.near = 0.1; sc.far = reach * 2;
      const texel = 2 * half / sl.shadow.mapSize.x;
      sl.shadow.normalBias = texel * 1.3; sl.shadow.bias = -0.00025;
      sc.updateProjectionMatrix();
      this.shadowDirty = true;
    }
    sl.target.position.copy(c);
    sl.position.set(c.x + sd.x * reach, c.y + sd.y * reach, c.z + sd.z * reach);
    sl.target.updateMatrixWorld();
  }

  /** Datos del destello del sol para el posproceso: posición en la imagen, radio del disco (en altos de pantalla),
   *  intensidad (crece con el logaritmo del brillo aparente; se apaga en eclipse y al salir del cuadro) y color. Lo que
   *  tapa al sol lo decide el posproceso mirando la imagen (marcos de la cabina, la nave, la estación). */
  private sunGlare(o: THREE.Object3D, flux: number, illum: number, rgb: [number, number, number]) {
    const ps = this.post?.sun;
    if (!ps) return;
    ps.on = false;
    const veil = this.post!.veil;
    veil.k = 0;
    if (!this.glow || illum < 0.02) return;
    const cam = this.camera, p = this.tmpSun.copy(o.position).project(cam);
    const dist = o.position.distanceTo(cam.position);
    const lf0 = Math.log10(Math.max(1e-6, flux));
    // velo del sol fuera de cuadro (sólo la cámara externa): ángulo entre el sol y el punto más cercano del borde
    if (this.external) {
      const sv = this.tmpSun.copy(o.position).sub(cam.position).normalize().transformDirection(cam.matrixWorldInverse);
      const tY = Math.tan(cam.fov * Math.PI / 360), tX = tY * cam.aspect;
      if (sv.z < -1e-3) {
        const nx = sv.x / -sv.z / tX, ny = sv.y / -sv.z / tY, e = Math.max(Math.abs(nx), Math.abs(ny));
        if (e > 1) {
          const cx = THREE.MathUtils.clamp(nx, -1, 1), cy = THREE.MathUtils.clamp(ny, -1, 1);
          const edgeDir = new THREE.Vector3(cx * tX, cy * tY, -1).normalize();
          const a = edgeDir.angleTo(sv);   // rad fuera del cuadro
          const kSun = THREE.MathUtils.clamp(0.6 + 0.22 * lf0, 0.12, 1.25);
          // dos escalas: la dispersión cercana (el sol apenas fuera del borde) y una cola amplia de las lentes y el parasol
          // que llega hasta ~60° afuera: un degradado tenue de exposición hacia el lado del sol (la luz «tiene un lado»)
          veil.k = kSun * Math.min(1, illum) * (0.8 * Math.exp(-a / 0.2) + 0.32 * Math.exp(-a / 0.55)) * THREE.MathUtils.smoothstep(e, 1.0, 1.15);
          // centro virtual: más allá del borde, en la dirección del sol (unidades de uv)
          const L = Math.hypot(nx, ny), off = 0.15 + a * 1.4;
          veil.x = (cx + nx / L * off) * 0.5 + 0.5; veil.y = (cy + ny / L * off) * 0.5 + 0.5;
          veil.col.setRGB(rgb[0], rgb[1], rgb[2]).lerp(new THREE.Color(1, 1, 1), 0.35);
        }
      }
    }
    const inFront = this.tmpSun.copy(o.position).sub(cam.position).dot(cam.getWorldDirection(new THREE.Vector3())) > 0;
    if (!inFront || !(dist > 0)) return;
    p.copy(o.position).project(cam);
    const edge = Math.max(Math.abs(p.x), Math.abs(p.y));
    const fade = 1 - THREE.MathUtils.smoothstep(edge, 1.0, 1.3);
    if (fade <= 0) return;
    const tanHalf = Math.tan(cam.fov * Math.PI / 360);
    ps.disc = Math.tan(Math.asin(Math.min(1, o.scale.x / dist))) / (2 * tanHalf);
    const lf = Math.log10(Math.max(1e-6, flux));
    // con el disco grande en pantalla (muy cerca de la estrella) la exposición es para el disco: el destello del
    // posproceso (que cubre el disco entero) se apaga y se ven el oscurecimiento del limbo, la red de supergranulación,
    // las manchas y la corona con sus serpentinas (si no, un círculo blanco); el destello propio de la corona sigue
    // (y ya con el disco apenas resuelto, de 2–5 px de radio, el núcleo del destello baja a poco más de la mitad: el disco con
    // su limbo y la corona propia de StarCorona se ven en lugar de una mancha blanca; quedan las puntas, más tenues)
    const rPx = ps.disc * (this.renderer.domElement.height || 800);
    const resolved = (1 - THREE.MathUtils.smoothstep(ps.disc, 0.022, 0.045)) * (1 - 0.45 * THREE.MathUtils.smoothstep(rPx, 1.8, 4.5));
    ps.k = THREE.MathUtils.clamp(0.6 + 0.22 * lf, 0.12, 1.25) * Math.min(1, illum) * fade * resolved;
    ps.x = p.x * 0.5 + 0.5; ps.y = p.y * 0.5 + 0.5;
    // el ojo y la cámara ven el sol casi blanco: el color de cuerpo negro, a medias
    ps.col.setRGB(rgb[0], rgb[1], rgb[2]).lerp(new THREE.Color(1, 1, 1), 0.55);
    ps.on = true;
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
    const p = this.flareP;
    if (this.external && this.glow && sun) {
      p.copy(cam.position).addScaledVector(sun, 1000).project(cam);
      // (delante de la cámara: por el signo de la dirección, no por la profundidad proyectada, que depende de la convención)
      if (sun.dot(cam.getWorldDirection(this.flareQ)) > 0 && Math.abs(p.x) < 1.15 && Math.abs(p.y) < 1.15) {
        // ¿la nave tapa el sol? Sin BVH, intersectar el casco entero cuesta decenas de miles de pruebas por cuadro:
        // se pregunta ocho veces por segundo y se usa el último resultado entre dos pruebas.
        const nowReal = performance.now() / 1000;
        if (nowReal - this.flareT > 0.125) {
          this.flareT = nowReal;
          this.flareRay.set(cam.position, sun); this.flareRay.camera = cam; this.flareRay.layers.set(0);
          this.flareBlocked = this.flareRay.intersectObject(this.shipMesh, true).some(h => (h.object as THREE.Mesh).isMesh && h.object.visible && !((h.object as THREE.Mesh).material as THREE.Material).transparent);
        }
        if (!this.flareBlocked) k = this.fold.glare * Math.min(1, 2.2 * Math.max(0, 1 - Math.hypot(p.x, p.y) / 1.8));
      }
    }
    for (const f of this.flare) {
      f.s.visible = k > 0.01;
      if (!f.s.visible) continue;
      const q = this.flareQ.set(p.x * f.t, p.y * f.t, 0.5).unproject(cam).sub(cam.position).normalize();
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
  private starLightColor = new THREE.Color();
  private updateEnv(sim: Simulation) {
    if (this.envRT && this.fold.k > 0 && this.arrivalPending()) return;   // el cubo dibuja los astros: se espera a que estén
    const now = performance.now() / 1000;
    // la estrella tiñe el relleno de todas las naves y depósitos; en eclipse se apaga como la luz directa
    const sys = sim.u.systems.get(sim.ship.systemId), rgb = blackbodyRGB(sys?.star.teff ?? 5778);
    setExteriorStarlight(this.starLightColor.setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace), sim.ship.systemId === 'transito' ? 0.4 : sim.illumination);
    if (PERF.lazyShadowEnv && this.envRT) {
      const s = sim.ship, moved = this.envPos ? len(sub(s.r, this.envPos)) : Infinity;
      const sunTurn = this.sunWorld && this.envSun ? this.sunWorld.angleTo(this.envSun) : 0;
      if (s.systemId === this.envSys && moved < Math.max(20, 0.003 * this.nearBodyD) && sunTurn < 0.0087 && now - this.envT < 30) return;
    } else if (now - this.envT < 2.5 && this.envRT) return;
    this.envT = now;
    this.envPos = { ...sim.ship.r }; this.envSys = sim.ship.systemId; this.envSun = this.sunWorld?.clone() ?? null;
    // sin las estrellas puntuales: en un cubo de 128 px cada una es un texel saturado que el prefiltrado no alcanza a
    // borrar y el metal y la MLI las devolvían como «luciérnagas» azules; queda la luz difusa de la galaxia, el sol y
    // los planetas (lo que de verdad ilumina)
    const hide = this.environmentHidden();
    const was = hide.map(o => o.visible);
    hide.forEach(o => { o.visible = false; });
    const exp = this.renderer.toneMappingExposure;
    const old = this.envRT;
    // la Vía Láctea y las nebulosas, más fuertes en el reflejo (sólo en el cubo): el metal y el aluminizado de la MLI
    // del lado en sombra toman un degradado tenue de la galaxia en vez de un negro sin forma (la luz real del cielo es
    // ínfima, pero la cámara y el ojo la integran sobre superficies especulares grandes)
    const skyWas = this.sky.color.clone();
    this.sky.color.multiplyScalar(this.envSkyBoost);
    this.envRT = this.getPmrem().fromScene(this.scene, 0.015, 1, 1e9, { size: 128 });
    this.sky.color.copy(skyWas);
    this.renderer.toneMappingExposure = exp;
    hide.forEach((o, i) => { o.visible = was[i]; });
    this.exterior.setEnv(this.envRT.texture, sim.ship.systemId === 'transito' ? 0.4 : 1);
    for (const st of this.stations.values()) st.setEnv(this.envRT.texture, 1);
    old?.dispose();
  }

  private environmentHidden(): THREE.Object3D[] {
    // los planetas y lunas de menos de medio píxel del cubo (≈ 0,35° de diámetro) no suman nada al reflejo, y dibujarlos
    // subía de golpe los mapas de un sistema entero (≈ 4 s en el Sistema Solar, al llegar de un salto)
    const dots = [...this.planetVis.keys()].map(id => this.bodies.get(id)!).filter(o => o.scale.x < 0.003 * o.position.length());
    return [...dots, this.fold.group, this.shipMesh, this.exterior.jets, this.fx.group, this.sunHalo, this.cockpit.hud.group,
      ...this.flare.map(f => f.s), ...(this.stars ? [this.stars] : [])];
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
    const cabin = this.external ? 0 : (ck.night ? 0.03 : 0.11) + 0.12 * ck.screenBright;
    const planet = Math.min(0.35, this.planetShine.intensity * 0.3);
    const target = Math.min(1.5, sunView + sunCabin + cabin + planet);
    this.adapt += (target - this.adapt) * Math.min(1, dt / (target > this.adapt ? 0.4 : 5));
    const k = THREE.MathUtils.clamp(1.3 - this.adapt * 1.15, 0.1, 1.3);
    // el cielo y las estrellas compensan el pie de curva del posproceso (si no, la Vía Láctea se hunde en el negro)
    const toe = this.post && PERF.postFx ? this.post.toe : 0;
    this.sky.toe = toe;
    if (this.stars) { const su = (this.stars.material as THREE.ShaderMaterial).uniforms; su.uBright.value = k; su.uToe.value = toe; }
    this.sky.color.multiplyScalar(THREE.MathUtils.clamp(k, 0.15, 1.2));
    // afuera, exposición medida sobre la nave o la estación (fotómetro del posproceso), como una cámara que expone para el
    // sujeto: un casco oscuro o metálico de espaldas al sol no queda hundido en el negro, y un casco blanco al sol no se
    // quema. Lenta (≈ 1 s) y acotada; con un planeta brillante en el cuadro no sube (no lo satura).
    const m = this.post?.meter;
    let want = 1;
    // (necesita la máscara de la pasada de oclusión: en Baja, sin oclusión, la exposición queda la fija)
    if (m && this.external && this.meterOn && PERF.ssao && (this.post!.quality.aoSamples ?? 0) > 0) {
      m.want = true; m.kNow = this.meterK;
      if (m.n !== this.meterN) {
        this.meterN = m.n;
        if (m.cov > 0.03 && Number.isFinite(m.logL)) {
          let k = m.k * this.meterKey / Math.pow(2, m.logL);
          // techo: blancos de la nave al sol casi saturados, o un planeta brillante que ocupa el cuadro
          // (un sujeto oscuro y grande, como una estación de espaldas al sol, no debe quemar por subir la exposición la
          // nave blanca acoplada a la luz de los reflectores: con una fracción chica ya casi saturada, no se sube más)
          if (m.hot > 0.006 || m.clip > 0.02) k = Math.min(k, m.k * (m.hot > 0.04 || m.clip > 0.06 ? 0.95 : 1));
          // un planeta de día detrás de la nave fija la exposición (como en las fotos desde la órbita: la Tierra con sus
          // tonos, no lavada; la nave queda donde caiga)
          const kMax = THREE.MathUtils.lerp(1.75, 1.05, THREE.MathUtils.smoothstep(m.bg, 0.04, 0.25));
          this.meterWant = THREE.MathUtils.clamp(k, 0.8, kMax);
        } else this.meterWant = 1;
      }
      want = this.meterWant;
    } else { this.meterN = -1; this.meterWant = 1; }
    this.meterK += (want - this.meterK) * Math.min(1, dt / 0.9);
    // el fondo no acompaña del todo la subida: el negro del espacio sigue hondo y las estrellas no se vuelven un velo
    // (sólo a medias: la Vía Láctea tiene que seguir dando profundidad detrás de la nave)
    if (this.external && this.meterK > 1) {
      const c = Math.pow(this.meterK, -0.35);
      this.sky.color.multiplyScalar(c);
      if (this.stars) (this.stars.material as THREE.ShaderMaterial).uniforms.uBright.value *= c;
    }
    // exposición para el sujeto: con la nave o la estación al sol ocupando buena parte del cuadro, el diafragma se cierra
    // para el casco y el fondo baja (como en cualquier foto real desde la órbita): las estrellas débiles desaparecen, las
    // brillantes quedan, y la Vía Láctea y las nebulosas pasan a un fondo tenue que no compite con la silueta
    {
      const cov = this.external && m && Number.isFinite(m.logL) ? m.cov : 0;
      const lit = Math.min(1, this.sunLight.intensity / 2.5);
      // (ya con un sujeto chico al sol en el cuadro el diafragma está cerrado para él: el campo débil se apaga y quedan
      // las estrellas brillantes, con más rango entre unas y otras; con el sujeto grande, el fondo baja más)
      const want = 1 - lit * (0.24 * THREE.MathUtils.smoothstep(cov, 0.004, 0.03) + 0.3 * THREE.MathUtils.smoothstep(cov, 0.04, 0.5));
      this.subjDim += (want - this.subjDim) * Math.min(1, dt / 0.9);
      if (this.subjDim < 0.999) {
        this.sky.color.multiplyScalar(this.subjDim);
        if (this.stars) (this.stars.material as THREE.ShaderMaterial).uniforms.uBright.value *= this.subjDim * this.subjDim;
      }
    }
    this.renderer.toneMappingExposure = this.userExposure * (1.1 - 0.22 * Math.min(1, this.adapt)) * (this.external ? 0.95 * this.meterK : 1);
  }
  /** Fotómetro de la vista externa (ver adaptEyes): encendido, luz de escena media buscada y estado. */
  meterOn = true; meterKey = 0.2;
  /** Intensidad de los rayos del sol en la cabina (luz de escena agregada junto al sol, ver PostFX.shaftK). */
  shaftK = 0.35;
  /** Dispersión del objetivo (fracción de toda la luz que va a la cola ancha del resplandor): vista externa y adentro. */
  scatterExt = 0.042; scatterIn = 0.012;
  private meterK = 1; private meterWant = 1; private meterN = -1;
  /** Atenuación del fondo (cielo y estrellas) por la exposición para el sujeto en la vista externa (1 = ninguna). */
  private subjDim = 1;

  private finish(dtReal: number) {
    this.commitScale();
    this.gpuBegin();
    const scaled = this.vpScale < 0.999;
    if (scaled) this.renderer.setViewport(0, 0, this.vw * this.vpScale, this.vh * this.vpScale);
    // con búfer propio, todo lo que sigue «en el lienzo» va a él; al terminar entrega la imagen en una textura
    const own = this.mainTarget?.begin() ? this.mainTarget : null;
    // en tránsito, el cielo y las estrellas se ven a través de los pliegues: su imagen reemplaza a la normal
    const skyV = this.sky.mesh.visible, starsV = this.stars?.visible ?? false;
    const lens = this.foldSky.update(this.renderer, this.scene, this.camera, this.sky.mesh, this.stars, this.fold, !this.preloading && (this.fold.k > 0 || this.foldForming), this.renderScale >= 0.8, this.sky.color, this.sky.toe, Math.min(0.05, dtReal), this.foldBodies);
    if (this.foldWarm) this.foldSky.warm(this.renderer, this.scene, this.camera);
    this.fold.lensReady = this.foldSky.ready;
    const bodyHid = lens >= 1 && this.foldBodies ? this.foldBodies.objects : [];
    bodyHid.forEach(o => { o.visible = false; });
    if (lens >= 1) { this.sky.mesh.visible = false; if (this.stars) this.stars.visible = false; }
    this.passes();
    this.sky.mesh.visible = skyV; if (this.stars) this.stars.visible = starsV; bodyHid.forEach(o => { o.visible = true; });
    let image: THREE.Texture | null = null;
    if (own) { const b = this.renderer.getDrawingBufferSize(this.tmpV2); image = own.end(Math.max(1, Math.round(b.x * this.vpScale)), Math.max(1, Math.round(b.y * this.vpScale))); }
    // posproceso: recompone la imagen (y la estira si la resolución dinámica la achicó); sin él, sólo el estirado
    if (this.post && PERF.postFx) {
      // vista externa en Alta y Ultra: FXAA suave también sobre el MSAA (antenas, celosías y bordes de paneles más
      // finos que un píxel, donde 4 muestras no alcanzan); en la cabina no, para no ablandar el texto del HUD
      this.post.edgeAA = this.msaa && this.external && this.tier >= 2;
      // rayos del sol a través del parabrisas: sólo adentro (cabina o sala), donde hay aire y polvo que dispersan; el
      // parasol bajado los corta como corta el resplandor
      this.post.shaftK = this.external ? 0 : this.shaftK * (1 - 0.85 * this.cockpit.visorSunBlock);
      // dispersión del objetivo (cola ancha del resplandor, sin umbral): afuera, el halo tenue de un casco al sol contra
      // el negro; adentro, apenas (las pantallas y el parabrisas no velan el tablero)
      this.post.scatter = this.external ? this.scatterExt : this.scatterIn;
      this.post.render(this.renderer, this.vpScale, this.vw, this.vh, dtReal, image);
    } else if (scaled || image) this.upscale(image);
    this.gpuEnd();
    if (!this.preloading) this.regulate(dtReal);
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
    this.syncCabinDepth();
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
    // con la estación proyectando sombra: sus partes móviles (anillo, alas que siguen al sol) cada 4 cuadros
    const shadowExt = shadowNow || (!!this.stShadow && this.frameNo % 4 === 0);
    if (this.external && shadowExt) r.shadowMap.needsUpdate = true;
    r.render(this.scene, this.camera);
    if (this.external) {
      // oclusión ambiental de la nave y de la estación cercana (radio según la distancia de la cámara). Si ningún
      // sujeto está en el encuadre, la pasada de normales, el AO y su desenfoque no aportan ni un nivel de color:
      // se omiten. El frustum es conservador (usa la esfera envolvente), así que no se pierde sombra visible.
      this.frustum.setFromProjectionMatrix(this.projView.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse), THREE.WebGLCoordinateSystem, this.camera.reversedDepth);
      // shipMesh y el grupo de la estación son Groups (sin geometría propia): el frustum prueba su caja envolvente
      const shipIn = this.frustum.intersectsBox(this.tmpBounds.setFromObject(this.shipMesh));
      const stationIn = !!this.stShadow && this.frustum.intersectsBox(this.tmpBounds.setFromObject(this.stShadow.group));
      if (shipIn || stationIn) {
        const roots: THREE.Object3D[] = [this.shipMesh];
        if (this.stShadow) roots.push(this.stShadow.group);
        this.aoPass(0, roots, THREE.MathUtils.clamp(this.extS.dist * 0.045, 1, this.stShadow ? 5 : 3));
      }
      // tijera: el vidrio, el interior y la máscara sólo se dibujan dentro del rectángulo de pantalla que ocupan los
      // vidrios. Con la profundidad logarítmica el sombreador escribe la profundidad y la GPU no puede descartar por
      // esténcil antes de sombrear; la tijera sí descarta antes (el interior pasa de ~7 ms a casi nada lejos de la cabina)
      const box = this.glassScreenBox();
      if (!box) { this.camera.layers.set(0); return; }
      const k = this.vpScale;   // con resolución dinámica por viewport, la imagen ocupa el rectángulo reducido
      r.setScissor(box.x * k, box.y * k, box.w * k, box.h * k); r.setScissorTest(true);
      // El interior de la cabina se ve a través de los vidrios con la misma geometría que ve el piloto. Antes se
      // dibujaba contra la profundidad del exterior y el casco cerrado ganaba el test: por eso se veía la chapa del
      // fuselaje dentro de la capota. Se dibuja sin espejos, reflejos ni simbología; el vidrio va al final.
      const showInterior = this.extS.dist < 120;   // con la tijera del vidrio, el costo lejos es casi nulo
      if (showInterior) {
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
        // Máscara por geometría: cada vidrio escribe el plano lejano en profundidad (sin color). El interior se dibuja
        // después con su test de profundidad normal, así que sólo pasa donde hay cristal; fuera de él queda la
        // profundidad del casco del pase de la nave y la cabina no puede asomar. Sin esténcil ni rectángulo tosco.
        this.glassDepthMask ??= new THREE.ShaderMaterial({
          colorWrite: false, depthWrite: true, depthTest: false,
          vertexShader: 'void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
          fragmentShader: `void main(){ gl_FragDepth = ${this.floatDepth ? '0.0' : '1.0'}; }`,
        });
        // Con esténcil, la máscara es exacta: sin él, el plano lejano se escribía en todo el vidrio aunque el casco lo
        // tapara (un vidrio del otro lado, visto a través del casco cercano) y el interior pasaba en cualquier píxel donde
        // quedara delante del casco: las paredes, el techo y el mamparo de la cabina, que en las esquinas superiores salen
        // unos centímetros del carenado redondeado, asomaban como planos negros. Ahora (1) los vidrios marcan el esténcil
        // sólo donde se ven (prueba de profundidad normal), (2) ahí se borra la profundidad y (3) el interior se dibuja
        // sólo donde está marcado. El lienzo y el búfer propio lo traen (PERF.mainStencil); si faltara, queda lo anterior.
        const tgt = r.getRenderTarget(), useStencil = tgt ? tgt.stencilBuffer : true;
        this.camera.layers.set(GLASS_LAYER);
        // (depthTest: false también apaga la escritura de profundidad en WebGL: con él la máscara no borraba nada y, en la
        // Hornero, el lomo del morro que cruza la cabina tapaba el interior. Tiene que pasar siempre; con la profundidad invertida, three.js r184
        // da vuelta también «siempre» y «nunca», así que ahí se le pide lo contrario)
        this.glassDepthMask.depthTest = useStencil; this.glassDepthMask.depthFunc = this.floatDepth ? THREE.NeverDepth : THREE.AlwaysDepth;
        if (useStencil) {
          this.glassStencil ??= new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide,
            stencilWrite: true, stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp });
          this.glassDepthMask.stencilWrite = true; this.glassDepthMask.stencilWriteMask = 0;
          this.glassDepthMask.stencilRef = 1; this.glassDepthMask.stencilFunc = THREE.EqualStencilFunc;
          r.clearStencil();
          this.scene.overrideMaterial = this.glassStencil;
          r.render(this.scene, this.camera);
        }
        this.scene.overrideMaterial = this.glassDepthMask;
        r.render(this.scene, this.camera);
        this.scene.overrideMaterial = null;
        const was = this.interiorHide.map(o => o.visible);
        this.interiorHide.forEach(o => { o.visible = false; });
        this.cockpit.rig.visible = true;
        const mats = useStencil ? this.interiorMaterials() : [];
        for (const m of mats) { m.stencilWrite = true; m.stencilWriteMask = 0; m.stencilRef = 1; m.stencilFunc = THREE.EqualStencilFunc; }
        this.camera.layers.set(COCKPIT_LAYER);
        try { r.render(this.scene, this.camera); }
        finally { for (const m of mats) { m.stencilWrite = false; m.stencilWriteMask = 0xff; m.stencilFunc = THREE.AlwaysStencilFunc; } }
        this.cockpit.rig.visible = false;
        this.interiorHide.forEach((o, i) => { o.visible = was[i]; });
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
    // oclusión de la cabina (marcos, tablero, consola, asiento): no en la sala de mando ni en el túnel de acople
    if (this.cockpit.rig.visible) this.aoPass(COCKPIT_LAYER, [this.cockpit.rig], 0.36);
    this.camera.layers.set(0);
  }

  /**
   * Pasada de normales y profundidad para la oclusión ambiental (ver effects.ts): sólo las raíces dadas (nave, estación o
   * cabina), sin lo transparente, los puntos, las líneas, los sprites ni lo que tiene su propio dibujo antes de
   * mostrarse (espejos, pantallas). El posproceso calcula la oclusión y la aplica en la composición.
   */
  private aoPass(layer: number, roots: THREE.Object3D[], radius: number) {
    const post = this.post, r = this.renderer;
    if (!post || !PERF.postFx || !PERF.ssao || this.transferFade > 0.98) return;
    const base = THREE.Object3D.prototype.onBeforeRender;
    const hide = this.aoHide; hide.length = 0;
    for (const c of this.scene.children) if (c.visible && !roots.includes(c)) hide.push(c);
    for (const root of roots) {
      let list = this.aoSkip.get(root);
      if (!list) {
        list = [];
        root.traverse(o => {
          const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
          const skip = (o as THREE.Points).isPoints || (o as THREE.Line).isLine || (o as THREE.Sprite).isSprite || (o as THREE.Light).isLight
            || o.onBeforeRender !== base || (!!m && (Array.isArray(m) ? m.some(x => x.transparent || !x.depthWrite || !x.colorWrite) : (m.transparent || !m.depthWrite || !m.colorWrite || m.blending === THREE.AdditiveBlending)));
          if (skip && o !== root) list!.push(o);
        });
        this.aoSkip.set(root, list);
      }
      for (const o of list) if (o.visible) hide.push(o);
    }
    if (!post.beginAO(r, this.vpScale)) return;
    for (const o of hide) o.visible = false;
    const t = Math.tan(this.camera.fov * Math.PI / 360);
    post.ao.tanY = t; post.ao.tanX = t * this.camera.aspect; post.ao.radius = radius;
    // la cabina, más suave en lo que da el sol (los marcos ya proyectan su sombra); afuera, el contacto entre módulos
    // en la cabina, además, un alcance en pantalla mayor (marcos y consolas a menos de un metro: el radio en píxeles es
    // grande) y más fuerza: los rincones del tablero, la base de los parantes y las juntas de los paneles se hunden
    post.ao.k = (layer === 0 ? 0.92 : 0.95) * this.aoScale; post.ao.intensity = layer === 0 ? 3.9 : 3.4;
    post.ao.reach = layer === 0 ? 0.07 : 0.13;
    const layersWas = this.camera.layers.mask;
    this.camera.layers.set(layer);
    this.scene.overrideMaterial = post.aoMat;
    r.render(this.scene, this.camera);
    this.scene.overrideMaterial = null;
    this.camera.layers.mask = layersWas;
    for (const o of hide) o.visible = true;
    post.endAO(r);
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

function glowTexture(): THREE.Texture {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d')!;
  const gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.08, 'rgba(255,255,255,0.8)');
  gr.addColorStop(0.25, 'rgba(255,255,255,0.18)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

export { add, scale };
