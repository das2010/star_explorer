import * as THREE from 'three';

/**
 * Destino propio de la imagen: la escena se dibuja en un búfer de coma flotante en lugar del lienzo de 8 bits.
 *
 * El lienzo del navegador guarda 8 bits por canal: la imagen que recibe el posproceso (resplandor, pie de curva,
 * gradación) ya viene redondeada, y las altas luces, que la curva fílmica aprieta contra el blanco, caben en un puñado
 * de niveles (entre 6 y 24 veces la luz de un gris medio hay unos 5 valores). Con 16 bits en coma flotante el
 * posproceso recupera la luz de escena de cada píxel sin escalones, y los degradados oscuros llegan enteros al tramado
 * final. Es además el paso previo para todo lo que necesita un búfer propio (otra profundidad, mezcla en luz lineal).
 *
 * Medido (Iris Xe, calidad Alta, 1600 × 900, GPU del cuadro entero con dev/shots/medir-gpu-cuadro.js): lienzo 54,6 ms,
 * búfer propio de 8 bits 54,1 ms, de coma flotante 57,5–59,5 ms. El búfer propio no cuesta; el formato flotante, ≈ 7 %:
 * la escena lo pide desde la calidad Alta.
 *
 * La imagen es la misma: los materiales siguen aplicando la curva fílmica y codificando en sRGB como sobre el lienzo, y
 * se usan los mismos programas (three.js decide el mapeo tonal y el espacio de color por el destino; el destino se
 * marca como uno «de presentación», igual que hace three.js con los de realidad virtual). Mientras está activo, pedir
 * el lienzo (setRenderTarget(null)) lleva al búfer propio, con el mismo viewport y la misma tijera: la escena, la
 * oclusión, los espejos y las sombras no cambian una línea.
 *
 * Lo único que cambia a la vista: el lienzo recorta a blanco después de cada mezcla y el búfer flotante no. Donde se
 * suman luces (el núcleo de una lámpara, el sol y su corona) y algo translúcido las cubre después (el tinte del
 * parabrisas), antes quedaba un gris; ahora siguen siendo luz, y el resplandor las toma como tales.
 *
 * Dos cosas de three.js r184 que acá se esquivan (y que hay que revisar al actualizarlo):
 *  · después de CADA render() en un destino con MSAA, three.js lo resuelve y marca sus muestras como descartables; la
 *    imagen se arma con varias pasadas (exterior, vidrios, cabina) sobre las mismas muestras. three.js decide por
 *    `samples` en el momento: se deja en 0 salvo mientras se enlaza el destino, y la resolución se hace acá, una vez;
 *  · la resolución copia directo a una textura del tamaño de la imagen (con resolución dinámica, el rectángulo de
 *    abajo a la izquierda): es la copia que antes hacía copyFramebufferToTexture, no una más.
 */
export class MainTarget {
  /** false si esta versión de three.js no expone lo que hace falta: se sigue dibujando en el lienzo. */
  ok = true;
  private rt: THREE.WebGLRenderTarget | null = null;
  private out: THREE.WebGLRenderTarget | null = null;
  private active = false;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly samples: number;
  private type: THREE.TextureDataType;
  private readonly canFloat: boolean;
  private readonly floatDepth: boolean;
  private stencil: boolean;
  private readonly real: (t: THREE.WebGLRenderTarget | null, face?: number, mip?: number) => void;
  private v4 = new THREE.Vector4();
  private v2 = new THREE.Vector2();

  constructor(renderer: THREE.WebGLRenderer, opts: { samples: number; float: boolean; floatDepth?: boolean; stencil?: boolean }) {
    this.renderer = renderer;
    this.floatDepth = !!opts.floatDepth;
    this.stencil = opts.stencil ?? true;
    const gl = renderer.getContext() as WebGL2RenderingContext;
    this.samples = Math.max(0, Math.min(opts.samples, gl.getParameter(gl.MAX_SAMPLES) as number));
    this.canFloat = renderer.extensions.has('EXT_color_buffer_float');
    this.type = opts.float && this.canFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;
    const real = this.real = renderer.setRenderTarget.bind(renderer) as MainTarget['real'];
    (renderer as unknown as { setRenderTarget: MainTarget['real'] }).setRenderTarget = (t, face, mip) => {
      if (this.active && this.rt && (t === null || t === this.rt)) this.bind(); else real(t, face, mip);
    };
  }

  /** ¿En coma flotante? (si la placa no puede dibujar en flotante queda en 8 bits, como el lienzo). */
  get float() { return this.type === THREE.HalfFloatType; }
  /** Cambia el formato (se rehace en el cuadro siguiente): 16 bits en coma flotante u 8 bits, como el lienzo. */
  setFloat(on: boolean) {
    const type = on && this.canFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;
    if (type === this.type) return;
    this.type = type; this.dispose();
  }

  private make(w: number, h: number) {
    this.rt?.dispose();
    const rt = this.rt = new THREE.WebGLRenderTarget(w, h, { type: this.type, samples: this.samples, depthBuffer: true, stencilBuffer: this.stencil, generateMipmaps: false });
    rt.texture.colorSpace = THREE.SRGBColorSpace;
    (rt as unknown as { isXRRenderTarget: boolean }).isXRRenderTarget = true;
    rt.resolveDepthBuffer = false; rt.resolveStencilBuffer = false;
    // profundidad de 32 bits en coma flotante (con esténcil): la que necesita la profundidad invertida para resolver
    // igual a centímetros que a millones de km. three.js elige el formato por el tipo de la textura de profundidad
    if (this.floatDepth) { const d = new THREE.DepthTexture(w, h, THREE.FloatType); if (this.stencil) d.format = THREE.DepthStencilFormat; rt.depthTexture = d; }
  }

  /** Enlaza el búfer propio con el viewport y la tijera que la escena le puso al lienzo. */
  private bind() {
    const r = this.renderer, rt = this.rt!, pr = r.getPixelRatio();
    const fit = (v: THREE.Vector4, to: THREE.Vector4) => to.set(Math.round(v.x * pr), Math.round(v.y * pr), Math.round(v.z * pr), Math.round(v.w * pr));
    fit(r.getViewport(this.v4), rt.viewport); fit(r.getScissor(this.v4), rt.scissor); rt.scissorTest = r.getScissorTest();
    rt.samples = this.samples;
    this.real(rt);
    rt.samples = 0;   // (ver arriba: sin resolución ni descarte al final de cada render())
  }

  /** Arma el búfer y hace un cuadro vacío: dice si esta versión de three.js lo deja como hace falta. */
  probe(): boolean { if (!this.begin()) return false; this.end(1, 1); return this.ok; }

  /** Empieza el cuadro: desde acá y hasta end(), el «lienzo» es el búfer propio. Devuelve false si no se pudo. */
  begin(): boolean {
    if (!this.ok) return false;
    const r = this.renderer, buf = r.getDrawingBufferSize(this.v2);
    if (!this.rt || this.rt.width !== buf.x || this.rt.height !== buf.y) this.make(buf.x, buf.y);
    this.active = true;
    this.bind();
    const p = r.properties.get(this.rt!) as { __webglFramebuffer?: WebGLFramebuffer; __webglMultisampledFramebuffer?: WebGLFramebuffer };
    if (!p.__webglFramebuffer || (this.samples > 0 && !p.__webglMultisampledFramebuffer)) {
      console.warn('mainTarget: three.js no armó el destino como se esperaba; se dibuja en el lienzo');
      this.ok = false; this.active = false; this.real(null);
      return false;
    }
    return true;
  }

  /**
   * Termina el cuadro: resuelve el rectángulo de w × h px (abajo a la izquierda) a una textura de ese tamaño y la
   * devuelve; el destino vuelve a ser el lienzo de verdad.
   */
  end(w: number, h: number): THREE.Texture {
    const r = this.renderer, gl = r.getContext() as WebGL2RenderingContext, st = r.state;
    if (!this.out || this.out.width !== w || this.out.height !== h) {
      this.out?.dispose();
      this.out = new THREE.WebGLRenderTarget(w, h, { type: this.type, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
      this.active = false; this.real(this.out); this.active = true;   // three.js lo arma al enlazarlo por primera vez
    }
    const src = r.properties.get(this.rt!) as { __webglFramebuffer: WebGLFramebuffer; __webglMultisampledFramebuffer?: WebGLFramebuffer };
    const dst = r.properties.get(this.out) as { __webglFramebuffer: WebGLFramebuffer };
    const from = src.__webglMultisampledFramebuffer ?? src.__webglFramebuffer;
    st.setScissorTest(false);   // la tijera también recorta las copias
    st.bindFramebuffer(gl.READ_FRAMEBUFFER, from);
    st.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dst.__webglFramebuffer);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    // lo dibujado ya está en la textura: las muestras y la profundidad no hacen falta hasta el próximo cuadro
    gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, this.stencil ? gl.DEPTH_STENCIL_ATTACHMENT : gl.DEPTH_ATTACHMENT]);
    this.active = false;
    this.real(null);   // (repone también el viewport y la tijera del lienzo)
    return this.out.texture;
  }

  dispose() { this.rt?.dispose(); this.out?.dispose(); this.rt = this.out = null; }
}
