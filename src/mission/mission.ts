// Guion de la primera expedición: objetivos verificables a partir del estado de la simulación.
import type { Simulation } from '../sim/simulation.ts';
import { WARP } from '../ship/config.ts';
import { len, sub } from '../core/vec3.ts';
import { sysIdForStar } from '../universe/procedural.ts';

export interface MissionStep {
  id: string; title: string; brief: string; hint: string;
  tasks?: { id: string; text: string }[];
}

export interface MissionState {
  idx: number;
  done: Record<string, number>;     // id de paso/tarea → t de cumplimiento
  finished: boolean;
  optional: Record<string, number>;
  /** Viaje libre desde un planeta o una luna (nombre del cuerpo de partida): sin los pasos guiados de la expedición. */
  free?: string;
}

export const STEPS: MissionStep[] = [
  {
    id: 'prep', title: '1 · Preparar y desacoplar',
    brief: 'La Golondrina está acoplada a Umbral. El umbilical de la estación le da energía y refrigeración; afuera, todo depende de tu reactor y tus radiadores.',
    hint: 'Panel SIS: desplegá radiadores, subí el reactor a ≥ 50 % y pedí carga al acumulador. NAV: fijá la posición. Luego DESACOPLAR y alejate 200 m con traslación RCS (H/N adelante-atrás).',
    tasks: [
      { id: 'rad', text: 'Desplegar radiadores' }, { id: 'reactor', text: 'Reactor ≥ 50 %' },
      { id: 'acc', text: 'Cargar acumulador de campo' }, { id: 'fix', text: 'Fijar posición con las balizas' },
      { id: 'undock', text: 'Desacoplar' }, { id: 'clear', text: 'Alejarse 200 m del puerto' },
    ],
  },
  {
    id: 'tidal', title: '2 · Salir de la zona de marea',
    brief: 'El campo de pliegue no se forma donde el gradiente de marea supera 10⁻⁹ s⁻² (≈ 44 000 km de Ceniza). Desde Umbral (20 000 km) hay que subir.',
    hint: 'NAV → Maniobra: un encendido prógrado de ≈ 360 m/s eleva el apoastro a ~70 000 km. Usá “Ejecutar con asistente” y acelerá el tiempo: vuelve solo a ×1 al salir de la zona roja (τ < 1·10⁻⁹).',
  },
  {
    id: 'plan', title: '3 · Planificar el tránsito',
    brief: 'GJ 784 está a 3,22 ly: todo lo que sabemos de ella es luz vieja, un catálogo y el último mensaje de la Petrel. El motor sólo une puntos de igual potencial: tu nivel actual define dónde podés salir.',
    hint: 'PLIEGUE: elegí GJ 784 y un cuerpo de referencia. Salir junto a Cierzo con datos de hace 3 años es una apuesta; salir del lado opuesto a la estrella, lejos de él, es seguro. Revisá energía, calor y dispersión; cargá el plan.',
  },
  {
    id: 'transit', title: '4 · Tránsito',
    brief: 'Formá el campo (15 s quieto, motor apagado) y cruzá. En el último 15 % el sensor de tensión compara el potencial real con el previsto.',
    hint: 'PLIEGUE → FORMAR CAMPO. Acelerá el tiempo durante el tránsito. Si la discrepancia es enorme, podés abortar (si reservaste energía).',
  },
  {
    id: 'model', title: '5 · Observar y corregir el modelo',
    brief: 'Llegaste. La distancia a la que saliste mide la masa de la estrella. Ahora hay que encontrar a Cierzo, sus lunas y la Petrel con luz fresca.',
    hint: 'CIENCIA: barrido con la cámara hacia la región inferida de Cierzo; después radar para la distancia. Fijá posición (NAV). Objetivo: Cierzo con incertidumbre < 150 000 km.',
  },
  {
    id: 'investigate', title: '6 · Investigar Ámbar',
    brief: 'La Petrel habló de “calor inexplicable” en Ámbar. Una señal sugerente sigue siendo sólo eso hasta reunir evidencia.',
    hint: 'Salto corto hacia Cierzo (PLIEGUE, mismo sistema). Una vez cerca: SEGUIMIENTO de Cierzo con radar ≥ 6 h (pesa al planeta), barrido y SEGUIMIENTO de Ámbar (órbita y excentricidad), IR sobre Ámbar y otra vez durante un eclipse (el panel predice cuándo), espectrómetro a contraluz, sonda a la pluma. Ojo: caés hacia Cierzo; por debajo de ~960 000 km ya no podés saltar.',
  },
  {
    id: 'trouble', title: '7 · Resolver la complicación',
    brief: 'Las decisiones de la aproximación tienen consecuencias. Diagnosticá cualquier avería y recuperá márgenes para volver.',
    hint: 'SIS: aislá radiadores con fuga, reparalos con el dron o compensá: bajá reactor e instrumentos, buscá sombra, reducí la velocidad efectiva del regreso.',
  },
  {
    id: 'return', title: '8 · Regresar y entregar',
    brief: 'Para volver al puerto de Umbral tenés que saltar desde tu nivel de partida: el pliegue conserva tu velocidad relativa y tu altura en el pozo.',
    hint: 'PLIEGUE → HR 7703 junto a Ceniza. A 3 ly la dispersión (±600 000 km) es mayor que el pozo de Ceniza: saldrás cerca, pero en el marco de la estrella. Desde ahí, un salto corto (dispersión de metros) hacia la esfera de Ceniza: como el pliegue conserva la velocidad respecto de la referencia, llegás casi quieto respecto de Ceniza. Luego NAV → objetivo Umbral → “Encuentro con el objetivo” (repetilo de cerca para corregir) y, a pocos km, lidar + Aproximación. Si quedaste hondo en el pozo de Cierzo, tu nivel ya no alcanza: queda el remolque.',
  },
];

export const newMission = (): MissionState => ({ idx: 0, done: {}, finished: false, optional: {} });

/**
 * Texto del paso según la estación de partida. El guion está escrito para Umbral; desde Selene (Luna, Sistema Solar)
 * cambian la estación, la zona de marea, la distancia a GJ 784 (≈ 20 ly, con escalas) y el regreso.
 */
export function stepText(step: MissionStep, sim: Simulation): { brief: string; hint: string } {
  const h = sim.home;
  if (h.id === 'umbral') return { brief: step.brief, hint: step.hint };
  const km = (v: number) => v.toLocaleString('es-AR');
  switch (step.id) {
    case 'prep': return { brief: step.brief.replace('Umbral', h.short), hint: step.hint };
    case 'tidal': return {
      brief: `El campo de pliegue no se forma donde el gradiente de marea supera 10⁻⁹ s⁻² (≈ ${km(h.tidalKm)} km de ${h.parentName}). Desde ${h.short} (${km(h.orbitKm)} km del centro) hay que subir.`,
      hint: 'NAV → Maniobra: un encendido prógrado de ≈ 1 km/s eleva el apoastro por encima de ≈ 50 000 km. O CARTA → «Navegar con la IA»: el piloto IA sale de la marea, carga y salta solo.',
    };
    case 'plan': return {
      brief: 'GJ 784 está a unos 20 años luz del Sol: más que el alcance de un salto. La CARTA arma la ruta con escalas; todo lo que sabemos del destino es luz vieja, un catálogo y el último mensaje de la Petrel.',
      hint: 'CARTA: buscá GJ 784 y «Navegar con la IA» (o PLIEGUE tramo por tramo). Revisá energía, calor y dispersión de cada salto.',
    };
    case 'return': return {
      brief: `Para volver al puerto de ${h.short} hay que cruzar otra vez los ~20 ly. ${h.parentName[0].toUpperCase() + h.parentName.slice(1)} está en otro nivel de energía que GJ 784: el último salto no puede salir dentro de su esfera.`,
      hint: `CARTA → Sol, y en «Al llegar» elegí ${h.name}: la IA lleva la velocidad orbital, espera la alineación en la última escala y se acerca con el motor. Al final, acople al puerto cenital.`,
    };
  }
  return { brief: step.brief, hint: step.hint };
}

export function updateMission(m: MissionState, sim: Simulation) {
  if (m.finished || m.free) return;
  const s = sim.ship;
  const t = sim.t;
  const mark = (id: string) => { if (m.done[id] === undefined) m.done[id] = t; };
  // tareas del paso 1 (en cualquier orden)
  if (s.radDeployed) mark('rad');
  if (s.reactorSet >= 0.5) mark('reactor');
  if (s.accChargeSet > 0) mark('acc');
  if (sim.kb.ship.fixTime > 0 || sim.flags.homeFix) mark('fix');
  if (!s.docked && t > 0) mark('undock');
  if (!s.docked && s.systemId === sim.home.systemId && len(sub(s.r, sim.portPos(t, sim.homeId))) > 200) mark('clear');
  if (sim.petrelRecovered && m.optional.petrel === undefined) { m.optional.petrel = t; sim.say('mision', 'Objetivo opcional cumplido: la Petrel fue recuperada.'); }

  const step = STEPS[m.idx];
  let complete = false;
  switch (step.id) {
    case 'prep': complete = ['rad', 'reactor', 'acc', 'fix', 'undock', 'clear'].every(k => m.done[k] !== undefined); break;
    case 'tidal': complete = s.systemId === sim.home.systemId && !s.docked && sim.u.tau(s.systemId, s.r, t) < WARP.tauMax; break;
    case 'plan': {
      const vr = sim.ai.voyage?.route;
      complete = (!!sim.warp.plan && sim.warp.plan.destSystem === 'gj784') || (!!sim.ai.active && !!vr?.length && sysIdForStar(vr[vr.length - 1]) === 'gj784');
      break;
    }
    case 'transit': complete = s.systemId === 'gj784'; break;
    case 'model': {
      const p = sim.kb.predict('cierzo', t);
      complete = !!sim.flags.massMeasured && !!p && sim.kb.tracks.get('cierzo')!.status === 'observado' && p.sigma < 1.5e8;
      break;
    }
    case 'investigate': {
      const cz = sim.u.sys('gj784').posOf('cierzo', t);
      const near = s.systemId === 'gj784' && len(sub(s.r, cz)) < 6e9;
      if (near) mark('nearCierzo');
      complete = m.done.nearCierzo !== undefined && sim.science.evidence.length >= 3;
      break;
    }
    case 'trouble': {
      const leaking = Object.values(s.components).some(c => c.leak && c.status !== 'aislado');
      const hot = s.tPrimary > 735 || s.tRing > 500;
      if (!Object.values(s.components).some(c => c.status !== 'ok') && m.done.troubleNote === undefined) {
        m.done.troubleNote = t;
        sim.say('mision', 'Sin averías por ahora: tu aproximación evitó el toro de polvo. Revisá igualmente energía, calor y propulsante para el regreso.');
      }
      complete = !leaking && !hot && s.accumulator >= WARP.formationEnergy * 0.9;
      break;
    }
    case 'return': complete = s.systemId === sim.home.systemId && s.docked === sim.homeId; break;
  }
  if (complete) {
    mark(step.id);
    sim.say('mision', `Completado: ${step.title}.`);
    if (m.idx < STEPS.length - 1) {
      m.idx++;
      sim.say('mision', `${STEPS[m.idx].title}. ${stepText(STEPS[m.idx], sim).brief}`);
    } else {
      m.finished = true;
      sim.say('mision', 'Expedición Golondrina completada. Informe disponible en la pestaña MISIÓN.');
    }
  }
}
