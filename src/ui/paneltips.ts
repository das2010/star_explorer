// Ayuda por opción en las consolas (NAV, PLIEGUE, CARTA, SISTEMAS, CIENCIA, BITÁCORA) y en Ajustes: al pasar el cursor
// por un botón, un selector, un deslizador, una pestaña o un dato de lectura, el mismo globo de ayuda de la cabina
// explica qué es, qué hace, su atajo y, si está deshabilitado, por qué.
import type { TipInfo } from './tooltips.ts';

type Entry = { title: string; body: string; key?: string; /** Motivo cuando el control está deshabilitado. */ off?: string };
const E = (title: string, body: string, key?: string, off?: string): Entry => ({ title, body, key, off });

/** Pestañas de las consolas. */
const TABS: Record<string, Entry> = {
  nav: E('Pestaña NAV', 'Objetivo, piloto IA, órbita estimada y maniobras con el motor principal.'),
  warp: E('Pestaña PLIEGUE', 'Plan del salto: destino, punto de salida, velocidad efectiva, solución y formación del campo.'),
  gal: E('Pestaña CARTA', 'Estrellas reales del vecindario vistas desde tu posición. Arrastrá para rotar y usá la rueda para cambiar el radio.'),
};

/** Botones (data-act, con su valor data-v cuando importa). */
const ACTS: Record<string, Entry> = {
  // objetivo y piloto IA
  'tgt': E('Elegir objetivo', 'Fija este contacto como objetivo: lo usan la pantalla OBJETIVO, el HUD, el asistente de actitud y el piloto IA. Dos clics seguidos lo eligen y ponen en marcha el piloto IA («Ir al objetivo»).', 'Tab'),
  'tgt:': E('Liberar objetivo', 'Quita el objetivo seleccionado.', undefined, 'No hay ningún objetivo elegido.'),
  'pointtarget': E('Apuntar al objetivo', 'Activa el asistente de actitud OBJETIVO: las ruedas giran la proa hacia él y la sostienen. No usa el piloto IA ni gasta hidracina.', undefined, 'Elegí un objetivo primero.'),
  'ai:orient': E('Piloto IA · orientar', 'Gira la proa al objetivo y lo sigue con los giróscopos, sin gastar hidracina. Sirve con cualquier objetivo, también planetas y lunas.', undefined, 'Elegí un objetivo primero.'),
  'ai:goto': E('Piloto IA · ir al objetivo', 'Encuentro completo con una estación o una sonda: transferencia, correcciones, frenado con el motor, saltos cortos y aproximación final con RCS hasta el acople (o hasta quedarse junto a la sonda). Un mando manual lo desconecta.', 'Y'),
  'ai:off': E('Desconectar el piloto IA', 'Devuelve el mando. La nave queda con el asistente de actitud que estaba usando.', undefined, 'El piloto IA no está activo.'),
  // órbita y maniobra
  'fix': E('Fijar posición', 'Combina rastreador estelar, balizas y radar para corregir la posición estimada de la nave: baja la incertidumbre (±).'),
  'navzoom:-1': E('Acercar el mapa', 'Acerca la vista de la trayectoria. También con la rueda sobre el mapa.'),
  'navzoom:1': E('Alejar el mapa', 'Aleja la vista de la trayectoria. También con la rueda sobre el mapa.'),
  'navcenter': E('Centro del mapa', 'Cambia el centro del mapa: el cuerpo de referencia, la nave o el objetivo.'),
  'navfit': E('Encuadrar nave y objetivo', 'Centra el mapa entre la nave y el objetivo con la escala justa para ver los dos. Otro clic vuelve a la referencia.', undefined, 'Elegí un objetivo primero.'),
  'tkind': E('Filtrar por tipo', 'Muestra sólo planetas, lunas, estaciones u otros contactos. El número es cuántos hay de cada tipo. Se recuerda entre sesiones.'),
  'tkind:all': E('Todos los contactos', 'Quita el filtro por tipo.'),
  'tsort': E('Orden de la lista', 'Por distancia: del más cercano al más lejano. Por sistema: cada luna o estación debajo del cuerpo que orbita, de adentro hacia afuera. Se recuerda entre sesiones.'),
  'skip': E('Saltar el tiempo', 'Salta una espera larga, etapa por etapa: hasta el desacople antes de la ventana, hasta la próxima corrección del crucero o hasta una hora antes del encendido. El piloto IA elige la fecha de partida; el salto no la cambia. Con el botón de NAV o Mayús + .; se simula entero un día y el resto avanza sobre rieles keplerianos, con los consumos extrapolados. En un tránsito de pliegue, adelanta hasta 15 s antes de la salida.', 'Mayús + .'),
  'skipwin': E('Saltar cerca de la ventana', 'Salta hasta poco antes de la ventana de Hohmann (hasta 30 días antes): ahí el piloto IA calcula la ventana real y, si falta, ofrece su propio salto hasta el encendido.'),
  'dvstep': E('Paso de Δv', 'Suma o resta esa cantidad de m/s a la componente de la maniobra. También se puede escribir el valor en el campo.'),
  'tug': E('Pedir remolque a Umbral', 'Un remolcador de la estación viene a buscarte y te lleva al puerto. Es el recurso para cuando ya no podés llegar por tus medios.', undefined, 'El remolque ya está en camino.'),
  'suggest': E('Sugerir: salir de la zona de marea', 'Calcula una maniobra que lleva el apoastro fuera de la zona de marea, donde el campo de pliegue sí se puede formar.'),
  'rendezvous': E('Encuentro con el objetivo', 'Planifica una transferencia de dos encendidos hacia el objetivo con el modelo kepleriano. Repetila de cerca para corregir.', undefined, 'Necesita un objetivo que orbite un cuerpo: una estación, una sonda o una luna.'),
  'burn': E('Crear y ejecutar con asistente', 'Arma la maniobra: el asistente orienta la nave al vector de maniobra y enciende el motor principal centrado en el nodo. Cualquier tecla de rotación toma el control.'),
  'clearman': E('Borrar maniobra', 'Pone los Δv en cero y cancela el encendido armado.'),
  // pliegue
  'loadplan': E('Cargar plan', 'Carga la solución calculada en el motor de pliegue.', undefined, 'La solución tiene problemas: revisá la lista roja.'),
  'form': E('Formar el campo', 'Inicia los 15 s de formación con el plan cargado. Requiere la nave quieta, el motor apagado, el anillo frío, energía en el acumulador y estar fuera de la zona de marea. Si falta algo, la lista de condiciones lo dice.', undefined, 'El campo ya se está formando.'),
  'abort': E('Abortar el tránsito', 'Invierte el campo y vuelve hacia la superficie de partida. Consume 4 GJ del acumulador.', undefined, 'El tránsito ya se está abortando.'),
  'altexit': E('Salida alternativa', 'Cambia a la salida del lado opuesto del cuerpo de destino; cuesta energía extra.', undefined, 'El plan no tiene salida alternativa o ya la estás usando.'),
  // ciencia
  'inst': E('Instrumento', 'Clic para encenderlo o apagarlo. Consume la potencia indicada; los instrumentos están fijos al casco, así que hay que apuntar la nave.'),
  'observe': E('Observar', 'Empieza la observación con el instrumento, la duración y el modo elegidos. El instrumento tiene que estar encendido y el objetivo dentro de su campo visual.'),
  'cancelobs': E('Cancelar la observación', 'Detiene la observación en curso; lo integrado hasta ahora se descarta.'),
  'probe': E('Lanzar sonda de muestreo', 'Envía una sonda al objetivo. Sus datos vuelven a la velocidad de la luz.', undefined, 'No quedan sondas o no hay un objetivo elegido.'),
  'capture': E('Capturar la Petrel', 'El dron sale de la bahía, alcanza a la sonda Petrel y la trae con su registrador.', undefined, 'Necesita la Petrel como objetivo, cerca, y el dron en la bahía.'),
  'sonify': E('Sonificación', 'Convierte las cuentas del detector de partículas en clics audibles: se oye cómo cambia el entorno.'),
  // sistemas
  'undock': E('Desacoplar de Umbral', 'Suelta los anclajes del puerto. También con el pulsador protegido DESACOPLE del pedestal.'),
  'raddeploy': E('Radiadores', 'Despliega o pliega las dos alas de radiadores (110 m²). Plegadas, el reactor se recalienta fuera del puerto.'),
  'cryo': E('Criocooler', 'Enfría los tanques de LH₂ y frena la ebullición del propulsante. Consume 22 kW.'),
  'shelter': E('Refugio de tormentas', 'La tripulación se protege detrás del agua y del propulsante: la dosis de radiación baja a la cuarta parte mientras dure la tormenta.'),
  'isolate': E('Aislar el radiador', 'Cierra las válvulas del panel dañado para no seguir perdiendo refrigerante.'),
  'repair': E('Reparar con el dron', 'El dron sale a reparar el panel de radiador.', undefined, 'El dron no está en la bahía.'),
  // bitácora
  'settings': E('Abrir ajustes', 'Ayuda, sonido, cámara, gráficos, guardar o cargar la expedición y la lista de controles. La simulación se pausa mientras están abiertos.', 'O'),
  // contratos y cuentas
  'ctx': E('Transmitir datos', 'Envía los entregables de datos que van a bordo a la estación de entrega por la antena. Pagan una fracción de lo que valen entregados en el puerto, y el cobro queda pendiente hasta que la señal llega: distancia / c (de GJ 784 a Umbral, 3,2 años). Lo transmitido ya no se puede entregar en el puerto.', undefined, 'No se puede transmitir ahora.'),
  'cacc': E('Aceptar el contrato', 'Firma el contrato: cobrás el anticipo ahora y te comprometés a entregar antes del plazo. Si lo abandonás, se devuelve la parte del anticipo que no justifica lo entregado.', undefined, 'No se puede aceptar.'),
  'caccs': E('Aceptar con seguro', 'Lo mismo, pagando la prima del seguro: mientras dure el contrato, cubre las reparaciones en puerto y el remolque, menos la franquicia.', undefined, 'No se puede aceptar.'),
  'cdec': E('Rechazar la oferta', 'La quita del tablón de esta estación. No afecta los antecedentes.'),
  'cresc': E('Rescindir el contrato', 'Abandona el contrato: se cobra lo ya entregado y se devuelve la parte del anticipo no justificada. Queda en los antecedentes.'),
  'cins': E('Asegurar el contrato', 'Contrata el seguro antes de cumplir el primer hito, acoplada en la estación de entrega.'),
  'feed': E('Trasvase de la estación', 'Abre o cierra la línea del puerto. Se cobra lo efectivamente transferido, al precio de esta estación, al detener o completar el trasvase.', undefined, 'Los tanques ya están llenos.'),
  'buycool': E('Recargar refrigerante', 'Llena los dos lazos de los radiadores y la reserva de a bordo.', undefined, 'No falta refrigerante.'),
  'buyprobes': E('Reponer sondas', 'Carga sondas de muestreo hasta llenar la bahía.', undefined, 'La bahía está llena.'),
  'buydrone': E('Reponer el dron', 'Un dron de servicio nuevo (y el de repuesto, si la nave tiene la mejora).', undefined, 'No falta ningún dron.'),
  'repair1': E('Reparar en el puerto', 'El taller de la estación deja el componente como nuevo. Un componente degradado cuesta la mitad. En la frontera es más caro.'),
  'repairall': E('Reparar todo', 'Repara en el puerto todos los componentes que no están en servicio pleno.'),
  'upg': E('Instalar la mejora', 'Paga el equipo y la instalación. La nave queda acoplada los días del trabajo (el tiempo de misión corre y la tasa de puerto también); se salta el tiempo hasta el final si se puede.', undefined, 'No se puede instalar ahora.'),
};

/** Selectores, campos y deslizadores (data-bind). */
const BINDS: Record<string, Entry> = {
  ref: E('Cuerpo de referencia', 'Respecto de qué cuerpo se calculan la órbita, la velocidad y las maniobras. En automático se usa el de mayor influencia gravitatoria.'),
  when: E('Momento del encendido', 'Cuándo se centra el encendido: en 2 min, en el próximo apoastro o periastro, o dentro de N minutos.'),
  minutes: E('Minutos hasta el encendido', 'Tiempo hasta el centro del encendido, en minutos.'),
  dvx: E('Δv prógrado (m/s)', 'Cambio de velocidad a lo largo del movimiento. Positivo acelera y eleva el lado opuesto de la órbita; negativo frena y lo baja.'),
  dvy: E('Δv normal (m/s)', 'Perpendicular al plano de la órbita: cambia su inclinación.'),
  dvz: E('Δv radial (m/s)', 'Hacia afuera del cuerpo de referencia (+) o hacia él (−): gira la órbita en su plano sin cambiar mucho su tamaño.'),
  wdest: E('Sistema de destino', 'Estrella a la que va el salto. Su modelo se basa en la última luz recibida de ella.'),
  wcenter: E('Salir cerca de', 'Cuerpo alrededor del cual se sale del pliegue. La distancia la fija el nivel de potencial: el motor sólo une puntos de igual potencial.'),
  waz: E('Acimut de salida', 'Dónde salir alrededor del cuerpo: 0° del lado de la noche, 180° hacia la estrella, 90° y 270° sobre los terminadores.'),
  wel: E('Elevación de salida', 'Ángulo de la salida por encima (+) o por debajo (−) del plano orbital del destino.'),
  wveff: E('Velocidad efectiva', 'Más velocidad acorta el tránsito pero exige más potencia de sostén y más calor en el circuito primario (ficción del motor).'),
  wres: E('Reservar energía para abortar', 'Exige que, al formar, quede en el acumulador la energía para invertir el campo si algo sale mal.'),
  walt: E('Salida alternativa', 'Calcula además una salida del lado opuesto, por si la principal resulta inviable al llegar.'),
  target: E('Objetivo', 'Cuerpo a observar. Es el mismo objetivo de la consola NAV y del HUD.'),
  sinst: E('Instrumento de la observación', 'Con qué instrumento observar: cámara, infrarrojo, espectrómetro, radar o lidar. Cada uno mide algo distinto y tiene su campo visual.'),
  sdur: E('Duración', 'Tiempo de integración: más largo junta más señal y menos ruido, pero la nave tiene que sostener el apuntado todo ese tiempo.'),
  smode: E('Modo de observación', 'Medir: una observación del objetivo. Barrido: recorre la región incierta para encontrarlo. Seguimiento: cámara y radar cada 20 min para refinar su órbita.'),
  reactor: E('Potencia del reactor', 'Fracción de la potencia nominal. Más potencia, más calor al circuito primario: sin radiadores desplegados el reactor se recalienta.'),
  accset: E('Carga del acumulador', 'Potencia que se desvía a cargar el acumulador del pliegue (formar el campo cuesta 4 GJ). Sólo entra lo que sobra de la generación.'),
};

/** Datos de lectura (etiqueta .k de las tablas). */
const READ: Record<string, Entry> = {
  'Velocidad': E('Velocidad', 'Velocidad de la nave respecto del cuerpo de referencia, según el modelo de navegación.'),
  'Periastro': E('Periastro', 'Punto más bajo de la órbita, como altitud sobre la superficie. Si queda por debajo, la trayectoria es de impacto.'),
  'Apoastro': E('Apoastro', 'Punto más alto de la órbita. Si no hay, la trayectoria es de escape.'),
  'Excentricidad': E('Excentricidad', '0 es una órbita circular; cerca de 1, muy alargada; 1 o más, de escape.'),
  'Período': E('Período', 'Tiempo que tarda una vuelta completa a la órbita.'),
  'Marea τ': E('Marea τ', 'Gradiente de gravedad en tu posición. Por encima de 10⁻¹⁰ s⁻² el campo de pliegue no se puede formar.'),
  'Posición propia': E('Posición propia', 'Incertidumbre de tu posición estimada (1σ). Crece con el tiempo; «Fijar posición» la reduce.'),
  'En': E('Tiempo al encendido', 'Cuánto falta para el centro del encendido.'),
  'Encendido': E('Encendido', 'Duración del encendido del motor principal y masa de LH₂ que consume.'),
  'Nuevo periastro': E('Nuevo periastro', 'Periastro que quedaría después de la maniobra.'),
  'Nuevo apoastro': E('Nuevo apoastro', 'Apoastro que quedaría después de la maniobra.'),
  'τ en apoastro': E('Marea en el nuevo apoastro', 'Si queda por debajo del límite, desde ahí se puede formar el campo.'),
  'Nivel de partida Φ': E('Nivel de partida Φ', 'Potencial gravitatorio en tu posición. La salida queda en el mismo nivel en el destino.'),
  'Distancia': E('Distancia', 'Distancia al punto de salida o al objetivo (al centro del cuerpo; también sobre su superficie y el tiempo que tarda la luz).'),
  'Tipo': E('Tipo de contacto', 'Qué es, qué cuerpo orbita y su radio, según el modelo.'),
  'Vel. relativa': E('Velocidad relativa', 'Velocidad del objetivo respecto de la nave, y cuánto de ella es acercamiento o alejamiento.'),
  'Viaje estimado': E('Viaje estimado', 'Δv y duración de una transferencia de Hohmann: escape del cuerpo de partida, transferencia y captura en órbita baja (o igualar velocidad con una estación). Supone órbitas circulares y coplanares; el piloto IA calcula la trayectoria real.'),
  'Próxima ventana': E('Próxima ventana', 'Cuándo quedan la nave (o su cuerpo de partida) y el objetivo en la posición relativa justa para la transferencia. Salir fuera de la ventana cuesta mucho más Δv.'),
  'Δv disponible': E('Δv disponible', 'Lo que rinde el 90 % del LH₂ que queda con la masa actual (ecuación del cohete). El resto es reserva.'),
  'Reparto del Δv': E('Reparto del Δv', 'Cuánto se gasta al salir (escape del cuerpo de partida, aprovechando la velocidad orbital) y cuánto al llegar (captura en órbita baja o igualar velocidad).'),
  'Con aerofrenado': E('Con aerofrenado', 'Δv del viaje si la captura deja una órbita alargada por encima de la atmósfera y la nave la achica pasando por la alta atmósfera en cada periastro (≈ 0,25 W/cm² por pasada), como Mars Global Surveyor y MRO. Termina en una órbita circular baja. La Golondrina pesa 50 t y frena poco: conviene en Marte o Titán; en la Tierra o Venus llevaría años.'),
  'Captura elíptica': E('Captura elíptica', 'Δv del viaje si la captura deja una órbita muy alargada con el periastro bajo: el frenado en el punto más rápido rinde más (efecto Oberth). Es lo que hace el piloto IA cuando la órbita circular no alcanza.'),
  '¿Alcanza?': E('¿Alcanza el LH₂?', 'Compara la transferencia ideal con el Δv disponible, con un 15 % de margen: la ventana real (órbitas excéntricas e inclinadas, giro de plano) suele costar más. El piloto IA hace la cuenta exacta al planificar.'),
  'Viaje': E('Viaje', 'No hace falta transferencia: ya estás junto a él o en su esfera de influencia.'),
  'Tránsito': E('Tránsito', 'Duración del viaje dentro de la burbuja, más los 15 s de formación.'),
  'Llegada (MT)': E('Llegada', 'Fecha de llegada en tiempo de misión.'),
  'Referencia al llegar': E('Referencia al llegar', 'Cuerpo respecto del cual se conserva tu velocidad al salir.'),
  'Velocidad al llegar': E('Velocidad al llegar', 'El motor conserva tu velocidad relativa al cuerpo de referencia: es la que tendrás al salir.'),
  'Órbita al llegar': E('Órbita al llegar', 'Órbita resultante en el destino con esa velocidad.'),
  'τ en la salida': E('Marea en la salida', 'Debe quedar por debajo del límite: salir en zona de marea es peligroso.'),
  'Dispersión del campo': E('Dispersión del campo', 'Imprecisión propia del pliegue en el punto de salida.'),
  'Error del modelo': E('Error del modelo', 'Cuánto puede estar mal el modelo del destino (luz vieja, masas inciertas). Se suma a la dispersión.'),
  'Energía requerida': E('Energía requerida', 'Energía de formación que debe haber en el acumulador.'),
  'Potencia de sostén': E('Potencia de sostén', 'Potencia continua para mantener la burbuja. Si supera la generación, se toma del acumulador.'),
  'Calor de sostén': E('Calor de sostén', 'Calor que el tránsito vuelca al circuito primario y al anillo.'),
  'Generación': E('Generación', 'Potencia eléctrica del reactor; la térmica es cuatro veces mayor, y la diferencia es calor.'),
  'Consumo': E('Consumo', 'Potencia que piden ahora todos los sistemas. Todo watt consumido termina como calor.'),
  'Batería': E('Batería', 'Energía de reserva para picos y emergencias.'),
  'Acumulador': E('Acumulador', 'Energía para formar el campo de pliegue (4 GJ) y para abortar.'),
  'Primario': E('Circuito primario', 'Temperatura del refrigerante del reactor y calor que entra y sale.'),
  'Anillo': E('Anillo de pliegue', 'Temperatura del anillo. Tiene que estar frío para formar el campo; demasiado caliente, colapsa.'),
  'Cabina': E('Cabina', 'Temperatura de la cabina y su balance de calor.'),
  'Área de radiadores': E('Área de radiadores', 'Superficie que irradia calor al espacio (las dos caras).'),
  'Refrigerante': E('Refrigerante', 'Nivel en los lazos de babor y estribor y en la reserva. Un panel perforado lo pierde: aislalo.'),
  'Irradiancia estelar': E('Irradiancia estelar', 'Luz de la estrella que llega a la nave. Calienta los radiadores; en eclipse rechazan más calor.'),
  'LH₂': E('LH₂', 'Hidrógeno líquido, propulsante del motor principal, y el calor que entra a los tanques.'),
  'Tanque al Sol': E('Tanque al Sol', 'Cuánto del tanque de LH₂ ve el Sol respecto de tenerlo de costado (100 %). Con la popa al Sol (actitud SOMBRA, tecla U) el escudo del reactor y la estructura de empuje tapan casi todo: ≈ 22 %. Lo que hierve es el calor que entra menos lo que saca el criocooler (3,2 kW).'),
  shade: E('Sombra del tanque', 'Pone la popa al Sol: el tanque recibe ≈ 22 % de la luz. El piloto IA lo hace solo en las esperas y los cruceros (Ajustes → Juego).'),
  'Ebullición acumulada': E('Ebullición acumulada', 'LH₂ perdido por evaporación. El criocooler la frena.'),
  'Hidracina': E('Hidracina', 'Propulsante del RCS (traslaciones y giros rápidos).'),
  'Masa total': E('Masa total', 'Masa de la nave con propulsante y carga: define cuánto Δv rinde cada kilo de LH₂.'),
  'Dosis': E('Dosis', 'Radiación acumulada por la tripulación. El refugio la reduce durante las tormentas.'),
  'Suministros': E('Suministros', 'Días de soporte vital que quedan.'),
  'Estado': E('Estado del contacto', 'Qué tan conocido es: observado, inferido o remoto, y cuántas observaciones tiene.'),
  'Procedencia': E('Procedencia', 'De dónde salen los datos de este contacto (catálogo, observación propia, datos de la Petrel…).'),
  'Incertidumbre 1σ': E('Incertidumbre 1σ', 'Error probable de su posición predicha; a lo largo de la órbita suele ser mayor.'),
  'Último dato emitido': E('Último dato emitido', 'Antigüedad de la luz más reciente que se recibió de él: lo ves como era entonces.'),
  'Campo magnético': E('Campo magnético', 'Intensidad medida en la nave.'),
  'Polvo': E('Polvo', 'Flujo de partículas de polvo que golpean la nave.'),
  'Partículas': E('Partículas', 'Cuentas por segundo del detector de partículas cargadas.'),
  'Saldo': E('Saldo', 'Créditos (₡) de la tripulación: la suma de todos los asientos del libro. Puede quedar negativo como deuda con la estación base: entonces sólo se aceptan contratos de bajo riesgo y no se venden mejoras.'),
  'Cobros pendientes': E('Cobros pendientes', 'Pagos que viajan con la luz: datos transmitidos y regalías. Se acreditan cuando la señal llega al cliente, una sola vez.'),
  'Cuenta de puerto': E('Cuenta de puerto', 'Se abre al acoplar. Las líneas (LH₂, hidracina, tanques) se facturan al detenerse; los suministros repuestos y la tasa por día acoplada, al desacoplar.'),
  'Licencia médica': E('Licencia médica', 'La dosis acumulada superó el límite de misión de 250 mSv: la tripulación no puede aceptar contratos nuevos hasta la fecha indicada.'),
  'Precio del LH₂': E('Precio del LH₂', 'Lo que cobra esta estación por kilo entregado y cuánto costaría llenar el tanque. La frontera (Umbral) cobra más que Selene o los depósitos del Sistema Solar.'),
  'Precio de la hidracina': E('Precio de la hidracina', 'Por kilo entregado por la línea de propulsante de actitud, y lo que costaría llenar.'),
  'Soporte vital': E('Soporte vital', 'Por día de suministros y tripulante. Acoplada, la estación los repone sola; al desacoplar se cobra lo que subió la reserva de a bordo.'),
  'Pago total': E('Pago total', 'Anticipo más los pagos de los hitos entregados en el puerto antes del plazo. Las primas por calidad y las regalías van aparte.'),
  'Requisitos': E('Requisitos', 'Antecedentes que pide el cliente, como en una licitación: contratos de levantamiento cumplidos a tiempo.'),
  'Resultado neto': E('Resultado neto', 'Lo cobrado menos lo gastado imputado a este contrato. El propulsante consumido se paga al reponerlo.'),
};

/** Mapas de las consolas. */
const MAPS: Record<string, Entry> = {
  navmap: E('Mapa de la órbita', 'Trayectoria prevista con el modelo de navegación, la zona de marea (punteada) y la elipse de incertidumbre (1σ). Rueda: zoom.'),
  warpmap: E('Mapa de la salida', 'Superficie de tu nivel de potencial en el destino (violeta), zonas de marea (rojo) y el punto de salida elegido. Rueda: zoom.'),
  galmap: E('Carta galáctica', 'Estrellas reales a tu alrededor, cada una como era cuando partió su luz. Arrastrá para rotar; rueda: radio.'),
};

/** Ajustes del juego (data-set). */
const SETS: Record<string, Entry> = {
  aiundock: E('Desacople automático (IA)', 'Al recibir una orden estando acoplada (un viaje o «Ir al objetivo»), el piloto IA despliega los radiadores y desacopla solo. No enciende el motor principal a menos de 500 m de la estación.'),
  aiorbit: E('Inserción en órbita (IA)', '«Ir al objetivo» a un planeta o una luna: sale de la esfera del cuerpo actual si hace falta, hace la transferencia apuntando a la altura buscada, corrige al llegar y frena en el periastro hasta quedar en órbita circular. Apagada, el piloto IA sólo se orienta hacia el cuerpo.'),
  aiwarp: E('Pliegue en los viajes de la IA', 'Con confirmación: en un viaje elegido en la CARTA, el piloto IA deja todo listo y espera que confirmes antes de formar cada campo (punto de no retorno, 4 GJ). Automático: lo forma solo.'),
  mode: E('Nivel de ayuda', 'Asistido: guía paso a paso, explicaciones y sugerencias. Experto: datos crudos, sin sugerencias. La física es la misma.'),
  sound: E('Sonido', 'Activa o apaga todo el audio.'),
  volume: E('Volumen', 'Volumen general.', undefined, 'El sonido está apagado.'),
  sonify: E('Sonificación de partículas', 'Convierte las cuentas del detector de partículas en clics.'),
  effects: E('Movimiento de cámara', 'Cuánto se mueve la cabeza del piloto con la aceleración, el RCS y el pliegue. Apagado si te marea.'),
  sensitivity: E('Sensibilidad de la mirada', 'Cuánto gira la vista por cada píxel que arrastrás.'),
  drag: E('Arrastrar para mirar', '«Tomar la escena» mueve la vista como si agarraras el paisaje; «Mover la mirada» gira la cabeza hacia donde arrastrás.'),
  technical: E('Modo técnico', 'Muestra telemetría extensa en un recuadro.', 'M'),
  preset: E('Calidad', 'Fija de una vez resolución, sombras, partículas, efectos del vidrio y reflejos. Si cambiás uno a mano, queda en «personalizada».'),
  renderScale: E('Resolución de render', 'Escala de la imagen respecto de la pantalla. Es lo que más pesa en la placa de video; por encima de 100 % sobremuestrea.'),
  shadows: E('Sombras', 'Tamaño del mapa de sombras del sol. Más alto es más nítido y más caro.'),
  particles: E('Partículas', 'Polvo en suspensión de la cabina, chorros del RCS y estelas del pliegue.'),
  glassFx: E('Manchas y polvo del vidrio', 'Huellas y polvo sobre el parabrisas, que se encienden a contraluz.'),
  reflections: E('Reflejos del tablero', '«Pantallas»: reflejo difuso de las pantallas en el vidrio. «Completos»: espejos reales en los vidrios delanteros (más exigente).'),
  glow: E('Resplandor del sol', 'Halo y destellos de lente alrededor de la estrella.'),
  exposure: E('Brillo', 'Exposición general de la imagen.'),
  fovScale: E('Campo visual', 'Ángulo de visión de la cabina. Más amplio muestra más tablero y más cielo, con más distorsión en los bordes.'),
  dynRes: E('Resolución dinámica', 'Baja la resolución sola, hasta la «Resolución mínima», cuando la placa de video no llega a la meta de cuadros, y la recupera cuando sobra.'),
  dynMin: E('Resolución mínima', 'Lo más que puede bajar la resolución dinámica. Subila para una imagen más nítida aunque haya menos cuadros por segundo; en 100 % la resolución no baja nunca.'),
  fpsCap: E('Límite de cuadros', 'Tope de cuadros por segundo: ahorra energía y temperatura. La resolución dinámica lo usa como meta.'),
  msaa: E('Suavizado de bordes', 'Suavizado por multimuestreo. Cambiarlo exige recargar la página.'),
  showFps: E('Mostrar rendimiento', 'Contador de cuadros por segundo, milisegundos por cuadro y tamaño del búfer.'),
  save: E('Guardar expedición', 'Guarda el estado completo en este navegador.'),
  load: E('Cargar la guardada', 'Vuelve a la expedición guardada en este navegador.'),
  close: E('Cerrar ajustes', 'Vuelve a la cabina y reanuda la simulación.', 'Esc'),
};

const tipOf = (e: Entry, disabled: boolean, reason?: string | null, title?: string): TipInfo => ({
  title: title ?? e.title,
  body: disabled ? `${e.body} <span class="off">No disponible: ${reason || e.off || 'ahora no se puede usar.'}</span>` : e.body,
  key: e.key,
});

/**
 * Ayuda del elemento bajo el cursor en una consola enfocada o en Ajustes, o null si no tiene. Una etiqueta de fila
 * (.lbl) explica el control de su fila; el valor de una tabla, su etiqueta (.k). `lit` = control encendido.
 */
export function tipForPanelEl(el: Element): { tip: TipInfo; lit: boolean } | null {
  const map = el.closest('canvas.map');
  if (map && MAPS[map.id]) return { tip: tipOf(MAPS[map.id], false), lit: false };
  let c = el.closest('[data-act],[data-bind],[data-tab],[data-set],label,.k,.lbl') as HTMLElement | null;
  if (!c) { const prev = el.closest('.kv > span')?.previousElementSibling; if (prev?.classList.contains('k')) c = prev as HTMLElement; }
  if (!c) return null;
  // etiqueta de fila o casilla con texto: el control que acompaña
  if (c.matches('label,.lbl')) c = (c.matches('label') ? c.querySelector('input') : c.closest('.row,.set-row')?.querySelector('[data-bind],[data-set]')) as HTMLElement | null;
  if (!c) return null;
  const d = c.dataset, disabled = (c as HTMLButtonElement).disabled === true, lit = c.classList.contains('on') || (c as HTMLInputElement).checked === true;
  if (d.tab && TABS[d.tab]) return { tip: tipOf(TABS[d.tab], false), lit: c.classList.contains('on') };
  if (d.set && SETS[d.set]) return { tip: tipOf(SETS[d.set], disabled), lit };
  if (d.bind && BINDS[d.bind]) return { tip: tipOf(BINDS[d.bind], disabled), lit };
  if (d.act) {
    const v = d.v ?? '', e = ACTS[`${d.act}:${v}`] ?? ACTS[d.act];
    if (!e) return null;
    // datos que da el propio botón: el contacto de la lista, la descripción del instrumento, el motivo del bloqueo
    const label = c.querySelector('span')?.textContent?.replace(/^[◆◇]\s*/, '') ?? c.textContent ?? '';
    if (d.act === 'tgt' && v) return { tip: tipOf(e, false, null, `Objetivo: ${label.trim()}`), lit };
    if (d.act === 'inst') { const name = (c.textContent ?? '').split('·')[0].trim(); return { tip: { title: `Instrumento: ${name}`, body: `${d.desc ? d.desc + ' ' : ''}${e.body}` }, lit }; }
    return { tip: tipOf(e, disabled, disabled ? d.why : null), lit };
  }
  if (c.classList.contains('k')) { const e = READ[(c.textContent ?? '').trim()]; if (e) return { tip: tipOf(e, false), lit: false }; }
  return null;
}
