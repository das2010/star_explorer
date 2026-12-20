// Ajustes del juego: panel que se abre desde el pulsador AJUSTES del tablero (o la tecla O).
// Reúne ayuda, sonido, vista y mando, expedición y la referencia de controles. Mientras está abierto la simulación
// queda en pausa: cambiar una opción nunca cuesta propulsante ni tiempo de misión.
import type { Panels, Prefs, GfxPreset } from './panels.ts';
import { GFX_PRESETS } from './panels.ts';
import type { ShipAudio } from '../audio/audio.ts';

export interface SettingsDeps {
  panels: Panels;
  audio: ShipAudio;
  /** Aplica y guarda las preferencias (sonido, volumen, cámara, modo técnico…). */
  applyPrefs: () => void;
  /** Aviso al abrir o cerrar (luz del pulsador, pausa). */
  onToggle: (open: boolean) => void;
  /** Datos del render para mostrar el efecto de los ajustes gráficos. */
  gfxInfo: () => { w: number; h: number; fov: number; msaaActive: boolean };
}

/** Claves gráficas que fija un nivel de calidad (al tocarlas a mano el nivel pasa a "personalizado"). */
const PRESET_KEYS = ['renderScale', 'shadows', 'particles', 'glassFx', 'glow', 'reflections', 'planetMaps'] as const;

const pct = (v: number) => `${Math.round(v * 100)} %`;

export class SettingsMenu {
  readonly el: HTMLElement;
  open = false;
  private card: HTMLElement;
  private d: SettingsDeps;

  constructor(d: SettingsDeps) {
    this.d = d;
    this.el = document.createElement('div');
    this.el.id = 'settings';
    this.el.innerHTML = '<div class="set-card" role="dialog" aria-modal="true" aria-labelledby="set-title"></div>';
    this.card = this.el.firstElementChild as HTMLElement;
    document.body.appendChild(this.el);
    // clic fuera de la tarjeta: cerrar
    this.el.addEventListener('pointerdown', e => { if (e.target === this.el) this.close(); });
    this.card.addEventListener('click', e => this.onClick(e));
    this.card.addEventListener('input', e => this.onInput(e));
  }

  toggle() { if (this.open) this.close(); else this.show(); }

  show() {
    if (this.open) return;
    this.open = true;
    this.render();
    this.el.classList.add('open');
    this.d.onToggle(true);
    (this.card.querySelector('button') as HTMLButtonElement | null)?.focus({ preventScroll: true });
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.el.classList.remove('open');
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.d.onToggle(false);
  }

  private seg(act: string, cur: string, opts: [string, string][]) {
    return `<div class="seg">${opts.map(([v, t]) => `<button data-set="${act}" data-v="${v}" class="${v === cur ? 'on' : ''}" aria-pressed="${v === cur}">${t}</button>`).join('')}</div>`;
  }
  private sw(act: string, on: boolean, onTxt = 'Activado', offTxt = 'Apagado') {
    return `<button data-set="${act}" class="sw ${on ? 'on' : ''}" role="switch" aria-checked="${on}"><i></i>${on ? onTxt : offTxt}</button>`;
  }

  render() {
    const p = this.d.panels.prefs, s = this.d.panels.sim, a = this.d.audio;
    const cam = p.effects >= 1 ? 'hi' : p.effects > 0 ? 'mid' : 'off';
    this.card.innerHTML = `
      <header><h2 id="set-title">⚙ Ajustes</h2><span class="paused">SIMULACIÓN EN PAUSA</span><button data-set="close" class="x" aria-label="Cerrar ajustes">✕</button></header>
      <div class="set-body">
        <section><h3>Juego</h3>
          <div class="set-row"><span class="lbl">Nivel de ayuda</span>${this.seg('mode', s.settings.assisted ? 'a' : 'e', [['a', 'Asistido'], ['e', 'Experto']])}</div>
          <p class="note">${s.settings.assisted ? 'Guía paso a paso, explicaciones y sugerencias en las consolas.' : 'Datos crudos, sin sugerencias.'} Ambos niveles usan exactamente la misma física.</p>
          <div class="set-row"><span class="lbl">Pliegue en los viajes de la IA</span>${this.seg('aiwarp', s.settings.aiWarpConfirm !== false ? 'c' : 'a', [['c', 'Con confirmación'], ['a', 'Automático']])}</div>
          <p class="note">${s.settings.aiWarpConfirm !== false ? 'En un viaje desde la CARTA, el piloto IA prepara cada salto y espera tu confirmación antes de formar el campo.' : 'En un viaje desde la CARTA, el piloto IA forma cada campo sin preguntar; podés desconectarlo o abortar el tránsito en cualquier momento.'}</p>
          <div class="set-row"><span class="lbl">Desacople automático (IA)</span>${this.sw('aiundock', !!s.settings.aiUndock)}</div>
          <div class="set-row"><span class="lbl">Inserción en órbita (IA)</span>${this.sw('aiorbit', s.settings.aiOrbitInsert !== false)}</div>
          <div class="set-row"><span class="lbl">Sombra del tanque (IA)</span>${this.sw('aishade', s.settings.aiShade !== false)}</div>
          <div class="set-row"><span class="lbl">Aerofrenado (IA)</span>${this.sw('aiaero', s.settings.aiAerobrake !== false)}</div>
          <div class="set-row"><span class="lbl">Asistencias gravitatorias (IA)</span>${this.sw('aiflyby', s.settings.aiFlyby !== false)}</div>
          <div class="set-row"><span class="lbl">Soltar tanques vacíos (IA)</span>${this.sw('aireltanks', s.settings.aiReleaseTanks !== false)}</div>
          <p class="note">${s.settings.aiReleaseTanks !== false ? 'Mientras vuela, el piloto IA suelta los pares de tanques desmontables vacíos lejos de los encendidos (sus planes cuentan con eso: llevarlos es masa muerta).' : 'Los tanques vacíos quedan acoplados hasta que los sueltes desde el panel del techo o SISTEMAS. Los planes del piloto IA suponen que se sueltan: si no, la nave llega con menos Δv.'}</p>
          <p class="note">Sombra: en las esperas y los cruceros el piloto IA pone la popa al Sol y el tanque de LH₂ recibe ≈ 22 % de la luz (cerca de Venus, sin eso hierven cientos de kg por día). Aerofrenado: en un cuerpo con atmósfera, captura en una órbita alargada y la achica pasando por la alta atmósfera (semanas o meses de pasadas, que se pueden saltar) en vez de frenar con el motor. Asistencias: si el viaje directo no alcanza, prueba pasar cerca de otro planeta o luna para que su gravedad desvíe la trayectoria.</p>
          <p class="note">Desacople automático: al recibir una orden estando acoplada, el piloto IA despliega los radiadores y desacopla solo (no enciende el motor a menos de 500 m de la estación). Inserción en órbita: «Ir al objetivo» a un planeta o una luna hace la transferencia y la captura; apagada, sólo se orienta hacia él.</p>
        </section>
        <section><h3>Sonido</h3>
          <div class="set-row"><span class="lbl">Sonido</span>${this.sw('sound', p.sound)}</div>
          <div class="set-row"><span class="lbl">Volumen</span><input type="range" data-set="volume" min="0" max="1.5" step="0.05" value="${p.volume}" ${p.sound ? '' : 'disabled'} aria-label="Volumen"><span class="val" data-val="volume">${pct(p.volume)}</span></div>
          <div class="set-row"><span class="lbl">Sonificación de partículas</span>${this.sw('sonify', a.sonifyParticles)}</div>
          <p class="note">La sonificación convierte las cuentas del detector de partículas en clics.</p>
        </section>
        <section><h3>Vista y mando</h3>
          <div class="set-row"><span class="lbl">Movimiento de cámara</span>${this.seg('effects', cam, [['off', 'Apagado'], ['mid', 'Moderado'], ['hi', 'Intenso']])}</div>
          <div class="set-row"><span class="lbl">Plegado del espacio</span>${this.seg('foldCalm', p.foldCalm ? 'calm' : 'full', [['full', 'Completo'], ['calm', 'Suave']])}</div>
          <p class="note">Al formar el campo de pliegue el cielo se retuerce y se junta en una esfera adelante. «Suave» lo deforma menos, sin giros, ondas ni destellos (movimiento reducido).</p>
          <div class="set-row"><span class="lbl">Sensibilidad de la mirada</span><input type="range" data-set="sensitivity" min="0.3" max="2.5" step="0.05" value="${p.sensitivity}" aria-label="Sensibilidad de la mirada"><span class="val" data-val="sensitivity">${pct(p.sensitivity)}</span></div>
          <div class="set-row"><span class="lbl">Arrastrar para mirar</span>${this.seg('drag', p.invertDrag ? 'inv' : 'dir', [['inv', 'Tomar la escena'], ['dir', 'Mover la mirada']])}</div>
          <div class="set-row"><span class="lbl">Modo técnico</span>${this.sw('technical', p.technical, 'Visible', 'Oculto')}</div>
          <p class="note">El modo técnico muestra telemetría extensa en un recuadro (también con M).</p>
        </section>
        <section><h3>Gráficos</h3>
          <div class="set-row"><span class="lbl">Calidad</span>${this.seg('preset', p.gfxPreset, [['baja', 'Baja'], ['media', 'Media'], ['alta', 'Alta'], ['ultra', 'Ultra']])}${p.gfxPreset === 'custom' ? '<span class="val">personalizada</span>' : ''}</div>
          <div class="set-row"><span class="lbl">Resolución de render<small data-val="px">${this.pxTxt()}</small></span><input type="range" data-set="renderScale" min="0.5" max="1.5" step="0.05" value="${p.renderScale}" aria-label="Resolución de render"><span class="val" data-val="renderScale">${pct(p.renderScale)}</span></div>
          <div class="set-row"><span class="lbl">Sombras</span>${this.seg('shadows', String(p.shadows), [['0', 'No'], ['1024', 'Bajas'], ['2048', 'Altas'], ['4096', 'Ultra']])}</div>
          <div class="set-row"><span class="lbl">Mapas de planetas<small>máximos: hasta 16384 px del cuerpo cercano (≈ 0,7 GB de video cada uno)</small></span>${this.seg('planetMaps', p.planetMaps ?? 'normal', [['normal', 'Normales'], ['max', 'Máximos']])}</div>
          <div class="set-row"><span class="lbl">Partículas</span>${this.seg('particles', p.particles <= 0 ? '0' : p.particles < 0.5 ? '0.35' : p.particles < 1 ? '0.6' : '1', [['0', 'No'], ['0.35', 'Pocas'], ['0.6', 'Medias'], ['1', 'Todas']])}</div>
          <p class="note sub">Reflejos: «Pantallas» muestra el reflejo del tablero sobre la visera; «Completos» suma espejos reales de la cabina en los vidrios delanteros (más exigente).</p>
          <p class="note sub">Partículas: polvo en suspensión de la cabina, chorros del RCS y estelas del pliegue.</p>
          <div class="set-row"><span class="lbl">Manchas y polvo del vidrio</span>${this.sw('glassFx', p.glassFx)}</div>
          <div class="set-row"><span class="lbl">Reflejos del tablero</span>${this.seg('reflections', String(p.reflections), [['0', 'No'], ['1', 'Pantallas'], ['2', 'Completos']])}</div>
          <div class="set-row"><span class="lbl">Resplandor del sol</span>${this.sw('glow', p.glow)}</div>
          <div class="set-row"><span class="lbl">Brillo</span><input type="range" data-set="exposure" min="0.6" max="1.6" step="0.05" value="${p.exposure}" aria-label="Brillo"><span class="val" data-val="exposure">${pct(p.exposure)}</span></div>
          <div class="set-row"><span class="lbl">Campo visual</span><input type="range" data-set="fovScale" min="0.8" max="1.25" step="0.01" value="${p.fovScale}" aria-label="Campo visual"><span class="val" data-val="fovScale">${this.fovTxt()}</span></div>
          <div class="set-row"><span class="lbl">Resolución dinámica</span>${this.sw('dynRes', p.dynRes ?? true, 'Activa', 'Fija')}</div>
          <div class="set-row"><span class="lbl">Resolución mínima<small>piso de la dinámica</small></span><input type="range" data-set="dynMin" min="0.5" max="1" step="0.05" value="${p.dynMin ?? 0.5}" aria-label="Resolución mínima"${(p.dynRes ?? true) ? '' : ' disabled'}><span class="val" data-val="dynMin">${pct(p.dynMin ?? 0.5)}</span></div>
          <div class="set-row"><span class="lbl">Límite de cuadros</span>${this.seg('fpsCap', String(p.fpsCap), [['0', 'Sin límite'], ['60', '60 FPS'], ['30', '30 FPS']])}</div>
          <div class="set-row"><span class="lbl">Suavizado de bordes</span>${this.sw('msaa', p.msaa, 'MSAA', 'Apagado')}${p.msaa !== this.d.gfxInfo().msaaActive ? '<span class="val warnc">se aplica al recargar</span>' : ''}</div>
          <div class="set-row"><span class="lbl">Mostrar rendimiento</span>${this.sw('showFps', p.showFps, 'Visible', 'Oculto')}</div>
          <p class="note">La resolución dinámica baja la resolución sola cuando la placa de video no llega a 60 cuadros por segundo, o al límite elegido, y la recupera cuando sobra; nunca baja de la «Resolución mínima» (50 % = hasta la mitad; 100 % = no baja nunca). Para una imagen más nítida a costa de cuadros, subí la mínima, poné el límite en 30 FPS o dejá la resolución fija. Si el juego igual va lento, bajá la resolución y las sombras. Por encima de 100 % la imagen se sobremuestrea: más nítida, pero exige mucho más a la placa de video.</p>
        </section>
        <section><h3>Expedición</h3>
          <div class="set-row"><button data-set="save">Guardar expedición</button><button data-set="load">Cargar la guardada</button><span class="val" data-val="msg"></span></div>
        </section>
        <section class="wide"><h3>Controles</h3>
          <div class="kv">
            <span class="k">Rotación</span><span>W/S cabeceo · A/D guiñada · Q/E rolido · o arrastrar el controlador del apoyabrazos derecho (Alt + lados: rolido)</span>
            <span class="k">Traslación RCS</span><span>H/N adelante/atrás · J/L izq./der. · I/K arriba/abajo</span>
            <span class="k">Motor principal</span><span>Shift/Ctrl acelerador · Z máximo · X corte · o arrastrar la palanca del apoyabrazos izquierdo</span>
            <span class="k">Asistentes</span><span>T mantener · R anular rotación · B prógrado · G retrógrado · panel táctil bajo las pantallas</span>
            <span class="k">Objetivo</span><span>Tab el siguiente (del más cercano al más lejano) · clic sobre un contacto en el cielo · lista en la consola NAV</span>
            <span class="k">Piloto IA</span><span>Y conecta o desconecta: va hasta una estación o una sonda (encuentro, correcciones, aproximación y acople) u orienta la proa a un planeta o luna · un mando manual lo desconecta</span>
            <span class="k">Tiempo</span><span>, más lento · . más rápido · / ×1</span>
            <span class="k">Mirar</span><span>arrastrar con el ratón (o botón derecho) · rueda: inclinarse · C vista libre · Esc: al frente</span>
            <span class="k">Consolas</span><span>1 navegación · 2 sistemas · 3 ciencia · 4 bitácora · clic en una pantalla para acercarte</span>
            <span class="k">Vista</span><span>V cabina/exterior · F/+/− campo visual · M modo técnico · P parasol</span>
            <span class="k">Gráficos</span><span>sección Gráficos de este panel: calidad, resolución, sombras, partículas, brillo, campo visual</span>
            <span class="k">Ajustes</span><span>pulsador ⚙ AJUSTES del tablero (a la derecha de la alarma) · O · Esc para cerrar</span>
          </div>
        </section>
      </div>`;
  }

  private pxTxt() { const g = this.d.gfxInfo(); return `${g.w} × ${g.h} px`; }
  private fovTxt() { return `${Math.round(this.d.gfxInfo().fov)}° vert.`; }

  /** Cambio manual de una opción gráfica: si se aparta del nivel elegido, el nivel pasa a "personalizado". */
  private gfx<K extends keyof Prefs>(k: K, v: Prefs[K]) {
    const p = this.d.panels.prefs;
    p[k] = v;
    if (p.gfxPreset !== 'custom' && (PRESET_KEYS as readonly string[]).includes(k as string) && GFX_PRESETS[p.gfxPreset][k as typeof PRESET_KEYS[number]] !== v) p.gfxPreset = 'custom';
    this.d.applyPrefs();
  }

  private onClick(e: MouseEvent) {
    const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
    const act = b?.dataset.set;
    if (!act) return;
    const P = this.d.panels, p = P.prefs;
    let msg = '';
    switch (act) {
      case 'close': this.close(); return;
      case 'mode': { const want = b!.dataset.v === 'a'; if (P.sim.settings.assisted !== want) P.runAction('mode'); break; }
      case 'aiwarp': P.sim.settings.aiWarpConfirm = b!.dataset.v === 'c'; break;
      case 'aiundock': P.sim.settings.aiUndock = !P.sim.settings.aiUndock; break;
      case 'aiorbit': P.sim.settings.aiOrbitInsert = P.sim.settings.aiOrbitInsert === false; break;
      case 'aishade': P.sim.settings.aiShade = P.sim.settings.aiShade === false; break;
      case 'aiaero': P.sim.settings.aiAerobrake = P.sim.settings.aiAerobrake === false; break;
      case 'aiflyby': P.sim.settings.aiFlyby = P.sim.settings.aiFlyby === false; break;
      case 'aireltanks': P.sim.settings.aiReleaseTanks = P.sim.settings.aiReleaseTanks === false; break;
      case 'sound': this.d.audio.start(); p.sound = !p.sound; this.d.applyPrefs(); break;
      case 'sonify': P.runAction('sonify'); break;
      case 'effects': p.effects = b!.dataset.v === 'hi' ? 1 : b!.dataset.v === 'mid' ? 0.6 : 0; this.d.applyPrefs(); break;
      case 'drag': p.invertDrag = b!.dataset.v === 'inv'; this.d.applyPrefs(); break;
      case 'foldCalm': p.foldCalm = b!.dataset.v === 'calm'; this.d.applyPrefs(); break;
      case 'technical': P.runAction('technical'); break;
      case 'preset': { const k = b!.dataset.v as Exclude<GfxPreset, 'custom'>; Object.assign(p, GFX_PRESETS[k]); p.gfxPreset = k; this.d.applyPrefs(); break; }
      case 'shadows': this.gfx('shadows', +b!.dataset.v!); break;
      case 'planetMaps': this.gfx('planetMaps', b!.dataset.v === 'max' ? 'max' : 'normal'); break;
      case 'particles': this.gfx('particles', +b!.dataset.v!); break;
      case 'glassFx': this.gfx('glassFx', !p.glassFx); break;
      case 'glow': this.gfx('glow', !p.glow); break;
      case 'reflections': this.gfx('reflections', +b!.dataset.v!); break;
      case 'fpsCap': p.fpsCap = +b!.dataset.v!; this.d.applyPrefs(); break;
      case 'msaa': p.msaa = !p.msaa; this.d.applyPrefs(); break;
      case 'showFps': p.showFps = !p.showFps; this.d.applyPrefs(); break;
      case 'dynRes': p.dynRes = !(p.dynRes ?? true); this.d.applyPrefs(); break;
      case 'save': P.runAction('save'); msg = P.sim.log.at(-1)?.text ?? ''; break;
      case 'load': P.runAction('load'); msg = P.sim.log.at(-1)?.text ?? ''; break;
    }
    this.render();
    if (msg) { const m = this.card.querySelector('[data-val="msg"]'); if (m) m.textContent = msg; }
    (this.card.querySelector(`[data-set="${act}"]${b!.dataset.v ? `[data-v="${b!.dataset.v}"]` : ''}`) as HTMLElement | null)?.focus({ preventScroll: true });
  }

  private onInput(e: Event) {
    const t = e.target as HTMLInputElement;
    const p = this.d.panels.prefs;
    const key = t.dataset.set;
    if (key === 'volume') p.volume = +t.value;
    else if (key === 'sensitivity') p.sensitivity = +t.value;
    else if (key === 'exposure') p.exposure = +t.value;
    else if (key === 'fovScale') p.fovScale = +t.value;
    else if (key === 'dynMin') p.dynMin = +t.value;
    else if (key === 'renderScale') {
      const was = p.gfxPreset;
      this.gfx('renderScale', +t.value);
      // el nivel pasó a "personalizado": redibujar el selector sin perder el control que se está arrastrando
      if (was !== p.gfxPreset) { this.render(); (this.card.querySelector('[data-set="renderScale"]') as HTMLElement | null)?.focus({ preventScroll: true }); return; }
    } else return;
    if (key !== 'renderScale') this.d.applyPrefs();
    const v = this.card.querySelector(`[data-val="${key}"]`);
    if (v) v.textContent = key === 'fovScale' ? this.fovTxt() : pct(+t.value);
    const px = this.card.querySelector('[data-val="px"]');
    if (px) px.textContent = this.pxTxt();
  }
}
