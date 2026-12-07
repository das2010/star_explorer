# Prompt: economía de contratos para Star - Explorer

> Copiá todo lo que sigue a partir de «Tarea» en una sesión nueva, abierta en la raíz del repositorio.

---

## Tarea

Vas a diseñar e implementar, de punta a punta, una **economía realista de contratos** en *Star - Explorer*. Es un simulador de exploración espacial en TypeScript, Vite y three.js, que corre en el navegador y no tiene servidor. Las pruebas usan `node --test`.

La nave trabaja como un **contratista**. Una agencia o un consorcio le encarga un trabajo y le paga contra **entregables verificables con el estado de la simulación**. El jugador compra en las estaciones lo que consume y paga las averías, los remolques y las tasas de puerto. Gana **créditos** por las misiones cumplidas y los usa para operar la nave y mejorarla.

Antes de escribir código, analizá el proyecto como si no lo conocieras. No des nada por supuesto: verificá cada nombre de archivo, función y campo que se menciona abajo. Pueden haber cambiado.

## Principios de diseño (obligatorios)

1. **Nada de arcade.** No uses puntajes, multiplicadores, combos, medallas, estrellas de calificación, cofres, recompensas aleatorias ni ventas de mejoras al azar. Todo dinero que entra o sale es un **movimiento contable** con su concepto, su fecha de misión (MT) y su comprobante, como en una empresa o una agencia espacial.
2. **Cada pago corresponde a algo que una agencia real compraría:**
   - efemérides con una precisión dada;
   - la medición de una masa estelar;
   - la apertura de un corredor de navegación;
   - resultados científicos;
   - salvamento;
   - transporte de carga o de propulsante;
   - despliegue de sondas o balizas;
   - asistencia o remolque de otra nave.
3. **Cada costo sale de una variable física que ya existe:** LH₂ consumido o evaporado, hidracina, días de soporte vital, refrigerante, componentes averiados, sondas y dron perdidos, días acoplado, remolque, dosis de radiación.
4. **La información vale cuando llega.** Un dato vale cuando lo recibe quien lo compró. Transmitirlo tarda distancia/c: desde GJ 784 hasta Umbral son unos 3,2 años. Llevarlo en la nave tarda días. Los contratos pagan el total por los datos entregados en el puerto antes del plazo. Si se transmiten, pagan una fracción con descuento y el cobro queda **pendiente hasta que la señal llegue** (MT + d/c). La economía tiene que expresar esta regla, que es la central del diseño del juego.
5. **La misma física para todos.** La economía no cambia la simulación. Solo la lee, salvo en estas acciones explícitas del jugador: comprar consumibles, pagar reparaciones e instalar mejoras.
6. **Determinismo.** Los contratos generados para una estrella usan la misma semilla fija por estrella que `src/universe/procedural.ts`. Guardar y cargar reproduce el mismo estado económico.
7. **Idioma y estilo.** Español rioplatense con voseo, como el resto del juego (textos de UI, mensajes de `sim.say`, comentarios y documentación). Unidades SI internas. Seguí el estilo de comentarios del código existente: explican el porqué físico o de diseño.
8. **Sin dependencias nuevas.**

## Paso 1: análisis (antes de tocar nada)

Leé y entendé, como mínimo:

- `README.md` y `docs/DESIGN.md`, sobre todo las secciones 1–9 (propuesta, pliegue, nave, instrumentos, universo, misión), 10.4 (viajes desde la CARTA), 12 y 13.
- `src/mission/mission.ts`: `STEPS`, `MissionState`, `updateMission`, `stepText`. Es el patrón de objetivos definidos como condiciones sobre `sim` que los contratos van a generalizar.
- `src/sim/simulation.ts`, en particular:
  - `save()` y `static load()`: formato JSON con `v: 2` y migraciones como `migrateSolOrbits`;
  - `say()` y sus niveles;
  - `flags`, `petrelRecovered`, `tryDock()`, `requestTug()` y `stepTug()` (remolque y `flags.towed`);
  - la parte de mediciones que suma `science.dataValue`;
  - el ciclo `advance()`.
- `src/ship/ship.ts` (`ShipState`: `lh2`, `n2h4`, `boiloff`, `supplies`, `coolantReserve`, `components`, `probes`, `drone`, `cargo`, `dose`, `docked`, `tanks`) y `src/ship/config.ts` (`SHIP`, Golondrina y Albatros, `lh2Max`, `hydrazineMax`, `life.supplyDays`).
- `src/sim/stationOps.ts`: trasvase de LH₂, cambio de tanques y servicio de los depósitos. Es donde se cobra lo que la estación entrega.
- `src/universe/stations.ts` (`StationDef`, `STATIONS`: Umbral, Selene y los depósitos de la Albatros) y `src/universe/procedural.ts` (semillas por estrella).
- `src/nav/knowledge.ts`: `predict(id, t).sigma`, `tracks` con su `status`, `starMass`. De acá salen los entregables de efemérides y de masa.
- `src/science/science.ts`: `ScienceBoard`, hipótesis, evidencia, `dataValue`.
- `src/sim/timeskip.ts`, `src/sim/voyage.ts` y `src/sim/aipilot.ts`. Los plazos tienen que funcionar con los saltos de tiempo y con el piloto IA.
- `src/ui/panels.ts`:
  - consolas y pestañas (`TAB_NAMES`, la pestaña `mis` = BITÁCORA);
  - el panel de misión y `debrief()`;
  - el panel del depósito, con los botones `depotfeed` y `depotswap`.
- `src/main.ts`: autoguardado e inicio de partida, incluidos el viaje libre y la elección de nave.
- `tests/`: estilo de las pruebas (`node:test`, `assert/strict`, catálogo leído con `readFileSync`). Mirá `sim.test.ts`, `return.test.ts` y `albatros.test.ts`.

Después del análisis, escribí un **resumen breve** con:
- los puntos de enganche reales que encontraste;
- las diferencias con lo que dice este prompt;
- el plan de archivos.

Si algo de este prompt contradice el código o el diseño, gana el código, y lo explicás en el resumen.

## Paso 2: modelo de la economía

### Moneda y libro contable

- Unidad: **crédito** (símbolo `₡`). Se guarda como número entero de créditos.
- Nuevo `src/economy/ledger.ts` con:
  - `Ledger { balance, entries: LedgerEntry[], pending: PendingPayment[] }`;
  - `LedgerEntry { t, amount, kind, concept, ref? }`, donde `kind` es `'anticipo' | 'hito' | 'prima' | 'regalía' | 'salvamento' | 'compra' | 'tasa' | 'reparación' | 'remolque' | 'seguro' | 'multa' | 'mejora'`;
  - `PendingPayment { tArrive, amount, concept, contractId }`: cobros que llegan con la luz.
- Funciones puras para acreditar, debitar y liquidar los cobros pendientes cuyo `tArrive ≤ t`.
- **El saldo puede quedar negativo** como deuda con la estación base. Mientras sea negativo, solo se ofrecen contratos de bajo riesgo y la estación no vende mejoras. Nunca se bloquea el juego: los fracasos siguen siendo recuperables, como en el resto del diseño.

### Precios por estación

Nuevo `src/economy/prices.ts`. Precios por estación, ligados a `StationDef`:
- LH₂ (₡/kg), hidracina (₡/kg), soporte vital (₡/día-tripulación), recarga de refrigerante, sonda, dron;
- tasa de puerto (₡/día);
- tarifa de remolque (fija más ₡ por hora y por km);
- reparación por componente.

Una estación de frontera (Umbral) es más cara que una del Sistema Solar (Selene, depósitos). Los valores iniciales tienen que ser **calibrables** desde un solo objeto de configuración. Ver «Calibración».

### Contratos

Nuevo `src/economy/contracts.ts`:

- `ContractDef`:
  - `id`, cliente (organización ficticia: nunca una agencia o empresa real), título y descripción;
  - sistema y estación de entrega;
  - `advance` (anticipo), `deadline` (MT);
  - `milestones[]`, cada uno con `id`, `text`, `pay` y una **condición pura `(sim) => boolean`**, igual que en `updateMission`;
  - `quality?`: una función que convierte una medición (por ejemplo σ pedida / σ obtenida) en una prima acotada;
  - `delivery`: `'puerto' | 'transmisión' | 'ambas'`;
  - `transmitFactor` (fracción que se paga si se transmite);
  - `lateFee` (multa por día de demora, con un tope);
  - `failure`: qué pasa si se aborta (se cobra lo entregado y se devuelve la parte del anticipo no justificada, o no).
- Estado por contrato: `ofrecido | aceptado | cumplido | vencido | rescindido`, con los hitos cumplidos (MT) y los **entregables a bordo** (datos o carga que todavía no se entregaron).
- La entrega se hace **al acoplar** en la estación de entrega (enganche en `tryDock`) o con una orden explícita de «Transmitir datos». La orden calcula `d/c` hasta el cliente y crea un `PendingPayment`.
- Tipos de contrato que hay que implementar, cada uno verificable con datos existentes:

| Tipo | Entregable | Fuente en el código |
|---|---|---|
| Levantamiento de efemérides | Órbita de un cuerpo con σ ≤ la pedida | `kb.predict(id, t).sigma`, `kb.tracks.get(id).status === 'observado'` |
| Medición de masa estelar | Masa de la estrella medida al salir del pliegue | `kb.starMass`, `flags.massMeasured` |
| Apertura de corredor | Efemérides del sistema de origen y del destino suficientes para saltar con seguridad (umbral explícito). Pago más una **regalía** periódica por uso (cobros pendientes programados, con un tope) | `kb`, la ficha del destino en la CARTA |
| Investigación | Hipótesis resueltas (`'fuertemente apoyada'` o `'descartada'`) con evidencia de ≥ 2 instrumentos | `science.hypotheses`, `science.evidence` |
| Salvamento | Objeto recuperado entregado en el puerto (porcentaje de su valor declarado) | `petrelRecovered`, `ship.cargo` |
| Transporte | kg de carga o de propulsante entregados en un depósito (precio por kg) | `cargo`, `tanks`, `stationOps.ts` |
| Despliegue | Sonda dejada en una órbita con tolerancias de a, e o altitud | `probes` y el estado de la sonda en la simulación |
| Asistencia | Llegar junto a una nave sin propulsión y llevarla al puerto | solo si ya hay un objeto así en el código. Si no, dejalo diseñado y sin implementar, y decilo |

- **La Expedición Golondrina es el primer contrato.** Hay que convertir los `STEPS` de `mission.ts` en hitos pagos, sin romper la misión guiada:
  - el anticipo al aceptarlo, en Umbral (o en Selene si se parte de allí);
  - hitos: tránsito a GJ 784, masa medida, modelo de Cierzo (σ < 150 000 km), hipótesis de Ámbar resueltas y regreso;
  - salvamento opcional de la Petrel;
  - si vuelve remolcada, se factura el remolque y el contrato se cobra igual, porque los datos llegaron.

  `MissionState` y su UI siguen funcionando. La economía se agrega encima, sin reemplazarlos.
- **Contratos generados** para estrellas del catálogo: tipo, cuerpo, precisión pedida, pago y plazo salen de la semilla de la estrella y de su dificultad (distancia en ly, cantidad de escalas, tipo espectral). Ofrecé pocos a la vez en el tablón de cada estación, de 3 a 5, renovados con una regla determinista según el MT.
- **Antecedentes.** Registrá contratos cumplidos y vencidos, entregas a tiempo y remolques. Los contratos de más valor exigen buenos antecedentes, como en una licitación: «se requieren 2 levantamientos cumplidos a tiempo». En la UI se ven como un historial, no como un nivel.

### Costos de operación

Nuevo `src/economy/costs.ts`. Cobrá **solo cuando hay una transacción real**:
- **Compras en la estación.** Al trasvasar LH₂ o hidracina o al reponer suministros en `stationOps.ts` (y en Umbral o Selene si hoy se reabastece de otra forma), se cobran los kg o días efectivamente transferidos, al precio de esa estación. Antes de empezar el trasvase, mostrá el costo estimado.
- **Tasa de puerto**: por día acoplado, liquidada al desacoplar.
- **Reparaciones**: por componente con `status !== 'ok'`, cobradas cuando el jugador las pide en el puerto. Si las hace el dron en vuelo cuestan menos, porque son solo repuestos.
- **Reposición** de sondas, del dron perdido y de refrigerante.
- **Remolque**: factura al completarse en `stepTug`, según la distancia y las horas.
- **Dosis**: por encima del límite de misión (250 mSv, ya en `debrief()`), la tripulación queda en **licencia médica**: N días sin aceptar contratos nuevos. No hay multa en dinero.
- **Seguro opcional** por contrato: prima al aceptar. Cubre reparaciones y remolque del contrato, con franquicia.

La ebullición (`boiloff`) y el combustible gastado de más no se cobran aparte: ya se pagaron al comprarlos. Se ven en la **liquidación**.

### Mejoras de la nave

Nuevo `src/economy/upgrades.ts`, con pocas mejoras y realistas, que modifican la especificación activa de forma explícita y guardada:
- tanque de LH₂ ampliado (`lh2Max`, con su masa seca extra: afecta Δv y la inercia);
- radiadores reforzados (menos probabilidad o severidad de daño por polvo);
- detector IR mejor (menos ruido en la medición térmica);
- dron de repuesto y sondas adicionales.

Cada mejora tiene precio, **tiempo de instalación acoplado** (corre el MT y se pagan tasas de puerto) y una estación donde se ofrece. Respetá la física: más masa significa menos Δv. Verificá con pruebas que `SHIP` y la inercia se recalculan bien al cargar una partida con mejoras. Mirá cómo `selectShip` copia la especificación.

## Paso 3: interfaz

- **BITÁCORA** (`mis`): nueva sección **Contratos y cuentas**, con:
  - saldo;
  - contratos activos, cada uno con sus hitos (cumplido, pendiente, vencido), plazo restante en MT, entregables a bordo y el botón «Transmitir datos» con el valor y la demora (`d/c`) calculados;
  - cobros pendientes, con su fecha de llegada;
  - las últimas 30 entradas del libro.
- **En una estación acoplado:**
  - **tablón de contratos** (aceptar o rechazar, con requisitos de antecedentes);
  - **compras** con precio por unidad y total antes de confirmar;
  - **reparaciones** y **mejoras**;
  - al desacoplar, la factura del puerto en el registro.

  Integralo con el panel de depósito que ya existe, sin duplicarlo.
- **`debrief()`**: agregá la **liquidación del contrato** (cobrado, gastado por concepto, resultado neto). No uses calificaciones.
- Mensajes con `sim.say('mision' | 'info' | 'aviso', …)` para cobros, facturas, cobros pendientes acreditados, plazos que vencen en menos de 24 h MT y multas.
- La UI sigue los estilos de `src/ui/style.css` y los patrones de `panels.ts`: `data-act`, `data-bind`, el escape con `esc()` y los formateadores `fmt`, `fmtMass` y `fmtDuration`.
- Agregá ayudas en `paneltips.ts` o `tooltips.ts` para los controles nuevos.
- **Modo Asistido**: el paso de misión indica qué hito del contrato se está cumpliendo.

## Paso 4: guardado y compatibilidad

- Guardá `economy` (libro, contratos, antecedentes, mejoras, licencias) en `Simulation.save()` y subí a `v: 3`.
- En `load()`, una partida `v ≤ 2` recibe una economía inicial coherente con su progreso:
  - el contrato Golondrina aceptado, con el anticipo y los hitos ya cumplidos según `mission.done`, **acreditados una sola vez**;
  - el saldo inicial definido en la configuración.
- El viaje libre (`mission.free`) y la Albatros (`ship.model === 'albatros'`, depósitos del Sistema Solar) también tienen economía. La Albatros puede tener un contrato de transporte o de reabastecimiento que represente su viaje a Neptuno y vuelta, verificable con `flags['alb:neptuno']` y `flags['alb:vuelta']`.
- El autoguardado de `main.ts` no necesita cambios si todo vive dentro de `sim`. Comprobalo.

## Paso 5: pruebas (`tests/economy.test.ts` y las que hagan falta)

1. **Contabilidad**:
   - el saldo es igual a la suma de las entradas;
   - ninguna operación crea o destruye créditos sin una entrada;
   - un cobro pendiente se acredita exactamente una vez cuando el MT pasa `tArrive`, también con saltos de tiempo grandes.
2. **Hitos**: cada condición se cumple con un estado armado a mano y no se cumple sin él. No se pagan dos veces, ni siquiera después de guardar y cargar.
3. **Entrega por transmisión**: el pago queda pendiente durante d/c (≈ 3,22 años de GJ 784 a Umbral) y su monto es el del factor de transmisión.
4. **Compras**: trasvasar N kg cobra N × precio de esa estación, y cortar a mitad de camino cobra solo lo transferido.
5. **Remolque**: `requestTug` seguido de `stepTug` genera una factura según la distancia, y el contrato se cobra igual.
6. **Determinismo**: los contratos generados para una estrella son los mismos en dos simulaciones nuevas y después de cargar.
7. **Migración**: una partida `v: 2` (armala con `save()` y quitá `economy`, o bajá `v`) carga sin errores, con la economía inicial y los hitos acreditados una sola vez.
8. **Mejoras**: el tanque ampliado cambia `lh2Max`, la masa seca y el Δv disponible de forma coherente, y persiste al guardar y cargar.
9. **Calibración**: una prueba que reproduzca el recorrido de referencia de la Expedición Golondrina, reutilizando lo que haga `tests/return.test.ts`, o con estados sintéticos si es muy lenta. Tiene que comprobar estas relaciones (no valores exactos):
   - una expedición limpia (regreso por sus medios, Petrel recuperada, hipótesis resueltas) deja **ganancia neta positiva** y alcanza para una mejora intermedia;
   - la misma expedición con remolque deja una ganancia **claramente menor**, pero no ruinosa;
   - llenar los 30 t de LH₂ en Umbral cuesta una **parte significativa** del pago del contrato, de un 15 a un 35 %;
   - transmitir los datos de GJ 784 en vez de traerlos paga mucho menos y años más tarde.

Ejecutá `npm test` y `npm run typecheck`, y que pasen completos. Si un cambio toca el render o las fábricas de `src/render`, regenerá y verificá los recursos estáticos como dice el README:
```powershell
npm run assets:bake
```
```powershell
npm run assets:check
```
```powershell
npm run assets:verify
```
La economía no debería tocar `src/render`. Si lo toca, decilo.

## Paso 6: verificación en el navegador

Con el servidor de desarrollo (`npm run dev`) y la vista previa:
- empezá una partida en Umbral y comprobá el anticipo y la Expedición Golondrina como contrato en BITÁCORA;
- cargá LH₂ o servicios en una estación y comprobá el costo mostrado y el débito;
- desacoplá y comprobá la factura del puerto;
- revisá la consola del navegador: sin errores.

Mostrá capturas como prueba.

## Paso 7: documentación

- `docs/DESIGN.md`: sección nueva **«Economía de contratos»** con:
  - la regla de que la información vale cuando llega;
  - los tipos de contrato y sus entregables;
  - los costos;
  - la calibración y sus relaciones verificadas;
  - qué quedó diseñado y sin implementar.
- `README.md`: una línea sobre contratos y créditos en «Cabina» y lo que haga falta en «Verificar».

## Criterios de aceptación

- Todo crédito tiene una entrada en el libro con concepto y MT, y las pruebas lo comprueban.
- La Expedición Golondrina se juega igual que antes y ahora además paga, cobra y liquida.
- Hay al menos 4 tipos de contrato generados funcionando: efemérides, masa estelar, corredor y transporte o despliegue.
- La transmisión de datos paga con retraso de luz y con descuento.
- Las compras, las tasas, las reparaciones y el remolque se cobran solo por lo realmente transferido o usado.
- Las partidas viejas cargan. Guardar y cargar es determinista.
- No hay vocabulario ni mecánicas arcade.
- `npm test` y `npm run typecheck` en verde.

## Forma de trabajo

- Trabajá en la rama actual (`master`), sin crear ramas nuevas ni worktrees. No hagas commit ni push sin que te lo pida.
- El árbol de trabajo puede tener cambios sin commitear que no son tuyos (recursos estáticos, render): no los toques ni los reviertas.
- Avanzá por fases, cada una verificable:
  1. libro y precios;
  2. Expedición Golondrina como contrato;
  3. costos en estaciones y remolque;
  4. contratos generados y antecedentes;
  5. mejoras;
  6. UI completa y documentación.

  Al cerrar cada fase, corré las pruebas.
- Al terminar, informá qué se implementó, qué quedó diseñado sin implementar y por qué, los valores de calibración elegidos con su justificación, y el resultado de las pruebas con su salida.
