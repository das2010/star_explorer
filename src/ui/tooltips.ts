// Ayudas al pasar el cursor por los controles de la cabina: qué es, qué hace, su atajo y su estado actual.
export interface TipInfo { title: string; body: string; key?: string }

const POINT: Record<string, [string, string, string?]> = {
  off: ['Manual', 'Sin asistente de actitud: la nave gira sólo con tus mandos.'],
  hold: ['Mantener actitud', 'Las ruedas sostienen la orientación actual.', 'T'],
  killrot: ['Anular rotación', 'Frena cualquier giro de la nave.', 'R'],
  prograde: ['Prógrado', 'Apunta la proa en la dirección del movimiento respecto de la referencia.', 'B'],
  retrograde: ['Retrógrado', 'Apunta la proa contra el movimiento (para frenar con el motor).', 'G'],
  normal: ['Normal', 'Apunta perpendicular al plano de la órbita (cambios de plano).'],
  antinormal: ['Antinormal', 'Opuesto a la normal de la órbita.'],
  radialout: ['Radial +', 'Apunta hacia afuera del cuerpo de referencia.'],
  radialin: ['Radial −', 'Apunta hacia el cuerpo de referencia.'],
  target: ['Objetivo', 'Apunta la proa al objetivo seleccionado.'],
  antitarget: ['Opuesto al objetivo', 'Apunta la proa en sentido contrario al objetivo.'],
  sombra: ['Sombra del tanque', 'Popa al Sol: el escudo del reactor y la estructura de empuje tapan el domo del tanque de LH₂, que recibe ≈ 22 % de la luz. Cerca del Sol (Venus) es la diferencia entre perder cientos de kg por día y nada.', 'U'],
};
const TRANS: Record<string, [string, string]> = {
  matchvel: ['Igualar velocidad', 'El RCS anula la velocidad relativa al objetivo.'],
  approach: ['Aproximación', 'Lleva la nave por el corredor del puerto hasta el acople (usa el lidar).'],
  off: ['Traslación manual', 'El RCS sólo responde a tus teclas H/N, J/L, I/K.'],
};

/** Ayuda para un control físico o una tecla táctil (por id y acción). */
export function tipFor(id: string, act: string, v: string): TipInfo | null {
  if (act === 'point' && POINT[v]) { const [t, b, k] = POINT[v]; return { title: t, body: b, key: k }; }
  if (act === 'trans' && TRANS[v]) { const [t, b] = TRANS[v]; return { title: t, body: b }; }
  switch (id) {
    case 'tgt_next': return { title: 'Objetivo siguiente', body: 'Recorre los contactos del sistema, del más cercano al más lejano. También podés hacer clic sobre uno en el cielo.', key: 'Tab' };
    case 'ai_toggle': return { title: 'Piloto IA', body: 'Con una estación o una sonda como objetivo, va hasta ella: planifica el encuentro, enciende, corrige, frena, se acerca y acopla o mantiene la estación. Con un planeta o una luna, orienta la proa y la sigue. Un mando manual lo desconecta.', key: 'Y' };
    case 'warp_dn': return { title: 'Más lento', body: 'Reduce la aceleración temporal.', key: ',' };
    case 'warp_1': return { title: 'Tiempo real', body: 'Vuelve a ×1.', key: '/' };
    case 'warp_up': return { title: 'Más rápido', body: 'Aumenta la aceleración temporal (se limita con empuje o cerca de cuerpos).', key: '.' };
    case 'sw_rad': return { title: 'Radiadores', body: 'Despliega o pliega las alas de radiadores (110 m²). Sin ellas el reactor se recalienta fuera del puerto.' };
    case 'sw_lidar': return { title: 'Lidar', body: 'Telemetría láser de corto alcance: distancia y velocidad relativas para la aproximación.' };
    case 'sw_radar': return { title: 'Radar', body: 'Distancia y velocidad radial a un cuerpo; consume 25 kW.' };
    case 'btn_fix': return { title: 'Fijar posición', body: 'Combina rastreador estelar, balizas y radar para corregir la posición estimada.' };
    case 'tk_p0': case 'tk_p1': case 'tk_p2': case 'tk_p3': case 'tk_p4': case 'tk_p5': return { title: `Par ${+id.slice(4) + 1} de tanques`, body: 'Lámpara y pulsador: verde con LH₂, ámbar vacío, titila mientras se suelta, apagada si no hay tanques en esos puestos. Pulsarla elige el par para soltarlo aunque esté cargado (su LH₂ se pierde); pulsarla otra vez, deja de elegirlo.' };
    case 'tk_arm': return { title: 'Armar la liberación de tanques', body: 'Primer paso para soltar los tanques desmontables vacíos (de a pares opuestos). Queda armado 20 s; después se levanta la tapa de SOLTAR PAR. Con el motor encendido, acoplada o con un solo vacío no se puede.' };
    case 'tk_rel': return { title: 'Soltar par', body: 'Suelta el par elegido en las lámparas (aunque tenga LH₂) o, sin elegir, los pares vacíos: cierra válvulas y purga, desconecta los acoples de LH₂, abre los cierres de las bandas y los resortes los alejan a 0,4 m/s (≈ 45 s). Bajo tapa: hay que armar antes.' };
    case 'g_undock': return { title: 'Desacople', body: 'Suelta los anclajes del puerto de Umbral (protegido por tapa).' };
    case 'g_form': return { title: 'Formar el campo', body: 'Inicia los 90 s de formación del pliegue con el plan cargado. Requiere nave quieta, motor apagado y fuera de la zona de marea.' };
    case 'g_abort': return { title: 'Abortar tránsito', body: 'Invierte el campo hacia la superficie de partida (consume 4 GJ).' };
    case 'lt_day': return { title: 'Iluminación de día', body: 'Luces de cabina neutras y frías.' };
    case 'lt_night': return { title: 'Iluminación nocturna', body: 'Luces rojas y tenues: no deslumbran, reducen los reflejos y dejan ver estrellas débiles.' };
    case 'lt_dim1': case 'lt_dim2': case 'lt_dim3': case 'lt_dim4': case 'lt_dim5':
      return { title: 'Brillo de pantallas', body: 'Atenúa todas las pantallas y paneles táctiles; también su reflejo en el parabrisas.' };
    case 'visor': return { title: 'Parasol', body: 'Lámina ahumada enrollable: arrastrá la barra hacia abajo para desplegarla (un clic la sube o la baja del todo). Filtra el sol y su encandilamiento.', key: 'P' };
    case 'settings': return { title: 'Ajustes del juego', body: 'Ayuda, sonido, cámara, sensibilidad, guardar o cargar la expedición y la lista de controles. La simulación se pausa mientras está abierto. Atajo: O.' };
    case 'master': return { title: 'Alarma maestra', body: 'Clic para reconocer la alarma. El detalle está en el anunciador y en la bitácora.' };
    case 'throttle': return { title: 'Mando de empuje', body: 'Arrastrá hacia arriba para acelerar el motor principal.', key: 'Shift / Ctrl · Z máx · X corte' };
    case 'knob_dim': return { title: 'Brillo de las pantallas', body: 'Cada clic pasa al nivel siguiente; después del máximo vuelve al mínimo.' };
    case 'stick': return { title: 'Controlador de rotación', body: 'Arrastrá: arriba/abajo cabeceo, lados guiñada; con Alt, rolido. Vuelve al centro al soltar.', key: 'W/S · A/D · Q/E' };
  }
  return null;
}

const SCREENS: Record<string, TipInfo> = {
  target: { title: 'Objetivo', body: 'Distancia, velocidad relativa, cierre y estado del encuentro. Clic para acercarte.' },
  tactical: { title: 'Táctica', body: 'Contactos del modelo con su incertidumbre, tu trayectoria y vectores. Clic para acercarte.' },
  status: { title: 'Nave', body: 'Potencia, energía, propulsante, temperaturas y la advertencia prioritaria. Clic para acercarte.' },
  strip: { title: 'Propulsión y pliegue', body: 'Empuje pedido y aplicado, modo, asistentes y preparación del pliegue.' },
  mission: { title: 'Misión', body: 'Paso actual o siguiente acción. La bitácora completa está en la consola [4].' },
  fold: { title: 'Condiciones del pliegue', body: 'Plan, acumulador, anillo, zona de marea y nave quieta: con las cinco encendidas se puede formar el campo.' },
  gauge_dock: { title: 'Alineación con el objetivo', body: 'Cuánto se aparta el objetivo de la proa, en altura y de costado (escala de ±20°). En el centro: en eje.' },
  gauge_prop: { title: 'Propelente', body: 'Hidrógeno líquido (columna ancha) e hidracina del RCS (columna fina), en porcentaje de la capacidad.' },
  trend: { title: 'Tendencia de temperaturas', body: 'Últimos dos minutos del circuito primario (ámbar), el anillo (violeta) y la cabina (cian), cada uno en su rango.' },
  chrono: { title: 'Tiempo de misión', body: 'Fecha MT y desfase del reloj de a bordo por relatividad.' },
};
const CONSOLES: Record<string, TipInfo> = {
  nav: { title: 'Consola NAVEGACIÓN', body: 'Órbita, maniobras, encuentro, plan de pliegue y carta galáctica. Clic para abrir.', key: '1' },
  sys: { title: 'Consola SISTEMAS', body: 'Reactor, acumulador, térmico, propulsante, tripulación y averías. Clic para abrir.', key: '2' },
  sci: { title: 'Consola CIENCIA', body: 'Instrumentos, observaciones, sondas y evidencia. Clic para abrir.', key: '3' },
  log: { title: 'BITÁCORA', body: 'Misión, registro de a bordo, controles y opciones. Clic para abrir.', key: '4' },
};
export const tipForScreen = (id: string): TipInfo | null => SCREENS[id] ?? null;
export const tipForConsole = (id: string): TipInfo | null => CONSOLES[id] ?? null;
