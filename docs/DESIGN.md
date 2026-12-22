# Star - Explorer — Documento de diseño

> Versión 0.1 · Primera experiencia jugable: *Expedición Golondrina* (HR 7703 → GJ 784 → HR 7703)

---

## 1. La propuesta en un párrafo

**Star - Explorer** es un simulador de exploración espacial para un jugador en el que pilotás la *Golondrina*, una nave científica pequeña con motor de pliegue hiperlumínico, desde una estación de frontera hacia estrellas reales del vecindario solar. Tu nave es observatorio, laboratorio y refugio: la volás en seis grados de libertad con física newtoniana, administrás energía, propulsante y calor, y usás instrumentos con límites reales para entender lugares que nadie vio de cerca. La gran licencia es que podés viajar más rápido que la luz, pero la información no: todo lo que sabés de tu destino es luz vieja, catálogos inciertos y el último mensaje de una sonda que hace años dejó de hablar. Llegar, mirar, corregir el modelo, decidir y volver —con datos que sólo vos podés traer— es el juego.

## 2. Las tres mecánicas distintivas

1. **Navegar con información vieja.** El mapa distingue lo *observado*, lo *inferido* y lo *desconocido*, y muestra la antigüedad de cada dato (luz de hace 3,2 años, mensaje de hace 3,2 años, medición de hace 40 minutos). Las predicciones tienen elipses de incertidumbre que crecen con el tiempo. Llegar a un sistema es observar, construir un modelo, elegir una aproximación y actualizarla.
2. **El pliegue isopotencial.** El motor sólo conecta puntos de igual potencial gravitatorio y conserva la velocidad relativa al cuerpo de referencia. La “altura” en el pozo gravitatorio es la moneda de la navegación interestelar: dónde y cómo te movés antes de saltar define dónde y cómo llegás. La distancia a la que salís de una estrella *mide* su masa.
3. **La nave como sistema térmico-energético.** Energía (J), potencia (W) y propulsante (kg) son recursos distintos; todo watt consumido termina como calor que los radiadores deben rechazar. Una avería tiene causa física y consecuencias en cadena que el jugador puede diagnosticar y explicar.

---

## 3. El contrato científico

Cada sistema del juego declara en qué categoría vive. La interfaz respeta esta separación (las etiquetas *catálogo*, *generado* y *ficción* aparecen en los paneles de datos).

### 3.1 Física establecida (se simula tal cual, dentro de su modelo)

| Fenómeno | Implementación |
|---|---|
| Inercia, 6 grados de libertad | Traslación y rotación independientes; cuerpo rígido con su tensor de inercia, ecuaciones de Euler, cuaterniones. El momento angular total se integra con un paso partido que lo conserva exactamente sin torque externo. En la Albatros cada desmontable suma su Steiner en su puesto de la cuna: con la cuna incompleta el tensor tiene un producto I_yz y deja de ser axisimétrico (un par opuesto, ≈ 11 % entre los dos momentos transversales principales). La actitud se integra en ejes principales, un giro alrededor del eje x de la nave (test). |
| Torque de gradiente gravitatorio | `τ = Σ 3μ/r⁵ · (r_b × I·r_b)` de los cuerpos cercanos, sobre la actitud. En órbita baja de la Tierra, fuera del equilibrio, es de 6–9 N·m en la Golondrina y ≈ 150 N·m en la Albatros cargada. Carga las ruedas y cuesta hidracina de desaturación. Sin asistente, la nave libra alrededor de la vertical local con el período analítico (≈ √3·n, test). |
| Gravitación newtoniana | La nave siente la suma de todos los cuerpos del sistema (estrella, planetas, lunas). |
| Masa variable | `ṁ = −F/(Isp·g₀)` por cada propulsor; el centro de masa se asume fijo, también con un par de desmontables desparejo en LH₂ mientras el motor lo vacía (de 0,6 a 1,4 m fuera del eje según la carga, sin el torque que eso le daría al empuje). Tsiolkovsky se cumple por construcción (test). |
| Límites de empuje | Motor principal 60 kN, RCS 16 × 2250 N, giróscopos de control de momento (4 CMG en pirámide; se llaman «ruedas» en la telemetría, y sus singularidades geométricas no se modelan) con envolvente esférica de momento angular `|h| ≤ h_max` y torque limitado en la dirección pedida. |
| Balance energético | Bus eléctrico: reactor (potencia) + batería y acumulador (energía). Cada carga consume potencia; toda potencia eléctrica termina como calor. |
| Disipación térmica | Radiadores Stefan-Boltzmann `Q = εσA(T⁴ − T_amb⁴)` menos absorción solar según orientación e iluminación (eclipses incluidos). |
| Propagación de señales | Toda observación usa tiempo de luz (posición retardada iterada). Las balizas emiten a c. |
| Radiación | Dosis por fondo galáctico, eventos estelares y cinturones planetarios, con blindaje por compartimento. |
| Incertidumbre instrumental | Cada medición tiene ruido gaussiano según sensibilidad, resolución y tiempo de integración (`σ ∝ 1/√t`). |
| Relatividad ordinaria | Dilatación cinemática y gravitatoria del reloj de a bordo, aberración. Se calculan y se muestran: a < 100 km/s son ≪ 1 s por mes. |

### 3.2 Aproximaciones necesarias (declaradas)

| Aproximación | Por qué conserva las decisiones |
|---|---|
| Planetas y lunas sobre órbitas keplerianas fijas (cónicas anidadas) | Las efemérides no derivan numéricamente; la nave sí se integra con N cuerpos. Las decisiones de encuentro dependen de la nave, no de perturbaciones seculares de los planetas. |
| Planetas del Sol con sus elementos orbitales reales (J2000, eclíptica; Standish/JPL), propagados con el movimiento medio hasta MT 0 = año 2384 (sin las variaciones seculares de ϖ y Ω, décimas de grado por siglo) | Antes eran generados (e = 0,02, inclinaciones de ~2,7° con nodos al azar): la Tierra y Marte quedaban a 4,1° en vez de 1,85° y toda ventana costaba de 1,7 a 2 veces lo real. Las partidas guardadas antes (versión 1) se trasladan al cargar: la nave en vuelo junto a un planeta y la salida planificada de un pliegue hacia el Sol se mueven con el planeta, el modelo toma las efemérides nuevas y un plan del piloto IA en el sistema solar se descarta con un aviso. |
| Corrección del marco para la nave (`StarSystem.frameAccel`): a = Σ g(x) + [a_rieles(R) − Σ_{b≠R} g_b(R)], con R su cuerpo de referencia | Sobre rieles la Tierra no cae hacia la Luna, la Luna no siente la marea del Sol y la estrella no se mueve por los planetas. Sin la corrección, la nave sentía esas atracciones de lleno respecto de su referencia (≈ 3·10⁻⁵ m/s² cerca de la Tierra o de la Luna, 20 veces la marea real). Con ella, el movimiento relativo a R es dos cuerpos más las mareas reales. |
| Las estaciones libres (Selene, Umbral y las estaciones de servicio del Sistema Solar) también van sobre rieles keplerianos, sin las mareas. A menos de 100 km de una, la corrección del marco se toma respecto de la estación: a = Σ g(x) + [a_rieles(S) − Σ g(S)]. Entre 100 y 300 km se apaga con un suavizado C¹ (`sim/shiparc.ts`) | La nave sí siente las mareas y la estación no: la marea de la Tierra a 5000 km de la Luna (≈ 7·10⁻⁵ m/s²) separaba 22 km por día de Selene a una nave puesta en su mismo estado. Con la corrección local, cerca de la estación el movimiento relativo es su atracción diferencial exacta: la nave co-ubicada la acompaña (< 1 m en 24 h, test) y una 200 m más afuera deriva como derivaría de verdad, con un error del 1 % (test). Más allá de 300 km la nave siente las mareas y la estación no: alrededor de Selene, unos 20 km por día de diferencia entre la órbita de la estación y la que tendría con mareas, que el encuentro corrige de cerca. Los depósitos de los puntos de Lagrange no la llevan: sostienen su posición con propulsores, y una nave libre a su lado deriva de verdad. |
| Las pistas de los planetas y lunas del Sistema Solar casi no tienen ruido de proceso (10⁻¹⁴ contra 10⁻⁶ m²/s³) | Son las efemérides de la humanidad, con errores de km en décadas. Con el ruido de un cuerpo medido por la nave, en un año la σ de Venus llegaba a ≈ 100 000 km y el piloto IA la quería medir sin fin, desde lejos, hasta rendirse a las 40 observaciones en medio del crucero. |
| El modelo de navegación propaga cada cuerpo con μ = G(M_padre + m) | Es el problema de dos cuerpos: sin la masa propia, el período de la Luna salía un 0,6 % largo y su predicción se corría ≈ 600 km por día (110 000 km en dos meses; la nave en órbita lunar se creía fuera de la esfera de la Luna). |
| Integrador Dormand-Prince 5(4) adaptativo para la nave, por el método de Encke: se integra sólo la desviación respecto de la cónica osculadora alrededor del cuerpo de referencia, en coordenadas relativas a él (`sim/shiparc.ts`). Durante el empuje se usan pasos fijos cortos. Un paso que el control lleva a su mínimo (1 ms) sin cumplir la tolerancia se acepta, pero se cuenta y se avisa en la bitácora (test) | Antes la tolerancia se escalaba a la posición heliocéntrica, ≈ 1,5 m por paso junto a la Tierra y ≈ 45 m junto a Neptuno: una órbita de 2100 km a ×100 000 se corría ≈ 0,9 km en 10 días. Ahora se corre metros (test). El estado se guarda absoluto, con el ulp de la posición del sistema: ≈ 1 mm a 30 UA. |
| El campo que siente la nave depende de su cuerpo de referencia (la corrección del marco de arriba) | Al cruzar el borde de una esfera de influencia, la aceleración salta en la diferencia entre las dos correcciones: ≈ 3·10⁻⁵ m/s² en el borde de la esfera de la Tierra, que es el tirón de la Luna sobre la Tierra. Es la consecuencia de los rieles, y el salto no es conservativo. El subpaso se corta en el cruce (bisección) para que cada tramo use su cuerpo. |
| Gravedad de cuerpos esféricos: sin J2 ni armónicos | Las estaciones también van sobre rieles keplerianos, así que todo es coherente dentro del juego. Falta la regresión nodal de la órbita baja (varios grados por día en la Tierra), que Orbiter y Principia sí modelan. |
| Por encima de ×100, la actitud de un asistente de apuntado va sobre rieles, pero sólo si ya convergió | La convergencia se verifica: con más de 2° de error o 0,06 °/s de diferencia con el giro del blanco, la aceleración temporal no pasa de ×100 (y el salto de tiempo se niega), así que un tumbo se frena con las ruedas y el RCS, pagando la hidracina (test). Sobre rieles, la actitud pedida se calcula en cada subpaso con la navegación a esa hora: en LVLH (prógrado, radial…) gira con el marco orbital, sin el cuadro de atraso que creaba un torque de gradiente que dependía de los FPS (test). Las ruedas guardan todo el momento angular que sobra, h = q⁻¹·L − I·ω_blanco, con el gradiente gravitatorio del paso. Nada se crea ni se borra, y el RCS desatura lo que pasa del 80 %. Si no alcanza, el sobrante queda en el casco: la nave empieza a girar, se avisa y la aceleración temporal baja. Sin asistente, el giro libre se integra con la partición de Lie–Poisson por ejes, de 4.º orden. Conserva \|L\| exactamente y la energía sin deriva, también en un tumbo cerca del eje intermedio (efecto Dzhanibekov con su período analítico, test). |
| En el salto de tiempo, sin asistente de actitud, el giro libre se integra con el gradiente gravitatorio sobre la trayectoria del tramo, con pasos de T/40 de la órbita y subpasos según la escala de la rotación o de la libración (`spinOnRails`). La posición entre dos muestras del tramo sale de la cónica. El costo se acota a 5·10⁴ subpasos por tramo y nunca pasa de 1,5 rad por subpaso. Un tumbo de más de 0,5 °/s impide el salto | Antes ω se ponía en cero y la actitud quedaba congelada ≈ 30 días por tramo, y un umbral de 10⁻⁴ rad/s en el marco inercial le negaba el salto a una nave estabilizada por gradiente en órbita baja, que gira con n ≈ 1,1·10⁻³ rad/s. Ahora 2 días saltados dan la misma actitud que simularlos enteros, con 0,4° de diferencia (test). El límite de 0,5 °/s es por costo: un tumbo más rápido pediría subpasos de segundos durante meses, y se frena antes con «anular rotación». |
| Arrastre atmosférico respecto del centro del cuerpo, sin atmósfera corrotante | En órbita terrestre baja, la velocidad relativa al aire sale ≈ 6 % alta (≈ 12 % más arrastre) y falta la componente transversal que cambia la inclinación. El aerofrenado del juego son pasadas por la alta atmósfera de un planeta (el error se absorbe en la incertidumbre de la densidad), no reentradas guiadas. |
| Potencial galáctico como término lineal local (`g ≈ 2·10⁻¹⁰ m/s²` hacia el centro) | Afecta la nivelación isopotencial entre estrellas con la magnitud correcta. |
| Estrella fija en el origen del sistema (sin bamboleo baricéntrico) | El bamboleo sólo importa para la detección remota por velocidad radial, que el juego trata como dato previo. |
| Térmico de parámetros concentrados (4 nodos: reactor/primario, anillo, cabina/aviónica, radiadores) | Reproduce constantes de tiempo y límites de rechazo, que son lo que obliga a decidir. |
| Modelo de navegación: filtro de Kalman extendido sobre el vector de estado de cada cuerpo (dirección, distancia y Doppler), con reinicialización cuando la incertidumbre supera la órbita | Produce predicciones e incertidumbres coherentes sin ajuste orbital completo. |
| Posición propia y navegación relativa: la estimación propia se modela como verdad + error (estimador simulado, estadísticamente equivalente). Tras medir un planeta con radar, la geometría nave–planeta se considera conocida (cámara de navegación de gran campo) durante 3 días y las lunas se miden con astrometría diferencial | Cerca de un planeta lo que decide es la posición relativa, no la absoluta. |
| Asistente de encuentro: Lambert de una revolución sobre el modelo kepleriano alrededor del cuerpo padre del objetivo (barrido de instante y tiempo de vuelo, mínimo Δv con penalización por duración); las balizas de Umbral transmiten su efeméride en cada fijación | Ignora la marea de la estrella y los demás cuerpos: falla por kilómetros en vuelos de horas, y eso es justamente lo que obliga a corregir de cerca, como en un encuentro real. |
| Masa de un planeta por radiociencia (seguimiento ≥ 6 h): estimador simulado con σ = 0,3 % | Reemplaza un ajuste dinámico completo con el mismo resultado observable. |
| Cinturones de radiación de un gigante tipo Saturno: ~4 mSv/h a 300 000 km, ∝ r⁻³ | Hace del periastro bajo una decisión con costo, sin volverlo letal. |
| Relación espectro → masa, radio y luminosidad por tabla de secuencia principal, ±10 % | Es lo que un catálogo permite saber a distancia; la masa verdadera se descubre al llegar. |
| Posiciones estelares reconstruidas del mapa de Imperial por proyección inversa | Conserva la geometría del vecindario con incertidumbre declarada (campo `sp` del catálogo). |
| Tiempo acelerado con sub-pasos y detección de eventos | El simulador nunca atraviesa un evento detectable por la nave. |

### 3.3 Postulados ficticios (la única gran licencia y sus reglas)

* Existe el **motor de pliegue**: un campo que desplaza una región de espacio con la nave adentro a velocidad efectiva mayor que c. **No es una consecuencia demostrada de la relatividad general**: las métricas tipo Alcubierre requieren densidades de energía negativas que no sabemos producir y, probablemente, no existen en cantidades útiles. Sus materiales, su funcionamiento interno y todas sus reglas (sección 5) son invención del juego.
* Existe un **Marco de Tránsito** preferente para los pliegues. Esto rompe la invariancia de Lorentz para este fenómeno; es un postulado para evitar paradojas, no una solución física.
* El **sensor de tensión del campo** y el **acumulador de campo** son parte de esa ficción.
* Los **sistemas planetarios** de HR 7703 y GJ 784 son *generados* por el juego: el catálogo no registra planetas confirmados en esas estrellas. Las estrellas, sus tipos espectrales y posiciones provienen del catálogo (SIMBAD / NASA Exoplanet Archive vía Imperial).

Fuera de esas licencias, todo lo demás respeta la sección 3.1.

---

## 4. Viajar más rápido que la información

### 4.1 La regla

La nave cruza distancias interestelares más rápido que la luz; sus sensores convencionales no. Toda observación de un objeto a distancia *d* muestra su estado de hace *d/c*. Cada dato del modelo de navegación guarda **cuándo se emitió**, **cuándo se recibió**, **con qué instrumento** y **qué incertidumbre** tiene.

### 4.2 Lo que muestra el mapa

| Categoría | Representación | Ejemplo |
|---|---|---|
| Observado | Objeto con elipse 1σ/3σ propagada; antigüedad del último dato | Gigante GJ 784 b tras 3 astrometrías: ±1 200 km, dato de hace 11 min |
| Inferido | Región probable (banda orbital con arco de fase) | El mismo gigante antes de llegar: “período 168 ± 4 d, inclinación desconocida, fase de hace 3,2 años” |
| Desconocido | Nada. A lo sumo, “región no relevada” sombreada | Lunas no detectadas, toros de polvo |

### 4.3 Consecuencias de diseño

* **Expediciones.** Un salto largo hacia una región con datos viejos es una apuesta. La estrategia segura —salir lejos de los peligros inferidos, observar con luz fresca (minutos de antigüedad en vez de años) y después hacer un salto corto y preciso— cuesta energía, tiempo y calor extra.
* **Rescates.** Cuando llega el pedido de auxilio de alguien a 3 ly, el pedido ya tiene 3 años. Rescatar es predecir dónde estará la nave o sonda ahora a partir de su último estado conocido, con incertidumbre que creció durante todo ese tiempo. La *Petrel* es el primer caso.
* **Cartografía.** Una ruta conocida vale porque su información es reciente y verificada. Cada expedición que vuelve con efemérides precisas convierte un destino en un **corredor**: menos dispersión de salida, salidas más cercanas a los objetivos.
* **Comunicaciones.** Las balizas transmiten a c. Para llevar información entre estrellas más rápido que la luz alguien tiene que transportarla en un motor de pliegue: una nave o una futura cápsula-correo. La estación no se entera de tu éxito —ni de tu accidente— hasta que vos volvés o la luz llega. Pedir ayuda desde otra estrella es, en la práctica, imposible: la ayuda solo existe donde alguien puede verte a tiempo.

---

## 5. El motor de pliegue: reglas exactas

Todas las reglas de esta sección son **postulados ficticios**. Los números son los de la *Golondrina*.

| # | Regla | Valor |
|---|---|---|
| R1 | **Marco de Tránsito (MT).** Los pliegues ocurren en el marco de reposo del Estándar Local de Reposo galáctico. Toda llegada ocurre después de su partida en tiempo MT: `t_lleg = t_part + t_formación + D / v_ef`. Como el orden MT es global y todo pliegue lo respeta, no existen trayectorias que regresen al propio pasado. Las señales sólo viajan a c o dentro de naves. | — |
| R2 | **Tiempo a bordo.** Dentro de la burbuja el reloj avanza igual que el tiempo MT. **No se aplican las fórmulas relativistas de un objeto ordinario a `v_ef`.** | — |
| R3 | **Condiciones de formación.** (a) gradiente de marea local `τ = Σ 2GMᵢ/rᵢ³ < τ_max`; (b) motor principal apagado y `‖ω‖ < 0,1 °/s` durante toda la formación; (c) acumulador ≥ energía de formación; (d) anillo bajo su temperatura de formación; (e) solución de salida válida a distancia ≤ `D_max`. | `τ_max = 10⁻⁹ s⁻²` (≈ 0,043 UA de una estrella solar, 93 000 km de la Tierra, 630 000 km de Júpiter; se subió desde 10⁻¹⁰ para acortar el escape inicial de ≈ 33 h a ≈ 13 h); formación 90 s; `E_form = 4 GJ`; anillo < 420 K; `D_max = 12 ly` |
| R4 | **Isopotencial.** El campo sólo conecta puntos de igual potencial gravitatorio Φ (estrella + planetas + lunas + término galáctico). Se admite un desajuste `|ΔΦ| ≤ ΔΦ_max` que se nivela en el lugar: subir cuesta `m·ΔΦ` del acumulador; bajar descarga `m·|ΔΦ|` como calor en el anillo. Si el desajuste real supera la tolerancia (modelo erróneo), la salida **se desliza a lo largo del gradiente** hasta el nivel exacto (*deriva isopotencial*), sin costo de nivelación. | `ΔΦ_max = 2·10⁴ J/kg` (≈ 1,4 GJ para 70 t) |
| R5 | **Correspondencia de estados.** La velocidad relativa al cuerpo de referencia de salida es igual, como vector en la orientación MT, a la velocidad relativa al cuerpo de referencia de entrada. El cuerpo de referencia es el menor cuerpo cuya esfera de influencia de Laplace contiene el punto. Orientación y rotación de la nave se conservan. | — |
| R6 | **Energía, potencia y calor.** Formación: `E_form` del acumulador, 15 % como calor inmediato en el anillo. Sostén: `P = P_ref·(v_ef / v_ref)²` desde el bus (reactor y acumulador); el 100 % vuelve como calor que el intercambiador del anillo vuelca al circuito primario, por eso la capacidad de los radiadores limita `v_ef`. El anillo, además, se enfría radiando por su propia superficie (≈ 100 m²). Colapso planificado: 0,4 GJ de calor. Colapso forzado: 1,6 GJ de calor y daño al anillo. | `P_ref = 250 kW`, `v_ref = 400 c`, `50 c ≤ v_ef ≤ 2 000 c` |
| R7 | **Precisión.** Dispersión de salida `σ = k·D·(v_ef / v_ref)^1,5`, más el error del modelo (posición de los cuerpos y su potencial). | `k = 2·10⁻⁸` → 3,2 ly a 400 c: σ ≈ 610 000 km; salto de 0,1 UA: ≈ 300 m |
| R8 | **Sin maniobras dentro de la burbuja.** La trayectoria es recta en el MT. En el último 15 % del tramo el **sensor de tensión** percibe Φ y τ del entorno de salida y permite: continuar, tomar la **salida alternativa** preprogramada (+0,5 GJ) o **abortar**. | — |
| R9 | **Aborto.** Invierte el campo y sale en la superficie isopotencial de partida, con dispersión nueva. Cuesta otra `E_form`: por eso se reserva energía. | — |
| R10 | **Colapso forzado.** Si se agota el acumulador o el anillo supera 600 K, la burbuja colapsa sobre el extremo isopotencial más cercano del tramo con dispersión ×20, 1,6 GJ de calor y daño al anillo. Si la salida real cae dentro de una zona de marea (`τ > τ_max`), colapsa en la frontera de esa zona con las mismas consecuencias. | — |
| R11 | **Ciclo entre tramos.** Formar requiere anillo < 420 K y acumulador recargado (≤ 450 kW de carga). | 10 GJ de capacidad |
| R12 | **Masa.** `E_form` depende del volumen de la burbuja, no de la masa; la nivelación sí escala con la masa. | Albatros: burbuja ×12 → 48 GJ, 3 MW a 400 c |

### 5.1 Por qué no hay energía ni propulsante gratis

Sea `ε = ½|v_rel|² + Φ` la energía mecánica específica medida en el marco del cuerpo de referencia. R4 conserva Φ (salvo la nivelación, que se paga o se disipa) y R5 conserva `|v_rel|`; entonces **todo pliegue conserva ε**. Entre pliegues, la nave obedece mecánica ordinaria, que también conserva ε en cada marco salvo asistencias gravitatorias reales. Ningún pliegue devuelve energía al acumulador y cada uno consume `E_form + ∫P dt > 0`. Por lo tanto, ningún ciclo de activaciones puede producir energía mecánica neta ni ahorrar propulsante más allá de lo que permitiría la mecánica real; lo único que el motor “regala” es cambiar de marco de referencia —su razón de ser— y eso tiene costo. El test `warp.test.ts` recorre ciclos aleatorios y verifica que ε se conserva y que el acumulador sólo baja.

El caso clásico de abuso —caer hasta el periastro y saltar hacia afuera conservando la velocidad— queda bloqueado: al salir más arriba en el pozo hay que pagar la diferencia de Φ (imposible con 10 GJ para diferencias grandes), y R3 prohíbe formar el campo cerca de los cuerpos donde las velocidades son altas.

### 5.2 Consecuencias jugables

* Desde una órbita circular se llega a otra estrella con la misma rapidez, y como en un punto isopotencial la velocidad circular es la misma (`v_c² = GM/r = |Φ|`), **si la dirección es tangente llegás en órbita circular**. Como la dirección se conserva, elegir *cuándo* saltar en tu órbita define el plano y el sentido de tu órbita de llegada.
* Salir desde el apoastro, donde te movés lento respecto de tu cuerpo de referencia, te hace llegar lento.
* Si el modelo sobreestima la masa de la estrella destino, salís más adentro de lo planeado. El radio real de salida, con Φ conocido, da `M = |Φ|·r/G`: **el tránsito es un instrumento**.
* Volver a casa exige volver al *nivel* de la estación. Si te quedaste más abajo en un pozo (por falta de propulsante), llegás más cerca de tu estrella que la estación y tenés que pedir que te busquen.

### 5.3 Decisiones del viaje

* **Pocos tramos largos o tramos de reconocimiento:** directo al gigante con datos de hace 3 años, o salida segura lejos de él, observación y salto corto.
* **Reserva para una salida alternativa:** 4 GJ más en el acumulador habilitan abortar.
* **Velocidad efectiva vs. precisión y calor:** más rápido = menos tiempo de soporte vital, más dispersión y más calor; con un radiador dañado, el límite térmico baja `v_ef`.
* **Cuándo interrumpir:** el sensor de tensión compara el potencial que percibe con el modelado; una discrepancia grande significa que el modelo está mal.

---

## 6. La nave: *Golondrina* (ECV-7)

| Sistema | Especificación | Interacciones |
|---|---|---|
| Masa | 42 t en seco (anillo 9 t) + 30 t LH₂ + 0,6 t hidracina | Δv total ≈ 4,8 km/s |
| Propulsión principal | Cohete térmico nuclear bimodal, 60 kN, Isp 900 s | Durante el empuje, el reactor entrega menos potencia eléctrica; calor de decaimiento posterior al circuito primario |
| Control de actitud | 4 giróscopos de control de momento (800 N·m, 25 000 N·m·s) + 16 RCS de hidracina (2250 N, Isp 220 s) | Los asistentes giran con los CMG (≈0,46 °/s, sin propulsante); el RCS traslada y desatura. Con el RCS (×5 respecto del diseño original, a pedido de jugabilidad) la nave gira ≈ 1 °/s² en cabeceo; el consumo por impulso no cambia, pero a pleno gasta ≈ 2 kg/s de hidracina |
| Energía | Reactor en modo potencia 600 kWe (eficiencia 25 %); batería 1,5 GJ; acumulador de campo 10 GJ | Potencia ≠ energía: el reactor limita lo sostenible y las baterías permiten picos |
| Térmico | Circuito primario (reactor + anillo), circuito de cabina, 2 alas de radiadores de 55 m² (ε 0,88) | Radiadores iluminados rechazan menos; el eclipse enfría |
| Soporte vital | 15 kW; reserva de O₂ y agua; refugio blindado contra tormentas | Dosis acumulada del piloto |
| Sensores | Ver sección 7 | Cada uno con potencia, calentamiento y tiempo de integración |
| Comunicaciones | Antena de alta ganancia 10 kW; recepción de balizas | Sólo a velocidad de la luz |
| Computadora de navegación | Filtro de Kalman, predictor, planificador de maniobras y de pliegues | Sólo usa datos medidos |
| Sondas | 2 sondas de muestreo, 1 dron de servicio | El dron repara y captura |
| Compartimentos | Cabina, laboratorio, bodega, sala de máquinas, anillo | Componentes con salud 0–100 % y causas de falla |

### 6.1 Averías con causa física

| Causa | Síntoma | Consecuencia | Recuperación |
|---|---|---|---|
| Impacto de polvo en un radiador | Caída de presión de un lazo, temperatura del primario en alza | Menos rechazo térmico: hay que limitar reactor, instrumentos y `v_ef` | Aislar el lazo; reparar con el dron (tiempo + dosis); operar en eclipse |
| Saturación de ruedas | Actitud que deriva | Pérdida de puntería durante observaciones | Descarga con RCS (hidracina) |
| Sobretemperatura del anillo | Formación bloqueada | Esperar, enfriar, bajar `v_ef` | Orientar radiadores a la sombra, reducir cargas |
| Evento de partículas | Dosis alta, errores en electrónica | Ruido en instrumentos, reinicios | Refugio, esperar, re-medir |
| Colapso forzado | Anillo dañado | Más calor por formación | Reparación parcial en estación |

### 6.2 La tercera nave: *Hornero* (ECM-4), carguero mediano

Un carguero para mover carga entre las estaciones y los depósitos: no explora como la *Golondrina* ni cruza el Sistema Solar como la *Albatros*. Es hardware espacial a la vista, sin un casco cerrado alrededor de la carga: un morro de cabina, un habitáculo y una celosía abierta con los tanques y el contenedor de carga. El nombre es el del pájaro que arma su casa pieza por pieza. Especificación en `src/ship/config.ts` (`HORNERO`) y exterior en `src/render/hornero.ts`.

| Sistema | Especificación | Por qué |
|---|---|---|
| Papel | Carguero mediano de pliegue: contratos de transporte entre Umbral, Selene, el depósito Tierra–Luna y el de Marte | Más carga que la *Golondrina* (2–15 t por contrato contra 0,4–2,4 t) y menos Δv que la *Albatros* |
| Tripulación | 3 (piloto, ingeniero, cargador); soporte vital para 720 días | Viajes cortos entre estaciones que reponen |
| Masa | 64 t en seco (morro, habitáculo y cabina 12 t, celosía 6 t, contenedor 3 t, tanques 5 t, esferas 1,5 t, cuatro NTR con sus escudos 16 t, unidad Brayton 3 t, alas 4 t, bobinas de pliegue 6 t, sistemas y reserva 7,5 t) + 42 t de LH₂ + 1,2 t de hidracina; contenedor presurizado para 25 t | — |
| Propulsión | Cuatro cohetes térmicos nucleares de 35 kN (140 kN), Isp 900 s, cada uno con su escudo de sombra; 670 MW térmicos a pleno. En modo eléctrico los cuatro núcleos alimentan una unidad Brayton común | Δv ≈ 4,4 km/s vacía, ≈ 4,0 km/s con 8 t y ≈ 3,7 km/s con 15 t; 1,15–1,3 m/s². Cuatro motores chicos: la nave sigue volando con uno fuera de servicio |
| Propulsante | Cuatro tanques de LH₂ de 3,7 × 15 m (≈ 150 m³ cada uno) en las diagonales de la celosía, con manta multicapa de tela beta blanca y bandas de kapton dorado en las juntas de los domos; ocho esferas de titanio en los huecos (hidracina y agua adelante, helio atrás) | Tanques a la vista: absorben el Sol como el de la *Golondrina* (de costado se ven ≈ 2, 110 m²); criorrefrigeradores de 3 kW |
| Control de actitud | 4 CMG (1.200 N·m, 35 000 N·m·s) y RCS de 3 kN: puertos en la nariz y cuatro bloques en el cuadro de empuje | La misma aceleración angular que la *Golondrina* con ≈ 5,7·10⁶ kg·m² cargada |
| Energía | Reactor de 450 kWe (25 %), batería 1,2 GJ, acumulador de campo 6 GJ | El techo lo pone el radiador: 1,35 MW de calor del reactor más las bombas |
| Térmico | Dos alas de radiadores en acordeón, tres paneles de 2,2 × 10 m cada una: los dos de afuera son del primario (88 m² de planta, dos caras, ε 0,88): rechazan ≈ 1,47 MW a 640 K. Plegadas de pie contra la celosía, por fuera de los tanques, irradian el 8 %. El panel de la raíz y dos bandas sobre el habitáculo son el circuito de cabina (140 m² que irradian, ≈ 54 kW a 295 K) | — |
| Pliegue | Bobinas en los dos cuadros octogonales extremos de la celosía (6 t); con las alas desplegadas lo más lejano es la nariz: burbuja de ≈ 16,3 m de radio, volumen 0,5 de la *Golondrina* (R12) | Formar cuesta 2 GJ y el sostén ≈ 125 kW a 400 c; con el 70 % del reactor (315 kW) sostiene ≈ 635 c sin tocar el acumulador (`vEffPowered`): la burbuja chica compensa el reactor chico |
| Aerofrenado | Cd·A ≈ 420 m² de costado. Las losetas negras de la nariz y la panza protegen el morro, no la celosía | Sin escudo térmico para la nave entera, como las otras |

**Arquitectura** (de proa a popa, 32 m): morro romo de cabina de inspiración orbitador (sin ser la réplica de ningún vehículo), con lomo de losetas blancas, panza y nariz de losetas negras, puertos del RCS en la nariz y el collar de acople en la punta. La cubierta de vuelo tiene siete ventanas: cinco en fila al frente (un parabrisas central de una pieza, dos en diagonal y dos laterales) y dos cenitales en el techo. Sus esquinas salen de `render/cabinWindows.ts` (`horneroWindowCorners`) y el interior se ve a través de ellas. Detrás vienen el módulo habitable cilíndrico de 4,4 m (paneles blancos, escotilla circular, cajas de equipos, botellas de gases, antena parabólica de 1,2 m arriba y radiadores de cabina en bandas) y la celosía de 16 m: cuatro largueros, cuadros cada 2 m, dos cuadros octogonales extremos, el contenedor de carga sobre el eje, los tanques y las esferas. Atrás, las alas de radiadores en las raíces laterales, el cuadro de empuje con la unidad Brayton y los cuatro módulos de motor. Rótulos propios: nombre en el habitáculo, matrícula LV-H427 y bandera argentina en el lomo del morro, LH₂ en los tanques y avisos en castellano.

**Cabina** (`render/cockpit/horneroShell.ts` y `horneroDeck.ts`): los mismos siete vidrios del morro, cada uno en un marco grafito de esquinas redondeadas con un filete metálico, y el casco interior, que es la misma cáscara convexa del morro (ventanas y pies de `cabinWindows.ts`) vista desde adentro: interior y exterior coinciden por construcción.

* **Tablero envolvente:** un único vidrio negro, en un bisel acolchado de cuero con costura, reúne las tres pantallas principales, la franja de estado (cronómetro, modo y asistente, empuje, avisos maestros), la línea de misión, las condiciones del pliegue y dos indicadores verticales: alineación con el objetivo (±20°) y propelente (LH₂ e hidracina).
* **Alas:** dos vidrios trapezoidales a los lados de la visera, con los anunciadores de NAVEGACIÓN y SISTEMAS; el segundo suma la tendencia de temperaturas.
* **Barra de asistentes, pedestal y consolas laterales:** las mismas teclas y pulsadores protegidos de las otras naves, con los mismos identificadores. Las consolas laterales son de cuero, con una línea de luz ámbar (roja y tenue de noche); la de babor lleva la placa de iluminación con una perilla de brillo. Los mandos de empuje y rotación van en el canto interior de cada consola.
* **Consola del techo:** las ventanas cenitales están separadas por una franja de 50 cm y la consola de disyuntores se diseña para el hueco que queda entre los marcos (35 × 68 cm, seis secciones, palancas en relieve). Antes era una textura repetida sobre las caras del techo: los marcos la cortaban y quedaba al revés.
* **Mirada de reposo:** 16° hacia abajo (8° en las otras naves), para abarcar el parabrisas y las pantallas.

Las consolas HTML y el asiento son los de las otras naves. `dev/cabina.html?ship=hornero` muestra la cabina sola, sin la escena, para ajustarla rápido.

---

## 7. Instrumentos

| Instrumento | Mide | Alcance / límites | Potencia | Tiempo |
|---|---|---|---|---|
| Cámara óptica (0,5 m) | Dirección, brillo, fase | Campo de adquisición 2°; resolución 1,2 µrad; magnitud límite 18 + 1,25·log₁₀(t/60 s) | 0,4 kW | 10 s – 1 h |
| Infrarrojo térmico (3–25 µm) | Temperatura de brillo, flujo térmico | Campo 1°; resolución 24 µrad; requiere enfriar 20 min | 2 kW | 30 s – 1 h |
| Espectrómetro | Composición (absorción/emisión) | Necesita SNR alta; ideal en ocultaciones | 1,2 kW | 5 min – 2 h |
| Radar | Distancia y velocidad radial | ∝ (P·σ)^¼: 1 m² a ~50 000 km; una luna a ~10 M km | 25 kW | 1 – 60 s |
| Lidar | Distancia y actitud del blanco | ≤ 500 km, cm de precisión | 3 kW | continuo |
| Magnetómetro | Campo local in situ | Sólo donde está la nave | 0,1 kW | continuo |
| Detector de partículas | Polvo, iones, radiación in situ | Sólo donde está la nave; sonificado | 0,3 kW | continuo |
| Sonda de muestreo | Composición in situ de una pluma | Un solo uso | — | horas |
| Sensor de tensión (ficción) | Φ y τ del entorno de salida | Último 15 % del tramo | — | — |

Los instrumentos ópticos están fijos al casco: **para observar hay que apuntar la nave**. Pilotar es parte de la ciencia.

Modos de observación: *medir* (una integración), *barrido* (mosaico sobre la región de incertidumbre; para una luna se centra en su planeta) y *seguimiento* (cámara + radar cada 20 min). Determinar una órbita exige observar ≥ 30 % de ella; pesar un planeta exige seguirlo con radar ≥ 6 h desde dentro de su esfera de influencia (radiociencia).

**Física emergente verificada al jugar:** un barrido puede no encontrar a Ámbar porque está eclipsado por Cierzo (sólo el infrarrojo lo vería); el informe de la Petrel conserva el plano de las órbitas pero no la fase, perdida tras 3,4 años.

---

## 8. El universo

* **Catálogo real**: 3 369 sistemas del mapa de Imperial (vecindario solar hasta ~460 ly, Híades, Pléyades) con posición 3D reconstruida, tipo espectral, componentes binarias y bandera de exoplanetas confirmados. Cada dato conserva su procedencia.
* **Sistemas generados al viajar**: cualquier estrella del catálogo elegida en la CARTA recibe un sistema generado con semilla fija (ver 10.4).
* **Sistemas generados**: a partir del tipo espectral (masa, luminosidad, temperatura), se generan órbitas con espaciado aproximadamente geométrico, estabilidad aproximada por separación en radios de Hill mutuos, temperatura de equilibrio `T = T★·√(R★/2a)·(1−A)^¼`, densidad según tipo (rocoso/helado/gaseoso) y atmósferas según escape térmico. Todo lo generado lleva la etiqueta *generado*.
* **Escalas**: unidades SI internas; el mapa usa escalas logarítmicas declaradas y reglas de distancia.
* **Rarezas**: los fenómenos extremos (estrellas variables, enanas blancas, planetas errantes) conservan su frecuencia y consecuencias.

---

## 9. La primera misión: *Expedición Golondrina*

**Contexto.** Hace tres años y dos meses la sonda automática *Petrel* llegó a GJ 784, una enana roja a 3,2 ly de la estación Umbral. Su último mensaje, que llegó hace dos meses a velocidad luz, describía un gigante gaseoso, dos lunas y “calor inexplicable” en una de ellas. Después, silencio. La *Golondrina* es la primera nave tripulada en ir.

| Paso | Qué hace el jugador | Qué aprende |
|---|---|---|
| 1. Preparar y desacoplar | Lista de chequeo (reactor, radiadores, alineación), desacople con RCS, alejarse 200 m | La masa, traslación vs. rotación, referencias de velocidad |
| 2. Maniobra convencional | Elevar el apoastro sobre Ceniza para salir de la zona de marea (τ) | Nodos de maniobra, prógrado, combustible, por qué no se puede saltar desde cualquier lado |
| 3. Planificar el tránsito | Mapa galáctico, datos viejos, nivel isopotencial, estrategia de salida, `v_ef`, reserva | La regla del pliegue, la antigüedad de los datos |
| 4. Llegar con información incompleta | Salida: la deriva radial revela la masa real de GJ 784 | Que el modelo estaba mal y por cuánto |
| 5. Observar y corregir | Fijar posición; detectar el gigante y las lunas; rastrear la firma IR de la *Petrel* | Observado vs. inferido; la elipse que se achica |
| 6. Investigar | Salto corto al gigante, inserción en órbita de trabajo, IR durante el eclipse, ocultación espectral, cruce del toro | Formular y descartar hipótesis |
| 7. Complicación | El toro de polvo daña un radiador (según la órbita elegida): menos rechazo térmico, `v_ef` limitada | Diagnóstico y decisión: reparar, enfriar en sombra o volver despacio |
| 8. Regresar | Volver al nivel de Umbral, saltar, acoplar con asistente de aproximación, entregar | Que pudiste llegar porque entendiste |

**Rescate (opcional, recomendado):** encontrar la *Petrel* por su RTG todavía tibio, encontrarse en órbita y capturarla con el dron para recuperar tres años de datos que explican por qué calló: el mismo toro de polvo.

**Fracasos recuperables:** abortar el tránsito, volver con datos parciales, abandonar una sonda, o volver por debajo del nivel de la estación y pedir remolque (el pedido viaja a velocidad luz; el remolque llega en horas; el informe lo registra).

### 9.1 Lo que el recorrido completo enseñó (validado jugando)

* Después del salto corto, la nave cae hacia Cierzo: hay ~1,5 días antes de cruzar el límite de marea (≈ 960 000 km). Quien se queda investigando queda atrapado: no puede saltar y va camino a impactar. Salir cuesta ≈ 2,3 km/s de los ≈ 4,2 disponibles. Es la complicación natural de la misión, derivada de una decisión del jugador.
* Como el pliegue conserva nivel y velocidad relativa, quien regresa desde lo hondo del pozo de Cierzo llega a casa "más abajo y más rápido" que la estación: no puede acoplarse por sus medios y debe pedir remolque. Volver limpio exige saltar desde donde uno se mueve lento y a la altura de la partida (p. ej., cerca del apoastro de la órbita alrededor de Cierzo).
* **El regreso limpio son dos saltos.** A 3,2 ly la dispersión de salida (`k·D` ≈ ±600 000 km) supera la esfera de influencia de Ceniza (≈ 380 000 km): ningún salto largo cae con seguridad dentro de ella, y fuera de ella la referencia es la estrella, así que la nave aparece casi quieta respecto de HR 7703 mientras Ceniza pasa a 28 km/s. Las propias reglas dan la salida: un salto corto (600 000 km → dispersión de metros) hacia la esfera de Ceniza conserva la velocidad respecto de la referencia (R5), y la nave llega casi quieta respecto de Ceniza (~20 m/s). Luego, encuentro de dos encendidos con Umbral (≈ 0,9 km/s, ≈ 7 t LH₂, ~4 días), dos o tres correcciones cortas hasta ~3 km y aproximación con RCS (≈ 150–220 kg de hidracina). Verificado de punta a punta en `tests/return.test.ts` y en un recorrido scriptado.
* **El nivel de casa respira.** Ceniza tiene e ≈ 0,02: el potencial de la estrella en su vecindad cambia ≈ 0,15 MJ/kg por día. La ventana de salida dentro de su esfera abarca ≈ ±2 MJ/kg según el acimut (hacia la estrella los pozos se suman; del lado opuesto se restan), así que un viaje de días sigue teniendo salida, pero de otro lado del planeta.
* **Precisión que exige el regreso.** Φ ≈ −8·10⁸ J/kg y el pozo de Ceniza en la ventana vale ~10⁵ J/kg: el GM del sistema propio debe conocerse a ~10⁻⁴ o mejor. Umbral lo conoce a 2·10⁻⁷ (décadas de telemetría); con el ±0,3 % inicial del prototipo, todo salto de regreso caía a 500 000 km.
* Recorrido de referencia verificado: desacople (12 min), escape de marea (≈ 33 h con τ_max = 10⁻¹⁰; ≈ 13 h con el valor actual), tránsito de 3,22 ly (≈ 3 d), medición de la masa real de GJ 784 (−9 %), salto corto a 1,5 M km de Cierzo, radiociencia (Cierzo 0,340 M♃), órbita de Ámbar (a = 239 982 km, e = 0,0115 ± 0,0018 vs. 240 000 km / 0,0115 reales), eclipse, serie térmica, sonda en la pluma: H1 y H2 descartadas, H3 y H4 fuertemente apoyadas.

---

## 10. Arquitectura

```
src/
  core/       vectores, cuaterniones, unidades, RNG determinista
  physics/    Kepler, gravedad/potencial/marea, integradores, cuerpo rígido
  universe/   VERDAD: catálogo, astrofísica estelar, generador, escenario, efemérides
  ship/       VERDAD de la nave: propulsión, RCS, energía, térmico, soporte vital, averías, pliegue
  sensors/    VERDAD → MEDICIÓN (tiempo de luz, ruido, integración)
  nav/        MODELO: base de conocimiento (EKF), predictor, maniobras, planificador de pliegue
  science/    hipótesis y evidencia
  sim/        bucle maestro, aceleración temporal, eventos, guardado
  mission/    guion de la expedición
  economy/    contratos, libro contable, precios, costos y mejoras (lee la simulación; ver §14)
  render/     Three.js: la ventana (lo que la luz muestra) y la cabina 3D (cockpit/: modelo, instrumentos, cabeza, HUD)
  ui/         consolas de la cabina y sus paneles (sólo leen MODELO y telemetría)
  audio/      sonido sintetizado y sonificaciones
```

**Regla de separación.** `ui/` y `nav/` nunca importan `universe/` para leer estado verdadero. La ventana (`render/`) muestra lo que la luz física permite ver (magnitud aparente y tamaño angular desde la verdad, con posición retardada): es el ojo del piloto, no información privilegiada; las etiquetas y marcadores salen sólo del modelo.

**Coordenadas.** Galácticas en años luz (float64) para estrellas; por sistema, metros con origen en la estrella y ejes alineados con los galácticos (= orientación MT). El render es relativo a la cámara (se resta en float64 antes de pasar a float32) y comprime distancias lejanas conservando el tamaño angular.

**Tiempo.** Segundos MT desde la época de la campaña (float64). Aceleración hasta ×100 000 con sub-pasos; la simulación corta el paso en los eventos detectados por la nave. Topes:
* ×10 para pilotar a mano con el RCS, para el acople (traslación automática o a menos de 2 km del puerto del objetivo) y mientras se forma el campo de pliegue, salvo en sus últimos 15 s, que van a ×1 para que el plegado del espacio se vea en tiempo real (la aceleración que había vuelve sola al entrar en tránsito);
* ×1000 para el viaje normal: encendidos del motor principal (subpasos de hasta 1 s; el corte sigue exacto porque el acelerador se dosifica por el Δv que falta), a menos de 2000 km de una superficie y a menos de 50 km de la estación objetivo;
* sin tope en el crucero lejos de todo.

## 11. Verificación

| Tema | Test |
|---|---|
| Conservación y deriva | Energía y momento angular en 100 órbitas (DOPRI5) |
| Maniobras | Hohmann numérico vs. analítico; encuentro |
| Propulsante | Δv integrado vs. Tsiolkovsky |
| Térmico | Equilibrio radiativo analítico; eclipse |
| Instrumentos | Tiempo de luz; σ ∝ 1/√t |
| Pliegue | Invariante ε; ciclos sin ganancia; deriva isopotencial → masa; colapso por marea; primer cruce isopotencial sobre el rayo |
| Regreso | Salto corto a la esfera de Ceniza con v_rel < 100 m/s (R5); Lambert vs. propagación; aproximación desde 3 km hasta el acople |
| Aceleración temporal | Mismo resultado a ×1 y ×1000 en crucero; corte en eventos |
| Guardado | Guardar → cargar → avanzar = avanzar sin guardar |
| Economía (`economy.test.ts`) | Saldo = Σ asientos; un cobro pendiente se acredita una vez (también tras saltos de años); hitos sin doble pago al guardar y cargar; transmisión con demora d/c y su factor; compras por kg transferido; factura del remolque; tablón determinista y sin masa ni corredor para estrellas múltiples; contratos de masa que piden el radio medido con la cámara; regalías programadas una sola vez; migración de partidas v 2; mejoras que rehacen SHIP; calibración |
| Atajos de rendimiento (`perfEquivalence.test.ts`) | Estados de los cuerpos pedidos de a uno idénticos al cálculo completo (también los de Lagrange y en el orden de siempre); `predictRV` igual a `predict` en todas las pistas; la rotación perifocal cacheada sigue a los elementos si cambian |
| Estaciones de servicio (`serviceStations.test.ts`) | Una por planeta y luna principal (salvo la Luna, Fobos y Deimos); órbitas sobre la alta atmósfera y dentro de 0,45 radios de Hill; ficha en `STATIONS` y pistas en el modelo, también al cargar partidas viejas; acople, cuenta de puerto y LH₂ a su precio, sin tablón; el piloto IA acopla a 400 km de Marte y a 20 km de Mimas (guiado en el marco rotante del puerto) |

### 10.1 La cabina

La presentación se organiza alrededor de una cabina tridimensional (`render/cockpit/`), montada en la nave con origen en los ojos del piloto y en el mismo marco que ella (x adelante, y izquierda, z arriba, metros).

* **Geometría procedural:** (la Golondrina) parabrisas panorámico con secciones superiores y laterales; estructura de miembros continuos barridos a lo largo de trayectorias con radios de acuerdo (sección trapezoidal biselada que se afina con la altura), nodos fundidos donde se encuentran tres miembros y cartelas de borde curvo con remaches agrupados; visera antirreflejo, consola frontal envolvente, pedestal, consolas laterales inclinadas, apoyabrazos, asiento, mamparo con escotilla, conductos y rejillas. La consola ocupa ≈ el cuarto inferior de la imagen con la mirada neutra (−8°); el centro del parabrisas queda libre.
* **Cabina propia de la Albatros** (`albatrosCanopy.ts`, `albatrosShell.ts`): la cabina se arma para la nave elegida (`buildCockpit(nave)`; la escena la cambia junto con el modelo exterior y guarda las ya armadas). Pantallas, paneles táctiles, pulsadores protegidos, mandos de empuje y rotación, consolas HTML y asiento son los mismos y están en el mismo lugar en las dos naves; cambia la arquitectura:
  * **Bóveda en arco:** una sola superficie de secciones superelípticas (|y/Y|ⁿ + |(z − z0)/H|ⁿ = 1) sobre el ecuador a 40 cm bajo los ojos. Detrás del arco del techo la sección es constante (n = 4: paredes casi rectas donde van los instrumentos de respaldo); hacia la proa se cierra con perfiles redondeados y n → 2,2, cada vez más esférica. Por debajo del ecuador, paredes a plomo que siguen la planta.
  * **Parabrisas panorámico:** todo lo que queda dentro de una elipse angular vista desde los ojos (acimut ±46°, elevación −10° ± 37°). El arco sube a 27° sobre la mirada neutra y baja a los costados hasta perderse en la visera: el centro queda libre. Ventanas laterales entre el arco del techo, el umbral y el riel; techo vidriado partido por el nervio central. Vidrios, capas de polvo, escarcha y manchas siguen la curva (grilla de la superficie; el escalón del borde, ≈ 2 cm, queda bajo los marcos). Un solo espejo del tablero, en la cuerda baja del parabrisas: los laterales curvos no tienen un plano que valga, y es un espejo menos por cuadro.
  * **Marcos que acompañan la bóveda:** arco del parabrisas (14 → 10 cm, con las luces ámbar de posición y las tapas de servicio), arco del techo, rieles, umbrales y nervio, con nodos fundidos en los encuentros. Pintura grafito más oscura que la de la Golondrina.
  * **Tablero envolvente:** la visera es una medialuna que llega al vidrio curvo; el labio es recto sobre las pantallas y en las alas se curva hacia atrás (radio 45 cm) y sube 7 cm, abrazando las consolas laterales. Bajo el labio de cada ala, una banda inclinada hacia el piloto con dos filas de teclas retroiluminadas en ámbar (se encienden con la aviónica). Los anunciadores nacen de la visera sobre un zócalo, sin soportes ni cables a la vista, y la pantalla táctica lleva un marco octogonal.
  * **Lo que se adapta:** el parasol cuelga del ápice del arco (62 cm de ancho, más vertical: la bóveda se angosta arriba), la luz de lectura va bajo el nervio, los asideros suben a la pared trasera y la luz que entra por el parabrisas toma su eje del arco.
* **Acabado de la estructura** (`materials.ts`, `structure.ts`): pintura en polvo satinada, pareja y limpia, con piel de naranja, moteado fino del pigmento y rugosidad uniforme. El desgaste de aristas y la oclusión junto a sellos y nodos van en colores por vértice. Las juntas entre tramos son surcos nítidos de ≈ 2 mm con tornillería a cada lado. Antes, los velos de grasa, las bandas de lote y las juntas oscurecidas ~2 cm hacían que los marcos se vieran sucios y acolchados.
* **Dos pasadas de render:** el exterior (capa 0) y la cabina con la simbología (capa 1) sobre un búfer de profundidad limpio. Así los marcos ocultan los símbolos del HUD y la precisión de profundidad sirve tanto a 30 cm como a 10⁹ m. El sol proyecta sombras de los marcos sobre la cabina (mapa de sombras de ±1,6 m que sigue a la cabina); los planetas cercanos aportan luz reflejada (albedo × ángulo sólido × fase).
* **Instrumentos:** texturas dinámicas emisivas, sin mapeo tonal, legibles frente a una estrella o en la oscuridad. Leen sólo el modelo y la telemetría propia. Ámbar es el color principal, blanco lo esencial, cian la navegación, rojo las emergencias y violeta el pliegue (ficción).
* **Consolas HTML en 3D:** las antiguas pestañas se proyectan sobre los marcos de las consolas con una homografía de sus cuatro esquinas (`matrix3d` sobre un elemento plano). Se ven con perspectiva y paralaje, y el navegador detecta los clics, cosa que no ocurre dentro de un contexto CSS 3D anidado. En reposo están atenuadas y un clic sólo las abre: no hay operaciones accidentales. Los ajustes del juego se abren con un pulsador ⚙ AJUSTES iluminado al extremo derecho de la fascia, junto a la alarma maestra (o con O). Su leyenda tiene una retroiluminación tenue siempre visible, y se enciende del todo con el panel abierto, porque es un control del juego y no depende del bus de la nave. El panel es una capa 2D, no diegética, para que siempre se lea bien, y pausa la simulación mientras está abierto. Los gráficos se ajustan en caliente: escala de resolución sobre la densidad de píxeles (por encima de 100 % sobremuestrea), tamaño del mapa de sombras o sombras apagadas, densidad de partículas del RCS y del túnel de pliegue, efectos del cristal, halo solar, exposición del mapeo tonal, factor del campo visual y límite de cuadros. Los niveles de calidad fijan resolución, sombras, partículas y efectos, y tocar uno a mano pasa a «personalizada». Sólo el suavizado MSAA exige recargar, porque se fija al crear el contexto WebGL.
* **Teclas táctiles que enseñan:** cada pulsación (o su atajo de teclado) destella en la tecla correspondiente, y las teclas con atajo muestran un chip discreto con la tecla (T, R, B, G; «,» «/» «.»).
* **Iluminación de cabina:** panel táctil ILUMINACIÓN en el escritorio izquierdo. DÍA/NOCHE cambia a luces rojas y tenues (también la luz ambiente interior), y el brillo de pantallas tiene 5 niveles en barra segmentada. El brillo atenúa todas las pantallas, sus luces sobre la consola y su reflejo en el parabrisas. Se guarda entre sesiones.
* **Adaptación ocular:** se estima la luz que entra al ojo (sol cerca de la línea de vista, cabina iluminada por el sol, luces y brillo de pantallas, planeta iluminado) con respuesta rápida al encandilarse (≈ 0,4 s) y lenta en la oscuridad (≈ 5 s). Atenúa las estrellas tenues y la Vía Láctea, y modula la exposición: con el sol delante las estrellas bajan a ×0,1, y en modo nocturno con pantallas tenues suben a ×1,1.
* **Sol sobre las pantallas:** una película mate sobre cada pantalla y panel táctil se ilumina según la incidencia del sol y la fracción de la pantalla que alcanza (3 rayos contra la estructura, ~4 Hz). Lava la imagen sólo cuando el sol llega de verdad, por el techo vidriado o los laterales, y la visera las protege del sol de frente. Se calcula en la CPU porque un material iluminado recibía también las luces de las propias pantallas y las agrisaba siempre.
* **Parasol enrollable:** casete en el arco superior y lámina ahumada (filtra ≈ 85 %) que baja a lo largo del parabrisas. Se arrastra de su barra con agarre, un clic la sube o la baja del todo, y P la alterna. Si la línea ojo → sol la atraviesa, se reducen el encandilamiento, la adaptación ocular y el brillo del polvo, y además da sombra en la cabina.
* **Cristal y aire de la cabina** (`glass.ts`):
  * **Manchas:** cada vidrio usa otra zona de una textura procedural a escala real (1 px ≈ 1,5 mm en el parabrisas): huellas de unos 2 cm en grupos donde se apoyaría la mano, roces de palma, restos de gotas secas abajo, vetas curvas de limpieza con estrías del paño y velo de grasa junto a los sellos. Apenas se ven con la luz de la cabina y se marcan a contraluz.
  * **Polvo en suspensión:** 160 motas en microgravedad. Las arrastra la circulación de ventilación más remolinos lentos que cambian con el tiempo, se rezagan con la aceleración propia (con el motor a 0,83 m/s² fluyen hacia atrás a ≈ 0,5 m/s y se calman al cortar) y nunca entran en la cabeza del piloto. Brillan por dispersión hacia adelante (Henyey-Greenstein, g = 0,6), destellan al girar, se ven fuera de foco (bokeh) cuando están muy cerca y reciben la luz tenue de las pantallas. La cantidad visible varía lentamente y escala con el ajuste de partículas.
  * **Reflejo del tablero:** las pantallas miran al piloto y el parabrisas se inclina hacia atrás, así que un espejo con el plano real del vidrio las vería de canto, como una línea (la visera, además, las tapa). Por eso cada pantalla tiene una imagen virtual detrás del vidrio, al recorrido óptico (≈ 1,5 m), del mismo tamaño e invertida, que asoma sobre la visera como el reflejo del tablero de un auto. Usa la textura viva de la pantalla y sigue su encendido, con la reflectancia de Fresnel del vidrio algo realzada.
  * **Espejos de la cabina:** con «Completos», espejos planares (Reflector de three.js, sólo la capa de la cabina) en el parabrisas y los vidrios laterales delanteros, con su plano real. Reflejan marcos, lámparas y la cabina iluminada por el sol, con Fresnel, doble superficie desenfocada, bordes fundidos y atenuación por las manchas. Un espejo no se ve dentro de otro, y los laterales se renuevan cuadro por medio (≈ 2,1× las llamadas de dibujo del modo sin espejos). La de ciencia es una pantalla desplegable: guardada en el pedestal, al abrirla sube sobre un brazo articulado hasta quedar frente al pecho del piloto (36 × 26 cm, de cara a los ojos) y vuelve a su lugar al cerrarla.
* **Cabeza separada de la nave:** se mira arrastrando con el ratón (un clic sin arrastre opera el control de abajo; también botón derecho o vista libre con bloqueo del puntero). La cabeza gira sobre un pivote de cuello, con los ojos 9 cm adelante y 6 cm arriba, lo que da paralaje real entre marcos, consolas y exterior. La rueda inclina el torso hacia donde se mira (≤ 32 cm). La consola mirada se ilumina para leerla desde el asiento; se consulta una consola inclinándose hacia ella (≤ 45 cm) y se vuelve al frente con Esc. Los efectos (hundirse en el asiento con el empuje, vibración del motor, el RCS, la formación del campo y los anclajes) son moderados y configurables; en vuelo inercial la cámara queda quieta.
* **Controles de nave moderna:** las funciones frecuentes (asistentes de actitud y traslación, tiempo, radiadores, lidar, radar, fijación) están en paneles táctiles de vidrio a ras de la consola, con teclas virtuales nítidas. Una tecla inactiva tiene contorno fino y texto gris; una activa, relleno del color de estado y barra inferior. La pulsación se resuelve por la coordenada de textura del rayo. Los anunciadores son celdas en paneles de vidrio, al estilo de un sistema de alertas de tripulación. Sólo son físicas las operaciones críticas (pulsadores protegidos de desacople, formación y aborto), la alarma maestra y los mandos de mano: el de empuje en el apoyabrazos izquierdo (puño ergonómico oval con apoyo del índice, hat y botón luminoso del pulgar, fuelle, pivote interno y escala de segmentos) y el controlador de rotación en el derecho, con el mismo puño reflejado; las consolas laterales quedan junto a la cadera para no taparlos, con la leyenda retroiluminada sólo en la cara frontal. La luz interior es neutra y fría.
* **Respuesta a los sistemas:** las pantallas arrancan con autoprueba y se apagan sin aviónica, y la consola de ciencia se apaga si se desconecta el laboratorio. Los botones se iluminan según el estado real y las tapas protegidas se abren cuando la operación está disponible. Las lámparas (ACOPLADA, LIBRE, MAREA, TÉRMICO, ENERGÍA, FUGA, AVERÍA…) identifican el sistema afectado. La palanca y el controlador siguen los mandos, y la formación del campo tiene luz, sonido y vibración propios.
* **Cielo:** la Vía Láctea es una bóveda procedural orientada al plano galáctico real del catálogo, con núcleo hacia el centro galáctico, franjas de polvo y estrellas no resueltas. Las estrellas del catálogo tienen tamaño y brillo según su magnitud, con núcleo y halo. El sol tiene un halo amplio. La bóveda se dibuja en la pasada opaca, antes que todo, para no tapar el sol ni los planetas.
* **Cristal:** polvo y marcas finas que sólo se ven a contraluz (su opacidad sigue al ángulo con el sol), bordes oscurecidos junto a los sellos, reflejo tenue de las pantallas en el vidrio bajo y un vidrio frontal en cada pantalla que capta reflejos especulares.
* **Orientación en el HUD:** horizonte local de la referencia (plano perpendicular a la vertical del cuerpo), discontinuo y ocluido por los marcos, con marcas de rumbo medidas desde el prógrado horizontal (PRO, NOR, RET, A-NOR) y una lectura de cabeceo y rumbo bajo la retícula. Los rótulos del HUD usan desplazamientos angulares fijos.
* **Cabina guiada (modo Asistido):** el control que pide el paso actual de la misión pulsa en cian: la tecla táctil, un anillo alrededor del pulsador físico o el borde de la consola. Dentro de la consola abierta se resalta el elemento exacto (por ejemplo, el deslizador del reactor), y la pantalla de misión dice qué hacer y dónde.
* **Ayudas al pasar el cursor:** cada tecla, pulsador, mando, pantalla y consola muestra nombre, efecto, atajo y estado. Dentro de una consola abierta y en Ajustes, la ayuda es de cada opción: botones, selectores, deslizadores, casillas, pestañas, mapas y datos de lectura. Pasar el cursor por la etiqueta de una fila explica su control, y un control deshabilitado dice por qué no está disponible.
* **Exterior vivo:** bocanadas del RCS en toberas de la nariz visibles por el parabrisas, según la fuerza y el par reales de los propulsores.
* **Plegado del espacio** (`warpFold.ts` y `foldSpace.ts`, ficción del motor como el motor mismo). En los últimos `FOLD_VISUAL_S` = 15 s de la formación del campo la simulación va a ×1 y desde la cabina se ve cómo se pliega el espacio alrededor de la nave. Sigue la energía de formación (el avance real del campo), no un reloj aparte:
  * **Anticipo** (antes de esos 15 s): las estrellas apenas se corren hacia la proa y tiemblan.
  * **Plegado:** el cielo entero se deforma con la geometría de la aberración relativista a lo largo de la proa: una dirección a θ del eje se ve a θ' con cos θ' = (cos θ + β)/(1 + β cos θ), con rapidez η = atanh β que sube hasta 2, y el brillo sigue el factor Doppler D = 1/(γ(1 − β cos θ')). Las estrellas se corren en el sombreador de vértices; el cielo de fondo usa la inversa (de la dirección que se ve a la del cubo), y los planetas, el sol y las estaciones se corren y se achican (1/D) en la CPU con la misma cuenta. Encima, un giro alrededor del eje, máximo en el borde de la esfera, y ondas que corren hacia ella. Con η = 2, todo lo que está a menos de 124° de la proa queda dentro de una **esfera de ≈ 28° de radio adelante**.
  * **La esfera formada:** transparente, con las estrellas nítidas apiñadas hacia el centro, un limbo fino y la luz estirada en arcos concéntricos que giran junto al borde. Afuera el espacio queda negro y la Vía Láctea se apaga, igual que las estrellas débiles, para que el campo comprimido no sea una nube de granos. El sol se apaga para no encandilar.
  * **Entrada al tránsito: la esfera envuelve la nave.** En ≈ 5 s, sin destello ni túnel, el borde de la esfera se abre, pasa por los costados y se cierra detrás de la popa, mientras η baja de 2 a 0,45 y el cielo vuelve a repartirse en todas las direcciones.
  * **Tránsito: la nave atraviesa el espacio comprimido** (`foldSky.ts`). Nada de lo que se ve está dibujado encima: el cielo del sistema de partida, con sus estrellas, se hornea en un cubo (una cara por cuadro) y cada píxel lo mira a través de una sucesión de lentes gravitatorias. Las estrellas se estiran en arcos, se repiten, se dan vuelta y forman anillos de Einstein sólo por la geometría:
    * **Pliegues:** cada uno es una garganta, un anillo de espacio comprimido. Con w = tan(θ/2)·(cos φ, sin φ), θ desde la proa, la deflexión es w → w − A·w·sech(p·ln|w/T|). Con A > 1 el rayo cruza el eje, y entre los dos anillos críticos el cielo se ve dado vuelta. Hay siete a la vez, cada uno visto a través de los de afuera; son ovalados, descentrados y torcidos, y laten despacio, así los anillos se rompen en arcos.
    * **Atravesarlos:** T crece de la proa a la popa a ritmo parejo en ln T. Cada garganta nace como un punto adelante, se abre, pasa por los costados y se cierra atrás. El avance no es uniforme: la nave se demora ante cada una y la cruza de golpe.
    * **Horizonte de popa:** un disco negro de ≈ 30° de radio, de donde no llega luz. Los rayos que lo rozan se desvían con el logaritmo de la distancia, como en la esfera de fotones de un agujero negro, y apilan el cielo en anillos finos.
    * **Color:** la luz va al azul hacia la proa y al rojo hacia la popa y del otro lado de cada garganta. El velo parejo que deja el cielo muy comprimido se hunde, para que los arcos queden sobre negro.
    * Se acelera a mitad del viaje y se agita en las tormentas.
  * **Adelanto hasta la salida:** durante el tránsito, el botón *Adelantar* de la pestaña PLIEGUE (o Mayús + .) lleva hasta `EXIT_VISUAL_S` = 15 s antes de salir (`Simulation.timeSkip` → `skipTransit`). El viaje se simula entero, con pasos de hasta 300 s (≈ 0,1 s de cálculo para tres días): energía, calor, suministros y dosis son los de siempre. Lo detiene una alarma, una vez cada una; la lectura del sensor de tensión no, si la salida está dentro de tolerancia.
  * **Los últimos 15 s, siempre a ×1**, se adelante o se acelere: un cuadro muy acelerado frena justo ahí. El campo afloja: el avance baja a un cuarto, los pliegues se calman y el horizonte de popa se achica.
  * **Llegada:** un destello breve hacia la proa, y los pliegues y las lentes se alisan sobre el cielo del destino en 6,5 s. Si la formación se aborta, el espacio vuelve en ≈ 2 s.
  * **Llegada sin tirones** (`prepareArrival` en `render/scene.ts`). Los programas de los planetas del destino se compilaban en el primer cuadro y trababan el juego ≈ 4,5 s. Desde que empieza la formación se arman los astros del destino, de a uno y empezando por los que más grandes se van a ver desde la salida, y se piden sus programas en paralelo, con el del horneado del cielo (que sin caché tarda ≈ 26 s y también se compilaba al llegar). Lo que no llegó a tiempo aparece mientras el espacio se despliega. Además:
    * los reflejos del casco ya no dibujan los planetas de menos de medio píxel del cubo: subían de golpe los mapas del sistema entero (≈ 4 s, desde afuera);
    * la cabina vista por los vidrios se precalienta también con la alarma encendida (el sensor de tensión la enciende en cada salto);
    * los mapas de pendientes de la Luna y Marte se calculan de a tramos;
    * el pronóstico de trayectoria del panel NAV ya no calcula covarianzas que no usa: en el Sistema Solar trababa 0,3–1 s cada 1,5 s, también fuera de los saltos.
    * Medido en la Iris Xe con `dev/shots/salto-vivo.js` (cuadro más largo de la llegada): GJ 784 desde la cabina, 4550 → 365 ms; Sistema Solar, 2768 → 269 ms desde la cabina y 4618 → 128 ms desde afuera. `dev/shots/tiron-llegada.js` dice qué llamada traba cada cuadro.
  * **Desde afuera** (vista externa): la lente está centrada en la burbuja (20,5 m de radio en la Golondrina, con la raíz cúbica del volumen en las demás), y su contorno es el radio de Einstein. El fondo se curva alrededor de toda la nave y adentro del contorno se ve la imagen secundaria, dada vuelta, como a través de una esfera de vidrio (las estrellas la dibujan con una segunda pasada, sólo en esta vista). Con la cámara dentro de la burbuja se ve la deformación de adentro.
  * **Movimiento reducido** (Ajustes → Vista y mando → *Plegado del espacio: Suave*): menos aberración (η = 1,4), sin giro, ondas ni destellos; en el tránsito, pliegues de la mitad de la amplitud y un avance lento.
  * **Costo:** con la esfera formada, ≈ 2 ms más de GPU por cuadro en la Iris Xe a calidad media (27 contra 25 ms, `dev/shots/medir-plegado.js`), sólo durante esos segundos. Las capturas de cada etapa salen de `dev/shots/pliegue-plegado.js` (`?f=0.9`, `?fase=transit&s=8`, `?fase=exit&s=1.5` con `--frames 1`, `&ext=1`). En `medir-plegado.js` el tránsito no costó más que el cielo normal (45 contra 43 ms y 23 contra 48 ms en dos vueltas cortas, con mucho ruido). Para iterar la óptica sin cargar el juego: `dev/transito.html`, con las hojas `transito-hoja.js` y `transito-sec.js` (≈ 15 s cada una); `transito-juego.js` saca las seis etapas en el juego real. `dev/shots/salto-vivo.js` hace un salto real de punta a punta y anota la fase y el cuadro más largo de cada segundo.
* **Túnel de pliegue** (`warpTunnel.ts`): **reemplazado por la lente del plegado** (`lensMode`, encendido). Sigue calculando el clima del pliegue (calmas, tormentas con ráfagas y sacudones de la nave y la cámara) y la envolvente del tramo, que ahora animan la lente; deja de dibujarse, ya no esconde lo que está afuera de la burbuja (se ve, deformado por la lente) y de su luz queda sólo un relleno tenue y frío, el del anillo. Lo que sigue describe el túnel tal como era, por si se vuelve a encender. Durante el tránsito, alrededor de la nave (también en la vista externa):
  * **Paredes de gas incandescente:** la turbulencia se deforma dos veces, en rizos que se enroscan como en una llama o una protuberancia solar, y corre hacia la nave. La temperatura sigue a la densidad y es mayor en las láminas de corriente. El color sale de una escala de cuerpo negro: rojo oscuro, naranja, amarillo y blanco en los núcleos más calientes. El brillo crece con la densidad, como la emisión de un gas real, con láminas anchas y suaves (sin crestas nítidas, que parecían tubos de neón) y un resplandor de luz dispersada en el volumen. El gas más frío absorbe y deja bandas de humo, y el gas tenue de los bordes emite en líneas, con un velo rosado como el H-α. Las paredes no forman un tubo: su radio se deforma con ruido que cambia con el tiempo, el eje serpentea lejos de la nave y los dos extremos se deshacen. Vistas desde afuera, el gas de canto se vuelve transparente y las zonas tenues se abren en jirones, sin silueta. El destello de las descargas ilumina sólo donde hay gas (antes teñía el extremo vacío y dibujaba un disco). Una segunda capa interior, más simple y deformada distinto, da profundidad, y una luz cálida amplia llena el punto de fuga (sin ella, el extremo del cilindro se veía como un hueco negro). Las chispas y la luz de la cabina son cálidas; los rayos la vuelven azulada un instante. Ya no hay estelas de líneas rectas: parecían luces de neón.
  * **Apertura:** el túnel se abre en ≈ 1,4 s con un destello y acelera.
  * **Clima del túnel:** períodos al azar de calma (el plasma se vuelve tenue, más lento, casi sin descargas) y de tormenta (5 a 13 s). En una tormenta, que crece en un segundo y amaina despacio, con ráfagas:
    * el gas se retuerce mucho más, se calienta y corre casi el doble de rápido, y las paredes se agitan;
    * las descargas se multiplican;
    * la nave se sacude: vibración fina, un bamboleo grave de la estructura (2–6 Hz) y sacudones al azar, también en la vista externa;
    * se oye la estructura absorbiendo la vibración: un retumbo muy grave con la resonancia del casco, que respira con las ráfagas, y los sonidos de la estructura (`audio/metal.ts`), por síntesis modal. Una estructura grande (vigas, mamparos, paneles remachados, juntas) tiene muchísimos modos de vibración, densos y muy amortiguados por las uniones: cada golpecito se apaga en milésimas de segundo, así que cruje y no suena como una campana (que son pocos modos aislados que quedan sonando). Lo que cambia es cómo se excitan:
      * **torsión:** piezas grandes que se tuercen con fricción a tirones (*stick-slip*) de 8 a 30 Hz más el roce continuo, mientras su tensión cambia y los modos se corren; grave, áspero y largo;
      * **crujidos:** el mismo mecanismo, más rápido, en piezas medianas;
      * **expansión y contracción:** el «tac» seco y corto (≈ 25 ms) de un panel que salta, y a veces el golpe sordo de una pieza grande que se acomoda, con un roce breve;
      * **golpes:** en cada sacudón, un golpe grave y sordo, piezas sueltas que traquetean y, si es fuerte, una pieza que se acomoda.

      Suenan en distintos puntos de la cabina y apagados por un filtro, como se oyen a través de la estructura. Cada tipo se sintetiza unas pocas veces y después se reutiliza a otra velocidad de reproducción, que corre todos sus modos de tono. En un tránsito sin tormenta queda algún tic suelto, y después de apagar el motor la tobera que se enfría da tics de contracción que se van espaciando.

    Cuando la vibración es muy intensa (tormenta por encima del 72 % o un sacudón fuerte), suena la alarma: aviso maestro, tono y el mensaje con la aceleración de pico estimada del bamboleo (≈ 2,8 g con la tormenta al máximo). Hay a lo sumo una cada 25 s, y un aviso cuando la vibración remite. No corta la aceleración temporal, a diferencia de las demás alarmas, porque no pide una acción inmediata.

    Es parte de la ficción del túnel: no cambia la física del tránsito.
  * **A lo largo del tramo:** según la fracción recorrida, el túnel es tenue al salir (20 %), se intensifica hasta la mitad del viaje y se atenúa hacia el final. Lo siguen el plasma, las partículas, las nebulosas y la luz de la cabina. También la frecuencia de descargas (casi ninguna en los extremos) y la de agujeros negros, que son raros: el primero tarda entre 18 y 45 s y después aparece uno cada 35 a 90 s a mitad del viaje (menos en los extremos).
  * **Partículas:** chispas que pasan junto a la cabina.
  * **Nebulosas de colores:** rosa, anaranjado, turquesa. Aparecen al fondo, crecen al acercarse y se disuelven en jirones antes de alcanzar la nave; tapan en parte las paredes en lugar de sumarse, lo que da profundidad.
  * **Descargas eléctricas:** rayos fractales por desplazamiento del punto medio, con ramas y sub-ramas que se afinan y se apagan hacia la punta. Van de pared a pared (curvados lejos del eje) o corren sobre la pared. Cada uno da dos o tres golpes de retorno en ≈ 0,2 s y el canal ionizado queda brillando tenue hasta apagarse. Iluminan las paredes cercanas y hacen saltar la luz violeta de la cabina.
  * **Agujeros negros:** vistos de frente, pasan por el costado del túnel, nunca por el eje.
    * **Lente gravitatoria real** sobre el plasma de atrás: el rayo de cada píxel se desvía hacia el agujero (α = θ_E²/β) y se evalúa la pared del túnel donde cae, lo que da el anillo de Einstein y las imágenes secundarias.
    * **Sombra de Kerr:** por el giro tiene forma de D, corrida y aplanada del lado que se acerca. El espacio arrastra la luz que pasa cerca, que gira alrededor del eje.
    * **Disco algo inclinado (12–30°)** con rotación kepleriana y vetas espirales. El brillo Doppler hace el lado que se acerca más claro y azulado, y el que se aleja más rojo. Su imagen secundaria se curva sobre la sombra, y el anillo de fotones es más brillante del lado que se acerca.
    * **Estela de velocidad:** la imagen se estira hacia el punto de fuga según la velocidad angular aparente, más cuanto más cerca pasa.
    * **Sin burbuja:** la desviación se anula de a poco hacia el borde de su cuadro e incluye la capa interior del plasma, así que la imagen desviada empalma con la pared real. Antes se cortaba en seco y se veía una burbuja.
    * **Se disuelve en partículas al pasar:** cuando la nave lo alcanza, se deshace en granos redondos que, a su turno y empezando por los de afuera, se encogen hasta un punto y se apagan. Al mismo tiempo larga partículas incandescentes, del color de su disco y su anillo, que siguen su movimiento, se abren girando y se apagan en uno a tres segundos. La intensidad es propia de cada agujero y casi siempre baja: con poca, un desvanecimiento suave con un grano fino apenas visible y pocas chispas tenues; de vez en cuando, una ruptura en granos gruesos y una lluvia de partículas.

  Todo se anima en tiempo real, no en el de la simulación: el tránsito se ve igual a cualquier aceleración temporal. La densidad sigue al ajuste de partículas, y en 0 no hay descargas ni agujeros negros. Cuesta ≈ 0,2 ms por cuadro a 650 × 730 px sin agujeros negros cerca; uno grande en pantalla suma el costo de evaluar el plasma desviado en cada píxel de su cuadro.
* **Interior usado:** panel superior de disyuntores por sistema con leyendas retroiluminadas, asideros sobre los umbrales, rotulación de seguridad y esclusa con anillo de advertencia y panel de presión.
* **Cabina vivida** (`cockpit/details.ts`, diez olas):
  * **Superficies:** el compuesto y la tela tienen manchado de tono, y el negro mate, los biseles y el compuesto tienen huellas en la rugosidad. Las paredes traseras son paneles atornillados (2 × 3, con tapa de acceso y relieve).
  * **Luz rebotada:** el sol que entra por el vidrio rellena la cabina con su color, más fuerte cuanto más alto y adelante está.
  * **Equipo del piloto:** lista de chequeo «LISTA · ACOPLE» en un portapapeles con lapicera atada, difusores orientables de ventilación y arnés de cinco puntos con hebilla central y botón rojo de liberación.
  * **Piso y cableado:** almohadillas antideslizantes con presillas para los pies, haces de cables con precintos y abrazaderas, y franjas fotoluminiscentes verdes que se notan más a oscuras.
  * **Luminarias del techo:** dos difusores que siguen la luz de cabina; de noche, rojos y tenues.
  * **Emergencia:** máscara de O₂ con su manguera, linterna en sus clips, botiquín en el mamparo y el parche de la misión.
* **Usabilidad del puesto de mando (diez iteraciones):**
  * **F1** abre una hoja con todos los controles agrupados por categoría; Esc o un clic la cierran. El inicio lo anuncia.
  * **Tab / Mayús+Tab** recorren los objetivos hacia adelante y hacia atrás.
  * **X** (corte del empuje) e **Y** (piloto IA) funcionan también con una consola abierta: son los dos mandos que pueden hacer falta mientras se lee un panel.
  * Las demás teclas de vuelo siguen bloqueadas con una consola abierta, y eso se avisa una sola vez por consola, no en cada pulsación.
  * La lista de objetivos de NAV y el registro conservan el desplazamiento al refrescarse (cada 450 ms), y cuando el objetivo cambia la lista lo trae a la vista.
  * **Buscador en NAV** cuando hay más de 8 candidatos: ignora tildes y mayúsculas («encel» encuentra Encélado), Enter elige el primero y Esc lo borra.
  * Cada fila dice a quién pertenece el cuerpo («luna de Saturno», «· la Tierra»).
  * Si la aceleración temporal se limita, el mensaje da el motivo real: formación del campo, pilotaje manual, asistente RCS, aproximación al puerto, cercanía de una estación, distancia a la superficie, motor encendido o maniobra en menos de 2 min.
  * **Autoguardado** cada 2 min, salvo durante la formación del campo. La pantalla de inicio ofrece «Continuar la última expedición», con su antigüedad, y «Cargar la guardada a mano».
  * Al cerrar la pestaña con la partida empezada y sin guardar en los últimos 30 s, el navegador pide confirmación (no en desarrollo, para no molestar al recargar).
* **Audio espacial interior (HRTF):** reactor detrás, ventilación según la carga térmica de la cabina, motor, RCS, CMG bajo el piso, relés en la posición de cada control, anclajes en el puerto y alarmas en la lámpara maestra. El oyente sigue la cabeza. Las teclas táctiles suenan como un blip electrónico, distinto del relé de los pulsadores físicos. Hay un acorde al completar un paso de la misión, dos tonos de precaución para los avisos, ignición y corte del motor, y un aviso breve cuando la guía cambia de control.

### 10.2 La nave por fuera (vista V, `exterior.ts`)

El exterior de la *Golondrina* sigue la especificación de `config.ts` y coincide con el interior:

* **Arquitectura (proa → popa):**
  * Módulo de tripulación: casco "lofteado" que se afina hacia la proa. En la zona de la cabina las secciones son superelipses de techo plano, así que el casco llega justo debajo del borde de las ventanas, como una nariz de cabina real. La cabina usa las mismas esquinas de ventanas que la cabina interior. Por fuera, el revestimiento pasa 5 cm por encima del poliedro vidriado (desplazamiento de Minkowski: caras planas, montantes cilíndricos en las aristas y esferas en los vértices). En cada cara se abre la ventana con el ancho de los montantes interiores (≈ 12 cm entre vidrios, con el nervio central del techo), esquinas redondeadas, burlete oscuro y el vidrio hundido. De cerca, el interior de la cabina se ve a través de los vidrios: es la misma geometría que ve el piloto, dibujada con la profundidad del exterior y una máscara de esténcil limitada a los vidrios, para que ninguna pieza interior asome fuera del casco. Los vidrios marcan el esténcil sólo donde se ven (con la prueba de profundidad), ahí se borra la profundidad y el interior se dibuja sólo en lo marcado. Hubo un tiempo en que la máscara era sólo de profundidad (el plano lejano escrito en todo el vidrio): las paredes, el techo y el mamparo interiores, que en las esquinas superiores salen unos centímetros del carenado redondeado, asomaban como planos negros desde atrás y de costado. Un faldón con perfil de filete cóncavo une el borde inferior de las ventanas con el casco, y un carenado detrás del techo se afina y se redondea hasta fundirse con el lomo del módulo. Ninguna pieza montada flota: una pasada final busca la superficie real con un rayo y agrega placa, collar o pedestal (brazos del anillo, bloques RCS, instrumentos, asideros, mástiles).
  * Adaptador de acople en el punto lógico de la proa (x = L/2), con pétalos guía, blanco de acople, franjas y luces.
  * Módulo habitable con tela beta acolchada, rótulo «ECV-7 GOLONDRINA» con el emblema, escotilla de EVA y asideros. En los dos costados del módulo de tripulación va el parche de Argentina, junto a la bandera de la expedición.
  * Anillo de pliegue (toroide de 5,6 m con 24 bobinas y 6 brazos dobles).
  * Tanque de LH₂ (≈ 424 m³) con mantas MLI, flejes, costuras, bandeja de cables, líneas de alimentación y rótulo.
  * Escudo de sombra, celosía de grafito, reactor NTR con turbobombas y tobera de campana. Entre el escudo y el domo de popa del tanque hay una estructura de empuje: un cono con larguerillos y aros abulonados. Antes se tocaban sólo en el vértice y alrededor quedaba un hueco. Las cuatro esquinas de la celosía apoyan en herrajes sobre la cara trasera del escudo. Las líneas de alimentación y venteo corren sobre patas por encima de los flejes (antes iban medio enterradas en las mantas), siguen el domo y entran por pasamuros en el cono o en el tanque.
* **Materiales procedurales:** paneles del casco con juntas, tapas y remaches; MLI arrugada con baja metalicidad, porque una lámina arrugada dispersa el sol y un metal puro sin entorno se vería negro; tela beta; radiadores con tubos de calor; tobera con tubos de refrigeración regenerativa.
* **Partes vivas:**
  * **Radiadores:** 2 alas × 2 segmentos de 2,8 × 9,8 m (110 m²) que se despliegan en acordeón siguiendo el estado real.
  * **Anillo:** durante la formación y el tránsito lo envuelve un **halo de partículas** en la GPU, sin una malla con forma de tubo.
    * **Partículas:** son 7 000 cuadros instanciados, orientados en pantalla según su movimiento. Cada una es una estela corta, el desenfoque de un obturador de ≈ 1/20 s, con la energía repartida a lo largo. Las de menos de un píxel no se agrandan: conservan la energía bajando el brillo, porque si no titilan como purpurina.
    * La malla queda fuera de la fusión de geometría estática (`mergeStatic`), que le borraba los atributos por instancia.
    * **Chispas:** plasma atrapado por el campo junto a las bobinas, más denso junto a cada una. Giran en espiral alrededor del tubo a 3–12 m/s y derivan a lo largo del anillo. Sus tamaños siguen una ley de potencia: muchas diminutas, pocas grandes. Nacen calientes (blanco azulado) y se enfrían hacia el violeta en 1–3 s.
    * **Bruma de plasma:** más afuera, tenue y grande. Se expande y se disuelve en 3–7 s.
    * **Pulsos:** recorren el anillo, así el brillo nunca es parejo.
    * El cuerpo del anillo apenas se tiñe y la costura interior es una línea tenue. Antes, un toroide translúcido y el tinte violeta de todo el anillo se veían artificiales.
  * **Tobera:** se calienta en degradé, de la garganta a la salida, al rojo y naranja, y se enfría despacio después de apagar.
  * **Interior de la tobera:** mirando por la boca se ve lo que tendría un motor nuclear térmico.
    * **Pared de tubos:** 360 tubos de refrigeración regenerativa que corren a lo largo hasta la garganta, cada uno con su cresta y sus juntas de soldadura. Se ensanchan solos hacia la salida, como en las toberas reales, porque son siempre los mismos. Tienen revenido azul acero junto a la garganta y pajizo en el medio.
    * **Junta y extensión:** una brida abulonada separa los tubos de la extensión enfriada por radiación, de niobio oscuro con marcas del repulsado.
    * **Garganta y cámara:** la garganta es de aleación de cobre, y detrás está la cámara convergente.
    * **Cara del núcleo:** al fondo, la cara de salida del núcleo del reactor, con elementos combustibles hexagonales de grafito, sus canales de hidrógeno y el reflector alrededor.
    * **Calor:** con el motor encendido, los canales del núcleo brillan blanco amarillento (≈ 2700 K) y el interior y la garganta brillan más que la cara externa. Después de apagar, los canales y las paredes quedan rojos con el calor residual.
    * **Resplandor de la boca:** mirando por el eje desde atrás se atenúa, porque el hidrógeno es casi transparente y no debe tapar el interior.

    Antes el cono alrededor de la garganta y el cuerpo del reactor estaban cerrados: sus tapas formaban un disco gris (con el microrrelieve en bloques) justo en la garganta. Los vástagos del cardán atravesaban la campana y ahora van por fuera.
  * **Pluma de hidrógeno:** visible a propósito. Una pluma real de NTR es casi transparente, pero acá se muestra para leer el empuje. Tiene un resplandor blanco en la boca, un disco de Mach, diamantes de choque que se apagan aguas abajo y un largo que crece con el empuje. Una luz azulada baña la celosía y los radiadores mientras el motor está encendido.
  * **Antena de alta ganancia:** sobre un cardán, apunta a Umbral, o al sistema de origen fuera de él.
  * **Luces:** de navegación (roja a babor, verde a estribor), estroboscópicas blancas y de acople.
* **RCS:** 6 bloques de toberas: 4 a proa, junto a la cabina, y 2 a popa, arriba y abajo de la celosía, 0,8 m detrás del borde de fuga de los radiadores y fuera de su plano, sobre cuatro puntales de carbono. Ningún chorro cruza un panel, ni desplegado ni plegado (de pie junto a la celosía). Los de popa no tienen tobera hacia proa, porque echaría gas sobre los radiadores, el escudo y el tanque. Cada boca tiene su pluma (`rcsJet.ts`, compartido con el Albatros), que es un volumen de gas y no un cono. La densidad sigue el modelo de Simons para la expansión al vacío: ρ ∝ perfil angular / r². El perfil cae a la mitad a 18° del eje y a cero en el ángulo límite de Prandtl-Meyer, ≈ 61° para Mach ≈ 5 a la salida. El sombreador integra esa densidad a lo largo del rayo de vista. La caída 1/r² se resuelve en forma exacta con el cambio t = tc + D·tan φ, así que alcanzan 6 muestras del perfil, sin ruido ni titileo del núcleo. En el vacío la pluma es lisa: no hay turbulencia. Se ve sobre todo por la luz del Sol que dispersan las gotitas, con dispersión hacia adelante (Henyey-Greenstein, g = 0,6): brilla a contraluz y casi desaparece en un eclipse. El gas caliente de la boca sólo da un resplandor anaranjado tenue. Los propulsores son de todo o nada. Un pedido pequeño se cumple con pulsos de ≥ 40 ms y ciclo de trabajo igual al pedido, y uno grande, con encendido continuo. Tras más de ≈ 0,15 s apagado el lecho catalítico se enfría: el primer pulso echa una bocanada blanca y grumosa de hidracina sin descomponer, que sale a ≈ 7 m/s y se disipa en 0,35 s. En un tren de pulsos no hay bocanada. Se encienden con la misma asignación que haría el controlador: dispara la tobera cuyo empuje va a favor de la fuerza pedida, o cuyo par va a favor del par pedido, según la fuerza y el par reales del RCS en cada cuadro. La válvula abre en ~10 ms y, al cerrar, el gas de la cámara sale durante unas decenas de ms. Antes cada chorro era un cono hueco con textura en bloques y un parpadeo de 61 Hz. Costo medido con 22 plumas a 5 m de la cámara (1600×900, Iris Xe): ≈ +1,6 ms por cuadro. Los chorros van en un grupo aparte, así que también se ven desde la cabina: al frenar, adelante; en traslación lateral, por las ventanas de ese lado. Las bocanadas de gas (`effects.ts`) los acompañan. Al girar con los CMG el RCS no dispara (salvo giros fuertes o desaturación), así que tampoco hay chorros.
* **Instrumentos fijos al casco** en la panza del módulo de tripulación (cámara, IR, espectrómetro, lidar), lejos de los propulsores: a ~3,6 m del RCS de la nariz y fuera de sus chorros, porque la hidracina contamina la óptica. Es un banco óptico de carbono colgado del casco por seis puntales con aisladores de vibración, con todo mirando a proa: telescopio Cassegrain de 38 cm (espejo primario, secundario sobre araña, parasol con deflectores, manta dorada y tapa abierta con bisagra), espectrómetro con tambor de barrido y ventana de ranura, cámara infrarroja con lente de germanio y radiador pasivo con aletas hacia el espacio frío, lidar en cardán de dos ejes (lente receptora y emisor láser), dos cámaras de campo amplio y una unidad electrónica con disipadores, conectores y arneses hasta un pasacables. Radar de encuentro en la panza del módulo habitable: plato parabólico de 0,9 m con alimentador sobre trípode, en un cardán de dos ejes sobre pedestal con placa abulonada, mirando a proa y 15° abajo (antes era un disco macizo de canto, medio hundido en el casco). También hay rastreadores estelares, mástil del magnetómetro, detector de partículas y antenas de baja ganancia.
* **Luz:** en la vista externa el mapa de sombras del sol cubre toda la nave (±24 m), así que radiadores, anillo y antena dan sombra sobre el casco. La cara no iluminada queda casi negra, como en el espacio.
* **Calidad de imagen y realismo** (cinco olas):
  * **Escala de texturas real:** paneles del casco de ≈ 0,9 × 1 m con tapas y remaches, y mantas MLI de ≈ 0,5 m. Antes eran de 22 cm y 8 cm y hacían moiré a distancia. Filtrado anisótropo 16×. La sombra del sol se encuadra en la zona que mira la cámara (de 7 a 24 m de lado), así que de cerca gana resolución.
  * **Reflejos del entorno:** un mapa PMREM de 128 px, generado cada 2,5 s desde la nave sin la nave, con el cielo, los planetas, la estrella y la estación reales. Cada material refleja según lo que es: metal pulido y vidrio mucho, MLI bastante, pintura y tela poco. En el espacio el entorno es casi negro, así que el reflejo es sobrio, como en las fotos reales.
  * **Luz:**
    * **Eclipse:** la sombra del planeta apaga el sol según la fracción iluminada del disco, con penumbra. En la sombra no hay brillo solar en la cabina ni en el parasol.
    * **Luces de navegación:** son bombillas con carcasa y un destello de tamaño de pantalla constante, que ya no se corta contra el casco. Tienen una luz puntual débil que tiñe el casco cercano: la roja y la verde fijas, las blancas al destellar.
  * **Superficies:**
    * **Pintura del casco:** brillo distinto por panel (lotes de pintura), manchas de manipulación y rayas.
    * **Anillo de pliegue:** carcasa de titanio anodizado en 24 segmentos con bridas abulonadas.
    * **Hollín:** manchas de hidracina proyectadas con `DecalGeometry` donde un chorro de proa corre pegado al casco.
  * **Cámara:**
    * **Exposición:** se adapta al encuadre. El sol en cuadro, o la nave iluminada llenando la imagen, apaga las estrellas débiles, como en una foto.
    * **Destello de lente:** con «resplandor» activo, fantasmas de colores a lo largo de la línea sol → centro. Desaparece si la nave tapa el sol.
* **Sin cajas genéricas:** los pétalos guía del adaptador son placas con punta redondeada. La cámara de acople tiene cuerpo cilíndrico, parasol, lente y ménsula; antes quedaba enterrada en el hombro de la proa y ahora va por fuera, con la lente por encima del anillo de acople. El magnetómetro es una canasta cilíndrica con manta y tapas, y el detector de partículas tiene base redondeada y colimador con abertura. Los brazos del anillo de pliegue se unen al toroide con una abrazadera que envuelve el tubo, una orejeta y un perno. La manija de la escotilla de EVA es una barra con patas. Los cuádruples de RCS del casco buscan con un rayo el punto real de la superficie y su normal: brida abulonada al ras y un cuerpo achaflanado de metal oscuro orientado a esa normal, con placas térmicas blancas atornilladas (gastadas, con regueros) en las caras y la tapa. Cada tobera sale por una brida negra con pernos, con su cuerpo de válvula, abrazadera y tuercas, y una campana de bronce cepillado con aro. Las cuatro tangenciales van con 10° hacia afuera (el chorro no lama el casco) y hay una radial en la tapa. Un colector en la tapa reparte el propelente por líneas de acero, con codos y racores, pegadas a las placas hasta cada válvula. Antes eran cajas de 34 cm orientadas con una dirección fija, que sobre la proa curva quedaban inclinadas y despegadas; los de popa van sobre puntales detrás de los radiadores, fuera de su plano. El cuádruple de RCS de la panza va en la nariz, con la cruz de toberas a 45°: sus chorros hacia atrás se abren a los flancos, lejos de los instrumentos.
* **Detalle de superficie** (`exteriorFx.ts`, diez olas):
  * **Microrrelieve en el sombreador:** se calcula con la posición en el espacio del objeto, así que no repite ni tiene costuras. Sólo aparece de cerca y se desvanece antes de que haga ruido de muestreo. La pintura muestra piel de naranja, el aluminio el rayado del cepillado y la lámina MLI pliegues en cresta que destellan al moverse el sol. La altura está en metros, así que las pendientes son las reales.
  * **Desgaste del casco:** mugre difusa en las juntas, manchas de guantes de EVA, regueros de desgasificación, pintura saltada en los bordes (asoma la imprimación o el aluminio, más liso) y el número de panel en una esquina.
  * **Materiales:**
    * Mantas MLI con tono propio, cinta en las costuras, velcro y puntos de atado.
    * Tobera con revenido: azul-violácea junto a la garganta, pajiza en el medio y vetas por tubo.
    * Radiadores con tono por tira, amarilleo UV, grapas y picaduras; los tubos brillan más que la pintura.
    * Escudo de sombra torneado con picaduras, y celosía de carbono en sarga.
    * Bobinas de cobre con pátina desigual: color por vértice, sin más llamadas de dibujo.
    * Plato de la antena en 12 gajos remachados. Ya no recibe sombra, porque una lámina de doble cara hacía franjas de acné.
  * **Rótulos operativos:** advertencia de chorro junto a cada RCS de proa, marco de la escotilla de EVA y flecha de RESCATE, «NO AGARRAR» en el mástil, punto de agarre del brazo, venteo, números de zona y bandera. Salen de un único atlas (un material, una llamada tras la fusión) y se proyectan con `DecalGeometry`.
* **Cámara externa:** órbita suave con un lente de 42°, rueda para la distancia (desde 9 m) y doble clic sobre una parte para orbitar alrededor de ella. Esc vuelve a la vista completa.

### 10.2b Estación Umbral (`station.ts`)

La estación se construye en su propio marco: +Z es el eje del puerto, hacia el cenit y lejos de Ceniza.

* **Escala de acople exacta:** la simulación acopla la nariz de la nave a 60 m del centro. El anillo de captura del puerto está en z = 59,42 m, donde apoya el anillo del adaptador de la Golondrina; los tres pétalos de la estación (30°, 150° y 270°) se intercalan con los de la nave. El modelo anterior dejaba el puerto a 40 m y la nave acoplada flotaba a 20 m. El balanceo de la estación usa el mismo «arriba» que la nave acoplada.
* **Arquitectura, de cenit a nadir:**
  * **Adaptador de acople:** vestíbulo con escotilla articulada (ver *Puertos a escala humana*), pestillos, franja de peligro, blanco con separador y luces de alineación (verdes fijas y blancas pulsantes), más dos focos reales que iluminan el puerto.
  * **Nodo:** cúpula de seis ventanas con un brillo interior tenue, esclusa con escotilla de EVA, un segundo puerto de acople (−Y) con su escotilla cerrada, nave de carga *Albatros* acoplada en el puerto +Y y brazo robótico plegado.
  * **Tres módulos presurizados:** blindaje antimicrometeoritos, asideros con patas, palés de experimentos, haz de líneas de servicio con abrazaderas, fijación de agarre para el brazo, cámaras en postes y focos de EVA encendidos. El módulo del medio tiene ocho ventanas. Entre módulos (y con el cubo y el nodo) hay un mecanismo de atraque: un anillo forrado en tela beta entre las caras planas de los extremos, aros abulonados en el borde de cada cara, cuatro pestillos y mangueras puente que continúan el haz de servicio de un módulo al otro pegadas a los domos. Antes eran dos domos casi tocándose, sin nada que los uniera.
  * **Cubo no giratorio:** con su cojinete metálico, el rótulo UMBRAL y diez ventanas rectangulares de la sala de control.
  * **Anillo habitable giratorio:** 12 módulos poligonales unidos por nodos cilíndricos (con collares de atraque atornillados y una escotilla de servicio hacia afuera), cuatro ventanas por cara hacia el puerto y hacia Ceniza, asideros, lazo de refrigerante por la cara interior y tres rayos blindados con ascensor. Gira a 0,25 rad/s (≈ 0,3 g en el piso).
  * **Celosía:** con equipos, líneas de amoníaco por dentro y radiadores de canto.
  * **Articulación alfa y alas solares:** cuatro alas que siguen a la estrella en dos ejes (alfa y beta) y antena en el extremo. El cardán beta de cada ala llega a la cara de la celosía con su eje y su brida; antes flotaba a 0,6 m. La celosía exterior apoya sus esquinas en una brida abulonada sobre la base del cojinete; antes sobresalían de ella y terminaban en el aire.
* **Puertos a escala humana:** la referencia es el piloto sentado en la cabina de la Golondrina (asiento de 0,42–0,50 m de ancho, ~0,9 m de la base del asiento a la coronilla, hombros de ~0,46 m).
  * **Medidas:** el paso libre de la escotilla es de 0,80 m de diámetro, el estándar internacional de acople; un astronauta pasa flotando con holgura en los hombros. El túnel interior mide 1,12 m y la hoja 0,94 m con su sello.
  * **Vestíbulo:** túnel blanco iluminado por tres tiras de luz, con tres asideros, sensor y luz verde de presión igualada, y mamparo con marco, sello y pernos. En la cara de contacto hay guías de alineación y conectores de servicio.
  * **Escotilla:** hoja abombada de borde reforzado, mecanismo central con palanca de accionamiento, dos manijas, mirilla, válvula de igualación de presión, trabas en el perímetro, rótulo «IGUALAR PRESIÓN ANTES DE ABRIR» y bisagra lateral con dos brazos.
  * **Apertura:** con la nave acoplada al puerto principal, tras 6 s de verificación de hermeticidad, la escotilla gira 100° hacia adentro en 6 s y deja ver el interior iluminado del nodo (racks, asideros en cruz, luz del techo). Al desacoplar se cierra en 4 s.
  * **Puerto lateral −Y:** mismo estándar, con vestíbulo corto, porque el casco del nodo está a 0,9 m de la cara de captura.
  * **Esclusa:** la escotilla de EVA se abre hacia afuera. Tiene marco con aro amarillo, hoja con manta térmica, manija en T, dos manijas, mirilla, bisagra arriba y asideros a los lados.
* **Sin cajas genéricas:** los focos son focos (carcasa cilíndrica con aletas, aro, lente encendida y horquilla, orientados a lo que iluminan). Las cámaras tienen cabezal de giro e inclinación, cuerpo, parasol y lente, cada una mirando algo concreto. Los pétalos guía son placas con punta redondeada, los pernos tienen cabeza hexagonal, y pestillos, palancas y cajas de estiba tienen aristas redondeadas. Todo lo montado en la superficie tiene patas, ménsulas o travesaños hasta la estructura. Las luces también: las del puerto van en zócalos sobre el adaptador, las estroboscópicas de las alas en un remate en la punta del mástil y la baliza roja en la bocina del alimentador de la antena de alta ganancia. Esa antena es ahora un plato parabólico con su vértice en la punta del mástil, mirando hacia afuera; antes el casquete flotaba casi 2 m más allá del mástil y miraba a la estación.
* **Ventanas reales, no pintadas:** cada ventana es geometría: un marco de aluminio en relieve, un vidrio grueso hundido 6 cm que refleja el entorno y, detrás, un interior tenue (luz que cae del techo, bordes en penumbra, siluetas de equipos). Las hay cálidas (zonas de vida), frías (laboratorios) y apagadas, y algunas tienen la tapa antimicrometeoritos cerrada o abierta sobre su bisagra. Reemplazan las franjas de óvalos de colores, que parecían etiquetas.
* **Blindaje con desgaste:** cada panel tiene su tono (lotes de pintura y años de radiación UV), un leve abombado, juntas con bisel, filas de pernos, tapas de acceso, cráteres diminutos, alguna mancha de escape y rótulos pequeños. La repetición se ajusta a cada pieza para que los paneles tengan su proporción real y no se estiren.
* **Realismo** (diez olas):
  * **Superficies:** el mismo microrrelieve de la nave (pintura, cepillado, lámina arrugada), mantas MLI con color propio y radiadores envejecidos. Los del anillo también llevan tubos.
  * **Edad de cada módulo:** cada módulo del anillo y del núcleo tiene su tono, unos más blancos y nuevos, otros grises o amarillentos. Viaja en los vértices (`Parts.tint`), así que no agrega llamadas de dibujo.
  * **Alas solares:**
    * Celdas monocristalinas octogonales (asoma el respaldo en rombos), dedos, dos barras colectoras, separación de cadena y tono por cadena.
    * Vidrio de cubierta con barniz y el tinte del antirreflejo, que vira con el ángulo.
    * El reverso es kapton ámbar con arneses de cable; antes se veían celdas desde atrás.
  * **Rótulos:** número de módulo (A-01 … A-12) en la cara hacia Ceniza y bandera de la expedición en algunos, proyectados sobre el casco desde un atlas. Cada módulo del anillo lleva junto a su número el parche del país socio que lo aportó: Argentina, Brasil, Chile, México, Uruguay, España, Japón, India, Canadá, Francia, Alemania e Italia, con los escudos simplificados porque a esa escala no se leen.
  * **Antena y nodos:** plato de la antena en gajos pintados, y nodos del anillo alternados envueltos en tela beta acolchada.
* **Rendimiento:** la geometría estática se fusiona por material, así que toda la estación cuesta ≈ 60 llamadas de dibujo más las luces.
* **Reflejos y sombras:** usa el mismo mapa de entorno que la nave. Proyecta sombra sobre la nave acoplada, y la sombra del sol cubre hasta ±70 m cuando la cámara se aleja.

### 10.2b′ Estación Selene y partida elegible (`station.ts`, `universe/stations.ts`)

**Partida elegible.** Al iniciar se elige dónde empieza:
* **Umbral:** órbita de Ceniza, HR 7703; es el escenario original, a 3,22 ly de GJ 784.
* **Selene:** órbita de la Luna, Sistema Solar, a 20,1 ly de GJ 784.
* **Planeta o luna (viaje libre):** cualquier planeta del Sistema Solar o una de sus lunas reales, de una lista agrupada por planeta (`Simulation.startInOrbit`). La nave empieza en la órbita circular estándar de ese cuerpo (la misma que usa el piloto IA: ≈ 0,6 radios + 100–200 km, 3 radios en los gigantes, siempre dentro de un tercio de la esfera de Hill), en el plano de la órbita del cuerpo, con los tanques llenos y sin los pasos guiados de la expedición (`mission.free`). El piloto elige el destino y le encarga el viaje al piloto IA; la ventana, la ruta y el costo dependen de dónde están los cuerpos en la fecha de la partida, y si el LH₂ no alcanza lo dice antes de gastar nada. Fobos, Deimos y Mimas aparecen deshabilitados: su esfera de Hill es tan chica que no hay órbita estable a su alrededor.

Las de estación empiezan acopladas al puerto cenital y se guardan con ella (`homeId`); el viaje libre se guarda con la casa en Selene y el cuerpo de partida en `mission.free`.

**Registro de estaciones.** `universe/stations.ts` lista las estaciones con puerto. Para cada una da:
* el sistema y el cuerpo que orbita (el puerto mira en sentido opuesto);
* la distancia del centro al plano de acople;
* el alcance de sus balizas (Umbral, todo el sistema; Selene, 3 millones de km);
* los datos del guion: el radio de marea y la altura de la órbita.

El acople, las balizas, el remolque, el guiado fino al puerto, la antena de alta ganancia y los mensajes valen para cualquier estación. El guion de la misión adapta sus textos a la de partida (`stepText`): desde Selene, GJ 784 queda a tres saltos, y el regreso exige el viaje con velocidad orbital, porque la Luna está en otro nivel de energía.

**La Luna** usa datos reales: órbita de 384 400 km, e = 0,055, 1 737 km de radio y rotación sincrónica, con la cara visible hacia la Tierra. Ver su aspecto más abajo. **Selene** la orbita a 5 000 km del centro, unos 3 260 km de altura, con un período de ≈ 8,8 h. El radio de marea de la Luna es ≈ 21 000 km. Desde ahí el piloto IA sale de la marea en ≈ 11 h y llega a GJ 784 en 3 saltos (Próxima Centauri, SCR J1845-6357B) en ≈ 22 días, con 2,9 t de LH₂.

**El modelo** es una estación científica autopropulsada, de otra arquitectura que Umbral: no tiene anillos ni alas grandes. Comparte el mismo constructor (`VARIANTS`, rama `sci`): el puerto, el nodo con su cúpula y su esclusa, las ventanas, el blindaje y las luces. Se ordena a lo largo de su eje, radial (la estabiliza el gradiente de marea), del cenit a la Luna:
* **Nodo y laboratorio rígido.** El puerto cenital, el módulo lunar «Cóndor» en el puerto −Y y la nave de carga en el +Y.
* **Hábitat inflable** de 8,4 m de diámetro y 13 m de largo. La piel blanda de capas, con tela beta por fuera, va sobre un núcleo rígido. Tiene bandas de retención de kevlar en relieve (meridianas y circunferenciales), anillos rígidos en los extremos, dos filas de ventanas chicas y el rótulo.
* **Nodo científico** con cuatro puertos, bloques de propulsores químicos de actitud, y dos brazos de celosía de 23 m que llevan:
  * del lado +X, una plataforma de percepción remota que mira a la Luna: cámara multiespectral, altímetro láser, cámara infrarroja térmica y un espectrómetro de rayos gamma en su mástil;
  * del lado −X, un radar de apertura sintética con un reflector de malla dorada de 16 m, cóncavo hacia la Luna, con aro rígido, 24 costillas y el alimentador sobre un trípode en el foco.

  En el puerto +Y va un telescopio con parasol y su módulo de servicio, y hacia −Y un magnetómetro en un mástil de 14 m, lejos de las corrientes de la estación.
* **Celosía de servicio** con ocho tanques esféricos de xenón (el propulsante de los motores eléctricos), radiadores del hábitat y dos alas solares enrollables en una articulación alfa que sigue a la estrella (instanciadas, como las de Umbral).
* **Botalón del reactor**, una celosía triangular desplegable de 55 m:
  * cuatro radiadores en abanico, de canto al reactor y cada vez más angostos hacia él, para quedar dentro del cono de sombra del escudo (lo que sobresaliera recibiría la radiación directa del núcleo);
  * dos turboalternadores Brayton;
  * el escudo de sombra, con el lado ancho hacia la estación;
  * un reactor de fisión con ocho tambores de control.
* **Propulsión eléctrica:** seis propulsores de efecto Hall en una placa detrás del reactor, que es la forma realista de que una estación cambie de órbita o vuelva a la de la Tierra. Sus penachos de xenón ionizado, azul violáceo y tenues, se encienden en arcos de mantenimiento de órbita (≈ 25 % del tiempo, en ciclos de 90 min).

Mide ≈ 165 m de punta a punta. Se ve desde 250 km (Umbral, desde 60 km). La escena guarda un modelo por estación.

**Detalle de Selene** (cinco pasadas sobre el modelo):
1. **Marcas.** Franjas de peligro y el trébol de radiación con sus avisos en el botalón del reactor, rótulos del laboratorio (LAB-1) y de los tanques de xenón, y pernos.
2. **Mantenimiento.** Un brazo robótico sobre un carro que corre por rieles de la celosía, asideros en el hábitat y el nodo, y el mástil de la antena de alta ganancia. La antena sigue de verdad a la Tierra: acimut en el mástil y elevación en el plato, calculados con la dirección del planeta en el marco de la estación.
3. **Instrumentos.** El radar tiene su caja de electrónica y la bocina del alimentador. El telescopio lleva seguidores de estrellas y un radiador. Sobre el laboratorio hay una plataforma de experimentos expuestos.
4. **Potencia.** Unidades de procesamiento de potencia de los propulsores, líneas de xenón y de potencia a lo largo del botalón, anillos del cardán de cada propulsor y los soportes del escudo.
5. **Calor visible.** Los radiadores tienen un gradiente de brillo térmico tenue, más cálido cerca de los turboalternadores. Sube durante el empuje, junto con un anillo de brillo alrededor de cada propulsor. También hay luces de navegación en las puntas de los brazos, estroboscópicas en las de los radiadores y una baliza roja al final del botalón.

### 10.2b″ Sala de mando de la estación y paso por la escotilla (`stationRoom.ts`)

Acoplada a una estación, la tecla **G** (que en vuelo libre apunta retrógrado), o el botón de la pantalla (abajo en la cabina, arriba en la sala), lleva al piloto de la cabina de la Golondrina a la sala de mando de la estación. La misma tecla lo devuelve.

**El paso** dura 2,6 s:
* fundido a negro (0,6 s);
* recorrido por el túnel de acople a lo largo del eje del puerto, desde la nariz de la nave hasta el nodo, con el sonido de la escotilla (pop, golpe y crujido del metal);
* fundido de entrada en la sala.

Sólo se puede estar en la sala mientras la nave sigue acoplada a esa estación. Si se desacopla, la vista vuelve a la cabina.

**La sala** es un interior cerrado, en el marco de la estación. Se dibuja en la capa de la cabina, encima del exterior. Por sus ventanas, que son las del casco, se ve el exterior verdadero. Busca parecerse a un módulo real, no a un decorado:
* **Selene:** la sección del laboratorio es como la de los módulos de la Estación Espacial Internacional: un octógono irregular con piso, techo y dos paredes de bastidores, y cuatro esquinas angostas.
  * «Arriba» es perpendicular al eje del módulo. La sala es un recinto largo, de 3 × 3 × 7,4 m, con una escotilla en cada extremo: la del nodo está abierta, con la tapa sujeta a 90° y el túnel iluminado; la otra está cerrada, con su ventanita y su manija.
  * Siete ranuras de bastidor de ≈ 1 × 2,2 m en cada cara principal.
  * En las esquinas hay canales de servicio hundidos, con mazos de cables y abrazaderas, ductos de aire y tapas alternadas.
  * La consola está en la pared delantera, bajo dos ventanas verticales a la altura de la cabeza, que el modelo exterior muestra en el mismo lugar del casco.
* **Umbral:** sala circular de diez caras en el cubo, con cubierta de placas antideslizantes, techo con cinco luminarias y las diez ventanas del cubo a la altura de los ojos.

**Materiales** (`roomTextures.ts`): texturas PBR procedurales. Un «pintor» dibuja cada elemento a la vez en color, relieve, rugosidad y emisión, y el relieve se convierte en mapa de normales.
* El atlas de bastidores tiene ocho frentes: cajones con manijas, aviónica con conectores y cables, armarios de estiba, soporte vital con su pantallita, tapa de cierre, guantera científica, rejillas de ventilación y distribución de potencia.
* Llevan rótulos chicos con códigos de barras, tornillos de cuarto de vuelta, velcro, luces de estado y desgaste (motas, rayones, manchas de manos).
* Cada bastidor toma su rectángulo del atlas a escala física, así no hay estiramientos.
* También hay pintura con piel de naranja (consola y mamparos), tela de las bolsas de carga y placas de la cubierta.

**Luz:**
* luminarias de panel con luces de área;
* el sol real entrando por las ventanas, con sombras;
* un mapa de entorno capturado desde los ojos del piloto dentro de la propia sala: la luz rebota en los bastidores blancos y los metales y las pantallas la reflejan. Se recaptura al cambiar la luz y cada 20 s.

**Detalles:** pasamanos de aluminio anodizado sobre patas, rieles del piso con estribos de tela frente a la consola, bolsas de carga con forma de almohada sujetas con elásticos y una computadora portátil en un brazo con el cronograma de a bordo del día.

**La consola es operable.** El puntero resalta cada control y su ayuda dice qué hace y en qué estado está. Un clic lo opera, con su sonido; arrastrar sigue moviendo la cabeza. Tiene:
* **Tres pantallas multifunción** con cinco teclas a cada lado. Las de la izquierda eligen la página y las de la derecha hacen las acciones que la página rotula a su lado. Las pantallas reflejan el vidrio y se redibujan 4 veces por segundo.
  * **ÓRBITA:** esquema de la órbita en su plano, con el cuerpo central, el periastro y la estación, y sus datos.
  * **PROPULSIÓN** (Selene): reactor, radiadores, xenón, los seis propulsores Hall y el tiempo hasta el próximo arco. Acciones: automático, encender, apagar. En Umbral esta página es **ANILLO**.
  * **NAVE:** tanques de la Golondrina y depósito de la estación. Acciones: trasvase de LH₂ y de hidracina.
  * **CIENCIA** (Selene): pasada del radar con su avance, traza del magnetómetro, espectrómetro y muestras. Acción: iniciar una pasada de 20 min. En Umbral esta página es **TRÁFICO**.
  * **ENLACE:** apuntamiento de la antena, margen, banda, tasa de datos y retardo de la luz. Acciones: seguir a la Tierra, plegar la antena y enviar un informe.
* **Anunciadores** (puerto ocupado, trasvases, propulsión, enlace, radar, depósito bajo, focos) con un pulsador de prueba de lámparas.
* **Panel de interruptores:**
  * perilla de luces de la sala (noche con luz roja, tenue o día);
  * focos del puerto;
  * trasvases de LH₂ y de hidracina, con tapas de protección rojas que se levantan al acercar el puntero.
* Teclado y bola de seguimiento.

**Operación de la estación** (`sim/stationOps.ts`). Lo que se ordena en la consola vive en el estado de la partida, así que se guarda con ella:
* **Propulsores:** el modelo exterior enciende o apaga el penacho y el brillo de los radiadores según el modo.
* **Antena y focos:** la antena se pliega o sigue a la Tierra, y los focos del puerto se apagan.
* **Trasvase de propulsante:** con la nave acoplada, pasa propulsante real del depósito de la estación a la Golondrina. El LH₂ va a 0,8 kg/s (≈ 10 h de vacío a lleno) y la hidracina a 0,02 kg/s. Se corta solo con los tanques llenos o el depósito vacío, y al desacoplar.
  * Selene tiene 120 t de LH₂, producido con el hielo de los cráteres polares; Umbral, 400 t.
* **Radar:** al terminar una pasada, la bitácora lo avisa.

La sala (≈ 300 kB, casi todo tablas de las luces de área) es un módulo aparte que se carga al empezar el primer paso por la escotilla, durante el fundido.

Se mira alrededor arrastrando con el mouse, como en la cabina. Mientras se está en la sala:
* la nave se ve desde afuera;
* el HUD y las consolas de la cabina se ocultan;
* la sombra del sol se encuadra en la sala;
* el audio baja el zumbido de la nave, que se oye lejos por la escotilla, y pone la ventilación de la estación, más grave y constante.

### 10.2d Planetas y lunas (`planets.ts`)

La superficie se calcula por píxel en la GPU con ruido 3D sobre la esfera: tiene detalle a cualquier distancia (también con el telescopio) y no usa texturas ni CPU.

**La Luna también usa mapas reales** (`public/textures/`, del CGI Moon Kit de la NASA, de dominio público):
* **Color:** `moon-color.jpg`, del mosaico LROC WAC, 4096 × 2048, ≈ 2,7 km por píxel. Se atenúa a ≈ 62 % para el albedo real del regolito (≈ 12 %), porque el mapa viene normalizado para verse.
* **Elevación:** `moon-elevation.png`, de LOLA (`ldem_4`), 1440 × 720, en 8 bits de −9 a +11 km (pasos de 78 m).

Usan la misma proyección que la Tierra; el meridiano 0, en el centro del mapa, es el que mira a la Tierra.

**La normal sale del mapa,** por diferencias centrales: un píxel a cada lado en la base este–norte, calculada en el vértice. No usa las derivadas de pantalla, que son constantes en bloques de 2 × 2 píxeles; con luz rasante dejaban escalones en el terminador. La elevación también alimenta la autosombra del horizonte.

**De cerca,** el color y la elevación pasan a cúbica cuando su mapa se agranda; la elevación, que tiene menos píxeles, antes. Reducida, la cúbica sin mipmaps produce aliasing. Se suman cráteres chicos procedurales y un grano fino.

**Otros cuerpos del Sistema Solar con mapas reales** (`public/textures/`, de dominio público de la NASA, el JPL y el USGS; tabla en `src/render/bodyMaps.ts`, fuentes y procesamiento en `scripts/planet-maps/`). Usan el mismo camino que la Luna (color real, y relieve real donde hay elevación) con un factor de reflectancia por cuerpo:
* **Mercurio:** mosaico en color de MESSENGER (MDIS), llevado de su color realzado a un gris pardo casi natural.
* **Marte:** mosaico en color de Viking, con las regiones oscuras, que el mosaico tiñe de violeta, llevadas al pardo real; relieve real de MGS MOLA (MEGDR, 1440 × 720, de −8 a +21 km en 8 bits de −9 a +22: Olympus Mons, Valles Marineris, Hellas).
* **Ío, Ganimedes:** mosaicos en color de Galileo y Voyager. **Europa, Calisto:** sólo existen en gris; se colorearon con su tono real (Europa beige con lineae pardo rojizas; Calisto pardo grisáceo).
* **Mimas, Encélado, Tetis, Dione, Rea, Jápeto:** mapas globales de Cassini de 2014 (PIA18434–18439), cuyos colores (del infrarrojo al ultravioleta) se llevaron a casi naturales.
* **Tritón, Miranda, Ariel, Umbriel, Titania, Oberón:** Voyager 2 sólo vio el hemisferio sur. La cobertura va en el canal alfa y el resto lo completa la superficie procedural.
* **Júpiter:** el mapa cilíndrico de las nubes de Cassini (PIA07782), con la Gran Mancha Roja.
* **Saturno:** el mapa global en color de Cassini ISS del 11 de agosto de 2011 (PDS Atmospheres, DOI 10.17189/rkkb-6y30, FITS de 3601 × 1801), casi natural, con la banda de la gran tormenta de 2010–2011. El encabezado declara la latitud de −90 a +90, pero los datos traen el norte primero: lo muestran la tormenta, que estaba a 35° N, y la sombra de los anillos, que con el Sol al norte de su plano caía al sur. Los polos, la sombra de los anillos y la línea del ecuador vienen sin datos y se interpolan entre latitudes.
* **Urano y Neptuno:** los mapas globales del programa OPAL del Hubble (2026a; crédito NASA/ESA/OPAL), los únicos reales: todos los años salen de 721 × 361.
  * Urano: el Hubble ve el hemisferio norte, con su capucha polar clara; el sur se completa con el norte reflejado, como la bruma polar que vio Voyager en 1986.
  * Neptuno: al norte de ≈ 30° N el limbo deja franjas, así que se rellena con el color medio de las latitudes limpias.
  * Su color verde azulado pálido coincide con la recalibración de 2024 de su color real, más claro que el azul intenso de las fotos clásicas de Voyager.
* **Titán** no usa mapa: en luz visible la bruma de tolinas tapa la superficie. Su aspecto es esa bruma naranja parduzca.
* Sin mapa:
  * **Venus.** No hay un mapa global de sus nubes de dominio público: Akatsuki (JAXA) sólo publicó imágenes sueltas del lado diurno, y armar un mosaico global sería un proyecto aparte. En luz visible Venus es casi uniforme, crema; sus contrastes aparecen en el ultravioleta, así que el aspecto procedural es fiel a lo que se ve. El mapa de radar de Magellan muestra la superficie, que las nubes tapan.
  * **Fobos y Deimos.** Sus mapas sólo sirven sobre una forma irregular, y acá son esferas.
  * **Descartados por su licencia:** el saturn.jpg que aloja el USGS es de Björn Jónsson, que pide no redistribuirlo, y los mapas de Urano y Neptuno del USGS son de Planet Pixel Emporium, que no permite redistribuir los mapas. Las texturas de Solar System Scope (CC BY 4.0) son artísticas, no mapas reales.

Cómo se prepararon: todos se llevaron a la misma convención (equirectangular, longitud este, 0° al centro, norte arriba); los que venían centrados en 180° se recentraron. La convención de cada original se comprobó con rasgos conocidos: Olympus Mons a 226° E y Hellas a 70° E; Pele a 105° E y 19° S en Ío; Herschel a 248° E en Mimas; Cassini Regio a 90° O en Jápeto; el hemisferio trasero oscuro de Europa y de Dione; Galileo Regio en Ganimedes y Valhalla en Calisto. Los huecos sin datos se rellenan con el tono de su latitud. Quedan en 4096 × 2048 los cuerpos grandes y en 2048 × 1024 las lunas chicas (1440 × 720 las de Urano): ≈ 22,5 MB en total. El factor de reflectancia hace que la media de la textura dé el albedo geométrico del cuerpo (como la Luna), hasta 2,5; Ío se bajó a 1,5 porque con el de su albedo el azufre amarillo y naranja se lavaba a crema.

**Mapas máximos** (Ajustes → Gráficos → «Mapas de planetas: Máximos», incluido en el nivel Ultra; `public/textures/ultra/`, ≈ 299 MB, generados por `scripts/planet-maps/procesar_ultra.py` y `procesar_ultra_relieve.py`):
* Son la resolución nativa de cada original, hasta 16384 × 8192, el máximo de una textura WebGL en las placas actuales:
  * Mercurio, Europa, la Tierra, la Luna y Marte a 16384; Encélado a 15960; Calisto a 15138; Tritón a 14138; Dione, Tetis, Rea, Jápeto, Ganimedes e Ío entre 11444 y 14134; Mimas a 6356.
  * Júpiter, Saturno, Urano, Neptuno y las lunas de Urano no tienen original más grande que su mapa normal.
* Cada cuerpo cambia un juego de texturas:
  * **Tierra:** color Blue Marble Next Generation de julio (21600 → 16384; menos nieve y más vegetación en el hemisferio con más tierra), elevación GEBCO (0–6400 m, llevada a la codificación del juego), agua y luces nocturnas Black Marble 2016 (13500, el máximo en un solo archivo). La máscara de agua se arma con la batimetría (que marca la tierra con 255 pero también los mares someros), la elevación (nula en el mar y en la costa de menos de ≈ 12 m) y el color (el mar es azul oscuro). Las nubes no: el archivo de la NASA con los mapas de nubes más grandes ya no está en línea.
  * **Luna:** relieve con las pendientes de LOLA a 64 px/° (PDS, 23040 → 16384). El color no pudo bajarse a 16384 del CGI Moon Kit, porque su servidor rechaza las descargas automáticas. Se armó con «pan-sharpening»: el color real del mapa normal de 4096 por el detalle del mosaico LROC WAC del USGS (copia reducida de 27291 px, la misma convención de longitudes). El WAC es el mosaico morfológico, de iluminación rasante: su detalle entra atenuado (exponente 0,6) para no duplicar la luz que el juego calcula con las pendientes. Copérnico se ve con sus terrazas, picos centrales y rayos.
  * **Marte:** color Viking a 925 m (23059 → 16384) y pendientes de MOLA a 32 px/° (11520).
  * **Tritón:** con su cobertura en el canal alfa, en WebP (que admite transparencia; un PNG de ese tamaño pasaría de 100 MB).
* Las pendientes se calculan fuera del juego con la elevación en coma flotante y se guardan como mapa (este, norte): así el modo máximo no muestra los escalones de una elevación de 256 niveles.
* Una de 16384 × 8192 ocupa ≈ 0,7 GB de video con sus mipmaps: todas juntas pasarían de 8 GB. Por eso se carga sólo la del cuerpo cercano y a lo sumo dos a la vez; al alejarse vuelve el mapa normal y se libera la memoria.
* El criterio es cuántos píxeles de pantalla abarca un texel del mapa normal en la superficie más cercana a la cámara, pxPorRad × R / altura × 2π / ancho. Se carga por encima de 1,2 px y se suelta por debajo de 0,7. El diámetro aparente no sirve: se satura cuando el cuerpo llena la pantalla.
* La imagen se decodifica fuera del hilo principal (`ImageBitmapLoader`, ya volteada como espera el sombreador). Probado en una Intel Iris Xe:
  * Mercurio (16384 × 8192) cargó en 4,6 s a 150 km de altitud y se liberó al subir a 20 000 km;
  * la Tierra con sus cuatro mapas, en 12,6 s a 300 km;
  * la Luna, en 8,2 s a 60 km;
  * Marte, en 3,5 s a 150 km.

Para que los mapas caigan bien, el render orienta cada cuerpo con su eje real:
* los planetas del Sol, con los polos de rotación de la IAU (Venus y Urano, que giran al revés, alrededor del polo opuesto);
* las lunas acopladas por marea, con el eje de su órbita: el meridiano 0 mira al planeta y el hemisferio delantero queda a 90° O, como en los mapas reales.

Así los anillos de Saturno quedan en el mismo plano que las órbitas de sus lunas.

**La Tierra usa mapas reales** (`public/textures/`, de dominio público de la NASA, tomados del paquete `three-globe@2.31.0`):
* **Superficie:** Blue Marble Next Generation, 4096 × 2048, sin nubes.
* **Luces nocturnas:** `earth-lights.jpg`, en escala de grises. Se derivó del mapa nocturno Black Marble restando la base azulada (rojo − 0,55 × azul).
* **Máscara de agua:** gobierna el reflejo del sol en el mar.
* **Nubes:** `earth-clouds.jpg`, en escala de grises. Se derivó del canal alfa del mapa de nubes del mismo paquete; se recorta abajo, porque trae un velo tenue en casi todo el globo.
* **Elevación:** `earth-topology.png`, de 0 a ≈ 8,8 km en tierra.

Cómo se usan:
* El mapa se proyecta en equirectangular sobre el marco del cuerpo: +Y es el polo, +X el meridiano 0, y el este va hacia −Z, el sentido en que gira.
* Las derivadas de la longitud se toman de la coordenada que no salta en ±180°, para que la costura no deje una línea.
* **Nubes reales**, con una deriva lenta hacia el este; tapan en parte las luces. Proyectan **sombra** sobre el suelo: la capa está a ≈ 10 km, y el mapa se lee donde el rayo al sol la cruza, más desplazado cuanto más rasante es la luz.
* **Relieve** desde la elevación real (exagerado ×1,5), con rugosidad fina de cerca, mayor donde hay montañas. Cerca del terminador, las cordilleras se sombrean.
* **De cerca**, cuando un píxel de pantalla es más chico que uno del mapa: B-spline cúbico (4 lecturas bilineales) para el color, las nubes y la elevación, más detalle fino sobre la tierra y las nubes. Con el filtro bilineal se veían los píxeles del mapa, y su derivada dejaba facetas en diagonal en el relieve.
* **Atmósfera con dispersión** (Rayleigh, Mie y absorción del ozono, una dispersión). Cubre una capa de 100 km y marcha el rayo visual en 16 muestras; desde cada una, el rayo al sol en 6 más, con la sombra del planeta. Usa alturas de escala de 8 km (Rayleigh) y 1,2 km (Mie, con β = 4·10⁻³/km y g = 0,8), y el ozono en una capa en tienda centrada en 25 km. El ozono absorbe en el verde y el rojo: hace más profundo el azul sobre la franja anaranjada del limbo. Con un Mie cinco veces más fuerte, el contraluz salía blanco y el velo sobre el disco, lechoso. El resultado:
  * se mezcla como luz propia más extinción de lo de atrás;
  * da el limbo azul, el velo que lava los colores hacia el borde del disco, el terminador y el brillo a contraluz;
  * la intensidad del sol se ajustó a ojo contra el brillo de la superficie.
* **Luz del sol enrojecida en el suelo:** la luz que ilumina la superficie y las nubes se multiplica por la transmitancia del aire desde ese punto hasta el sol, relativa a la del sol cenital, porque el mapa ya es la reflectancia vista desde arriba. Al mediodía no cambia; cerca del terminador el camino es de cientos de km, y el suelo y las nubes quedan anaranjados o rojos antes de la sombra.
* Las luces se ven sólo del lado nocturno, después del crepúsculo. De cerca, donde un píxel del mapa (≈ 10 km) se vería como una mancha, se desgranan en núcleos y puntos sueltos con ruido fino.
* El lado nocturno de la Tierra se calcula aunque no tenga luz de relleno, porque tiene las luces.

* **Rocosos (Ascua, Ceniza, Tizón):**
  * regiones claras y oscuras de gran escala y relieve fractal;
  * cráteres en tres escalas con distribución realista (pocos grandes, muchos chicos), erosionados según su edad y con eyecta clara sólo en los jóvenes;
  * el relieve se ilumina con la derivada en pantalla de la altura, sin mapa de normales;
  * Ceniza agrega casquetes polares de CO₂ y la bruma de su atmósfera fina en el limbo.
* **Helados:**
  * **Ámbar:** hielo brillante con *lineae* (arcos largos que cruzan el globo, con su halo), terreno caótico y rayas de tigre en el polo sur, donde está el penacho.
  * **Plomo:** hielo sucio con tolinas, cráteres y eyecta.
* **Gaseosos (Bruma, Cierzo):**
  * bandas zonales con bordes ondulados por la turbulencia y vetas estiradas en longitud;
  * vientos que arrastran cada latitud a distinta velocidad y tormentas ovaladas con remolino;
  * limbo oscurecido y terminador suave;
  * capa de atmósfera con dispersión en el borde y hacia adelante a contraluz.
* **Realismo** (diez olas):
  * **Fotometría del regolito:** Lommel-Seeliger mezclado con Lambert según la fase: el disco se ve «plano» cerca de la oposición, como la Luna llena. Tiene oleada de oposición, y el hielo es más lambertiano, con el terminador apenas suavizado y un brillo especular débil.
  * **Cráteres con forma real:** piso plano, pared empinada, borde agudo y pico central en los grandes, con una profundidad de ≈ 1/5 del diámetro en todas las escalas (la altura está en radios y la pendiente se calcula con el radio real en la escena). Los más jóvenes tienen rayos claros.
  * **Detalle fino:** cráteres chicos y rugosidad que aparecen sólo cuando un píxel es más chico que ellos, de cerca o con el telescopio.
  * **Autosombra en el terminador:** pasada la línea de sombra, el terreno queda detrás del horizonte aunque su pendiente local mire al sol. Sólo lo alto toma luz (bordes de cráteres grandes, picos), tanto más allá cuanto más se eleva. Antes cada microcráter del lado nocturno brillaba y formaba una franja de puntos junto a la sombra.
  * **Meteorización espacial:** el terreno maduro es más oscuro y el fresco más claro y azulado, con manchas finas de albedo.
  * **Hielo:** las *lineae* tienen ancho propio, tramos que se desvanecen y retoman, y un centro oscuro entre dos crestas claras.
  * **Gaseosos:** festones oscuros en los bordes de banda, remolinos chicos, capucha polar de neblina, y zonas que se oscurecen menos hacia el limbo que los cinturones.
  * **Atmósfera:**
    * El espesor óptico del camino visual da un velo leve sobre el disco y un limbo denso, que se enrojece cerca del terminador.
    * Sobre la superficie, la luz rasante llega enrojecida y queda una franja de crepúsculo.
  * **Brillo planetario:** la luz que un cuerpo refleja sobre la nave, la estación o sus lunas tiene el color de su paleta, no un tono fijo.
* **Luz y orientación:**
  * cada cuerpo se ilumina desde *su* dirección a la estrella, con la irradiancia a su distancia;
  * las lunas reciben además la luz reflejada por su planeta;
  * el polo es perpendicular al plano orbital, inclinado por la oblicuidad de cada cuerpo (Ceniza 18°, la Tierra 23,4°, Urano 98°: rueda de costado); los que rotan giran con su período y los acoplados por marea muestran siempre la misma cara a su padre.

**Sistema solar.** Cada planeta del Sol tiene su aspecto según las imágenes conocidas, con su período de rotación y su oblicuidad reales:

| Planeta | Aspecto |
|---|---|
| Mercurio | gris pardo, muy craterizado, con rayos claros |
| Venus | capa de nubes crema amarillenta casi sin rasgos; rota al revés (177°) |
| Tierra | océanos con reflejo especular del sol, continentes verdes con desiertos subtropicales y nieve en las alturas, nubes en remolinos, casquetes y atmósfera azul |
| Marte | óxido, regiones oscuras, casquetes chicos y polvo en el aire |
| Júpiter | zonas crema y cinturones pardos de ancho irregular, festones y la Gran Mancha Roja a 22° S |
| Saturno | oro pálido con bandas finas; anillos C, B y A con la división de Cassini y la de Encke |
| Urano | cian pálido casi sin rasgos; anillos angostos y oscuros (el ε, el más denso) |
| Neptuno | azul intenso, una mancha oscura y nubes altas blancas |

**Anillos.** Son una malla aparte en el plano ecuatorial, con su perfil de opacidad. Llevan la sombra del planeta, que tapa el anillo detrás de él, y proyectan la suya sobre el planeta. Vistos desde el lado no iluminado, sólo pasa la luz que atraviesa las partículas, y a contraluz brillan por dispersión hacia adelante.

**Planetas de los demás sistemas: aspecto por semilla.** Al generar un sistema (`universe/procedural.ts`), cada planeta recibe:
* una **clase visual**, que se decide por su tipo, su temperatura de equilibrio T = 278,6 K·L^¼·a^−½·(1−A)^¼ y su masa;
* una **semilla propia**;
* una **oblicuidad**: la mayoría hasta 35°, algunos hasta de costado.

La secuencia aleatoria es aparte de la de órbitas y masas, para que los sistemas ya generados (y las partidas guardadas) no cambien. El mismo sistema se ve siempre igual, y dos sistemas no se ven iguales: la semilla mueve la paleta en tono, saturación y luminosidad, el contraste, la cantidad de bandas y tormentas, la fracción de océano y la de nubes.

| Tipo | T | Clases |
|---|---|---|
| Rocoso | > 1000 K | **lava**: corteza negra con grietas y lagos incandescentes que brillan también de noche |
| Rocoso | 600–1000 K | **nublado** (como Venus: crema, ocre, gris, anaranjado o verdoso) o **quemado** |
| Rocoso | 330–600 K | nublado o **desierto** (arenas ocres, rojizas o grises, con aire tenue a veces) |
| Rocoso | 200–330 K | **oceánico** (vegetación verde, ocre o rojiza; casquetes según la temperatura; nubes), **oxidado** como Marte o **árido** craterizado |
| Rocoso | < 200 K | **congelado** (escarcha y hielo sucio con fracturas) o árido |
| Helado | — | blanco, beige, azulado o rojizo (tolinas), con fracturas |
| Gigante | > 900 K | **caliente**: nubes oscuras y brillo térmico rojizo |
| Gigante | 350–900 K | **templado**: nubes de agua blanquecinas |
| Gigante | < 350 K | **frío**: bandas de amoníaco con una de cinco paletas; bajo 300 K, 40 % con anillos (claros u oscuros) |
| Subneptuno | > 500 K | bruma pálida |
| Subneptuno | ≤ 500 K | **gigante de hielo**, del cian de Urano al azul de Neptuno; 25 % con anillos oscuros |

### 10.2e Estrellas (`stars.ts`)

La superficie de cada estrella se calcula por píxel según su tipo espectral, con la semilla de la estrella (nivel de actividad, patrón de manchas, período de rotación):
* **Color:** el de cuerpo negro de su temperatura, con la saturación de las fotografías con filtro. El Sol es amarillo, las enanas K y M van del anaranjado al naranja intenso, y las A, B y O, del blanco al azulado.
* **Oscurecimiento del limbo:** más fuerte en las frías y en el azul (el borde se ve más rojo), débil en las calientes, casi nulo en las enanas blancas.
* **Granulación:** células de convección claras con canales oscuros, sólo en las de envoltura convectiva (más frías que ≈ 7000 K). Aparece cuando cada célula ocupa varios píxeles, de cerca. Las gigantes tienen pocas células enormes.
* **Manchas:** umbra y penumbra en grupos, en los cinturones de actividad de los dos hemisferios, con fáculas claras hacia el limbo y rotación diferencial (25 d en el ecuador del Sol). Pocas en el Sol, más en las K, y muchas y grandes en las enanas rojas, también cerca de los polos. Ninguna en las calientes.
* **Enanas marrones:** bandas de nubes y brillo rojo oscuro.
* **Halo:** de lejos la estrella es un punto con resplandor. Cuando el disco se ve grande, el resplandor aditivo se atenúa para no tapar el detalle.

**Verificación visual:** `dev/looks.html`, con `npm run dev`, muestra lado a lado el sistema solar, los planetas generados de las estrellas más cercanas, estrellas de cada tipo y los sistemas cercanos completos. Es una herramienta de desarrollo, no forma parte del juego.

### 10.2c Rendimiento del render

**Cinco olas de optimización sin pérdida visible.** Cada una tiene un interruptor en `render/perf.ts` (`PERF`), expuesto en desarrollo como `window.__perf` para medirla en la misma sesión.

`dev/bench.js` es el banco de medición:
* Dibuja n cuadros seguidos y espera a la GPU en cada uno (`gl.finish`), así no depende de la cadencia de requestAnimationFrame, que el navegador reduce en paneles en segundo plano.
* Tiene escenas fijas: Umbral en cabina y por fuera, Selene por fuera, la Tierra desde la órbita y desde la cabina, y la Luna de cerca.
* Tiene un A/B que alterna apagado/encendido.

En este equipo el tiempo de GPU es ruidoso (la comparte el resto de la aplicación), así que cada ola se juzga sobre todo por las llamadas de dibujo y los triángulos, que son deterministas, y por las rondas pareadas.

1. **Piezas finas de las estaciones por distancia.** Lo que mide menos de 30 cm (pernos, trabas, zócalos, patas de asideros) va a mallas aparte por material. Se ocultan donde medirían menos de 1,5 px, según la distancia a su malla, el campo visual y la resolución reales. Selene a 420 m: 314 → 278 llamadas y 1 335 k → 1 151 k triángulos.
2. **Alas solares instanciadas.** Todas las alas de un lado son la misma geometría con otra posición y el mismo ángulo beta: una `InstancedMesh` por material y lado. Las estroboscópicas de las puntas están sobre el eje de giro, así que pasan a la celosía en un solo conjunto de puntos. Selene: 262 → 226 llamadas.
3. **Esferas por tamaño en pantalla.** Planetas, lunas, atmósferas y estrellas eligen entre 16, 32, 64, 112 y 160 segmentos: el más chico cuyo error de silueta, r·(1 − cos π/N), queda por debajo de 0,25 px. Las geometrías se comparten en caché. Un planeta de pocos píxeles pasa de 25 600 triángulos a ≈ 500.
4. **Sombras y entorno cuando cambian.** El mapa de sombras se rehace si cambia su firma: la dirección del sol en el marco de la nave (tolerancia ≈ 0,03°), el encuadre, o la pose de una pieza que proyecta sombra (1 mm, ≈ 0,2°). La comparación es contra el último mapa, así que los movimientos lentos, como la antena que sigue a casa, se acumulan. Hay un repaso cada 60 cuadros. Antes se rehacía cada 2 cuadros afuera y cada 4 en la cabina. El mapa de entorno (6 caras de toda la escena) se rehace si la nave se movió más del 0,3 % de la distancia al cuerpo más cercano (o 20 m), si el sol giró más de 0,5° o al cambiar de sistema; si no, cada 30 s (antes, cada 2,5 s). Llamadas: Umbral por fuera 258 → 208, en cabina 247 → 210.
5. **Pendiente de la Luna precalculada.** Al cargar la elevación se calcula un mapa de pendientes (este y norte, con 1/cos(lat), en 8 bits hasta ±0,5). El sombreador lo lee una vez en vez de leer cuatro veces la elevación: de cerca son 16 lecturas de textura menos por píxel. La imagen difiere en 0,9/255 de media.

* **Fusión de geometría estática por material** (`merge.ts`): exterior de la nave (406 → 51 mallas), cabina (231 → 117: quedan aparte todos los controles, pantallas, lámparas y partes animadas que referencia el modelo) y estación (≈ 47 llamadas).
* **Llamadas de dibujo por cuadro** (medidas con `renderer.info`):

  | Escena | Antes | Después |
  |---|---|---|
  | Cabina | 566 | 135 |
  | Exterior cercano | 313 | 127 |
  | Acoplada, cabina | 417 | 224 |
  | Acoplada, exterior | 316 | 174 |

* **Espejos de reflejo de la cabina:** el parabrisas se renueva cada 2 cuadros y los laterales cada 4, intercalados (≈ 1 reflejo por cuadro), y las piezas de menos de 3 cm no se reflejan.
* **Sombras:** se recalculan cada 2 cuadros si la nave no gira, y siempre que cambia el encuadre de la sombra. La estación recibe sombras pero no las proyecta.
* **Interior visto desde afuera:** omite las piezas de menos de 10 cm, que detrás del vidrio tintado no se distinguen.

**Segunda ronda (medida con consultas de temporizador de GPU en una Intel Iris Xe integrada).** Antes de tocar nada se midió dónde se iba el tiempo. La simulación y la cabina cuestan menos de 2 ms; casi todo era GPU, y no por los píxeles: con la resolución al mínimo la cabina seguía costando ~6 ms.

* **Pantallas de la cabina** (lo más caro): redibujar las once pantallas y subir sus texturas con mipmaps costaba ~7 ms de GPU por cuadro, también en la vista exterior.
  * Sólo se actualizan las que están en el cuadro, y ninguna con la cámara exterior a más de 25 m.
  * Los paneles táctiles y los anunciadores llevan una firma barata de su contenido: si no cambió, ni se redibujan ni se suben.
  * Las pantallas de datos se renuevan a 5–8 Hz, como la aviónica real.
* **Luces:** cada luz puntual se evalúa en cada píxel de cada material.
  * Cabina: de 10 a 4. Se fusionaron los focos con las luces de cortesía y los tres resplandores de pantalla en uno; las luces de alarma y del campo de pliegue sólo existen mientras están encendidas.
  * Exterior: de 5 a 3. Las dos estroboscópicas comparten una luz que salta a la que destella, y la de la pluma sólo existe con el motor encendido.
  * Los focos del puerto de la estación se encienden a menos de 400 m.
* **Geometría fusionada con índices:** desindexar todo triplicaba los vértices a transformar. Ahora las primitivas conservan sus vértices compartidos y las que no tienen índice reciben uno trivial. La cabina pasó de 217 000 a 112 000 vértices.
* **Interior visto desde afuera:** se dibuja dentro del rectángulo de pantalla que ocupan los vidrios (tijera). Con la profundidad logarítmica el esténcil no descarta antes de sombrear; la tijera sí.
* **Costos fijos por cuadro:**
  * Espejos del parabrisas a 768×384 cada 3 cuadros, y laterales a 384² cada 6.
  * Sombras de la cabina cada 4 cuadros si la nave no gira, porque el sol no se mueve respecto de ella.
  * Rótulos del HUD a lo sumo ~12 veces por segundo, con anchos en pasos de 128 px que no recrean la textura.
* **Lámparas de la estación:** las 28 son puntos (bombilla y halo) de un conjunto por pieza móvil: 7 llamadas de dibujo en vez de 56.
* **Resultado** (GPU por cuadro, búfer de 765×862; la placa integrada cambia de frecuencia y los valores oscilan):

  | Escena | Antes | Después |
  |---|---|---|
  | Cabina | ≈ 19 ms | ≈ 10–12 ms |
  | Exterior cercano | ≈ 12,5 ms | ≈ 4,5–5 ms |
  | Cabina a 160 m de la estación | ≈ 27 ms | ≈ 12–14 ms |
  | Acoplada, cabina | ≈ 32 ms | ≈ 14–16 ms |
  | Acoplada, exterior | ≈ 12 ms | ≈ 5,5 ms |

**Tercera ronda: los planetas** (con el mismo detalle). Con un planeta o una luna llenando la pantalla, su sombreador era lo más caro del juego: 17–32 ms de GPU en la placa integrada.

* **Profundidad logarítmica en el vértice:** la superficie del planeta no escribe `gl_FragDepth`, así que la GPU puede descartar por profundidad antes de sombrear. La esfera está muy subdividida y lejos de todo lo demás, así que interpolar el logaritmo no se nota; la atmósfera sigue escribiendo la profundidad en el fragmento, con el mismo valor.
* **Prepasada de profundidad de la cabina:**
  * Antes de la pasada exterior se escriben sólo las piezas opacas de la cabina, y lo que tapan el tablero y los parantes no se sombrea. Después se limpia la profundidad y la cabina se dibuja como siempre, así que la imagen no cambia.
  * No tapan en esta pasada lo transparente, lo que usa recorte alfa, los puntos y lo que tiene `onBeforeRender` (espejos y pantallas no vuelven a dibujar su textura).
  * Sólo corre con un cuerpo de más de 150 px en pantalla y cuesta ≈ 0,25 ms. Ahorra 4–5,5 ms con el planeta detrás del tablero.
* **Trabajo que no se ve:**
  * El lado nocturno sin luz de relleno no calcula su superficie (más allá de la franja de crepúsculo).
  * Las celdas de cráter se descartan con la sola componente del hash que decide si hay cráter, y fuera de su eyecta.
  * El remolino de cada tormenta y los festones sólo se calculan cerca de donde aportan, y el ruido de casquetes sólo en los mundos que tienen casquetes.
  * Las *lineae* se descartan lejos de su arco antes de evaluar la ondulación.
  * Salvo el lado nocturno, son cortes exactos: el resultado es idéntico.
* **Resultado** (GPU por cuadro, comparaciones intercaladas):

  | Escena | Antes | Después |
  |---|---|---|
  | Ceniza de cerca (1,4 R) | ≈ 32 ms | ≈ 17–18 ms |
  | Ceniza a 3 R | ≈ 27 ms | ≈ 20 ms |
  | Bruma a 3 R | ≈ 19 ms | ≈ 13 ms |

  El resto es el ruido del relieve, que se ve en pantalla: bajar más costaría detalle.

* **Resolución dinámica** (Ajustes → Gráficos, activa por omisión): escala adicional sobre la resolución elegida, para sostener 60 cuadros por segundo o el límite elegido. Baja como mucho hasta la «Resolución mínima», configurable entre 50 % (por omisión) y 100 % (no baja nunca): quien prefiera nitidez a cuadros la sube.
  * La señal es el intervalo real entre cuadros. El tiempo de GPU sirve sólo para confirmar que la GPU es la causa: una placa integrada ociosa baja su frecuencia y el mismo cuadro «tarda» más.
  * Baja en proporción a lo que falta (raíz del cociente, a lo sumo 20 % por paso). Si después los cuadros no mejoran al menos 7 %, el cuello era otro (CPU, compositor): vuelve a la anterior y no baja por 20 s.
  * Con los cuadros a tiempo prueba +5 % cada 1,5 s; tras una bajada espera 8 s.
  * Una escala que se probó y no se sostuvo no se reintenta por 30 s, y el doble cada vez (hasta 4 min): la resolución no sube y baja sin parar.
  * **Sin redimensionar el lienzo** (`PERF.viewportScale`). Redimensionarlo reasigna el búfer del navegador (con MSAA y esténcil), y cada cambio de escala costaba de 130 a 200 ms: un tirón cada vez que el regulador subía o bajaba. Ahora el lienzo queda a tamaño completo:
    * la imagen se dibuja en un rectángulo reducido abajo a la izquierda del búfer (viewport);
    * al final se copia esa zona a una textura (con MSAA, el navegador la resuelve al leerla) y se estira a toda la pantalla con un cuadro y filtro bilineal, como antes estiraba el navegador al lienzo chico;
    * los colores ya están mapeados, así que se copian tal cual; a 100 % no se copia nada.

    Lo que convierte medidas en píxeles usa la escala efectiva: el tamaño de las estrellas y partículas, el alto en px de la cabina, el recorte del vidrio visto desde afuera, y las lámparas de la estación y el halo del anillo (que leen el viewport actual). Medido con cambios de escala seguidos: el cuadro del cambio pasó de 129–185 ms a 8–28 ms, lo mismo que un cuadro normal, y la imagen es la misma.
  * Estrellas y partículas se dimensionan con la resolución efectiva. El contador de rendimiento muestra la escala cuando es menor que 100 %.

**Cuarta ronda: simulación, compilación de sombreadores y cabina** (cinco mejoras medidas en la Intel Iris Xe, sin cambiar la física ni la imagen).

1. **CPU de la simulación.** Un perfil en órbita de Europa a ×1000 mostró que el 38 % se iba en calcular el estado de todos los cuerpos del sistema en cada evaluación del integrador, y el 24 % en elegir el cuerpo de referencia propagando pistas del modelo con su covarianza.
   * **Estados por cuerpo** (`StarSystem.stateOf`): cada cuerpo se calcula recién cuando se pide, con sus ancestros y las mismas operaciones. La gravedad pide unos 30 cuerpos con masa; el Sol tiene 63 contando las estaciones.
   * **Estaciones al alcance:** el integrador sólo considera las estaciones libres que pueden quedar a menos de `STATION_FADE` durante el arco. La cota es física: v_rel·Δt + ½·60 m/s²·Δt². Las demás aportaban exactamente cero.
   * **`predictRV`:** posición y velocidad del modelo sin la covarianza (una propagación en lugar de siete). La usan la referencia y las esferas de influencia, que no miran la σ.
   * **Rotación perifocal cacheada** por objeto de elementos, rehecha si cambia un ángulo.
   * Resultado, comprobado bit a bit contra el código anterior en cinco escenas (Europa ×1000, Marte ×10000, Selene ×1000, Umbral y el acople del piloto IA en Marte) y con `tests/perfEquivalence.test.ts`:

     | Escena (ms de simulación por cuadro) | Antes | Después |
     |---|---|---|
     | Órbita de Europa ×1000 | 3,4 | 0,94 |
     | Órbita de Marte ×10000 | 4,0 | 1,08 |
     | Órbita de la Tierra ×1 | 0,96 | 0,44 |
     | Selene acoplada ×1000 | 1,0 | 0,42 |

2. **Compilación de sombreadores.** La precarga en Umbral tardaba 93 s en frío: se compilan unos 400 programas, y el de planeta rocoso cuesta 15–19 s en D3D11. La caché de programas de Chrome es por código fuente (una fuente repetida enlaza en 15 ms), pero three.js inserta el nombre del material en el código (`#define SHADER_NAME`). Con un nombre por cuerpo (`planeta ceniza`, `planeta ascua`…), cada planeta y cada luna compilaba su propio programa idéntico.
   * Ahora el nombre es común por variante (`planeta`, `atmósfera`, `anillos`) y el cuerpo queda en `userData.body`.
   * Precarga en Umbral: 93 → 77 s en frío y 78 → 62 s en caliente.
   * En el juego, al llegar a Marte, el primer cuadro pasaba de 45 s a 25 s, y la primera vista de Titán de 4,8 s a 0,24 s.
   * **Probado y descartado:**
     * Bucles con límite dinámico: la misma compilación (14,6 contra 15 s). El costo no está en desenrollarlos.
     * Compilar en segundo plano en la pantalla de inicio: sin dibujar no cambia el fondo, pero el estado de la cabina encendida no se puede reproducir sin que se vea. Se compilaban ≈ 60 programas que la precarga no usaba, y sólo mejoraba si el jugador esperaba más de un minuto y medio.
3. **Cabina: color de las pantallas sin bloquear.** La luz que cada pantalla derrama sobre la cabina sale de su color medio, muestreado cada 0,2 s. `drawImage` del canvas de la pantalla (acelerado en la GPU) sobre uno de CPU bajaba la pantalla entera y bloqueaba el cuadro: era el 58 % del JavaScript de la cabina y dejaba tirones de 0,4–0,9 s.
   * Ahora la reducción a 8×4 la hace `createImageBitmap` de forma asincrónica. Los colores son los mismos en las once pantallas (diferencia 0,0000) y llegan uno o dos cuadros después, dentro del suavizado.
   * Comparado en la misma sesión: el peor cuadro baja de 600–880 ms a 210–310 ms y el tiempo total queda igual o un 5–24 % menor. La mediana sube porque el trabajo de la GPU ya no se acumula hasta el tirón.
4. **Sombreador de planeta sólido por tipo de mundo.** Era un único sombreador con todas las ramas: hielo con lineae, mapas reales, océanos, lava, casquetes y nubes. D3D copia el ruido de cada rama aunque su condición sea falsa, y quitar sólo el ruido bajaba la compilación de ≈ 30 a 4 s (medido programa por programa en Chrome sin ventana, donde los tiempos son mayores que en la ventana).
   * Ahora cada rama está entre `#ifdef` (`ICE`, `MAPS`, `OCEAN`, `GLOW`, `CAPS`, `CLOUDS`) y `buildPlanet` define sólo las que el cuerpo usa. Adentro quedan las mismas condiciones sobre los mismos uniformes fijos, así que la imagen no cambia. Los cuerpos con las mismas ramas comparten el programa.
   * Compilación: un rocoso sin ninguna rama pasa de ≈ 29 a ≈ 6 s.
   * Precarga en Umbral: 77 → 68 s en frío y 62 → 48 s en caliente. Primera vista de Marte: 25,5 → 18,7 s.
   * Imagen: comparada contra el sombreador completo en 16 cuerpos (Sol y procedurales, una combinación de ramas de cada tipo), de lejos, a media distancia, de cerca y al ras. Sale idéntica salvo unos pocos píxeles con 1/255 de diferencia, el redondeo de otro código compilado.
   * GPU por cuadro, con el planeta a pantalla completa: igual o hasta un 3 % menos.
   * **Probado y descartado:** las siete escalas de cráteres por una sola llamada, dentro de un bucle de largo uniforme. Bajaba otros 6 s de compilación, pero cada cuadro salía un 2–9 % más lento en la GPU, porque se pierden las constantes de cada escala. Los bucles internos de cráteres, rayos y lineae con límite dinámico no cambian la compilación.
5. **Luces de evento sin congelamientos.** La alarma maestra y el campo de pliegue en la cabina, y el chorro y la tobera caliente en la nave, sólo existen mientras están encendidos: apagados no cuestan nada por píxel. Pero cambian el número de luces, y three.js arma otro programa para cada material que alcanzan. Tras la precarga completa:
   * La primera alarma congelaba la cabina 15,7 s (68 programas).
   * El primer encendido del motor visto desde afuera congelaba la vista 20,2 s (63 programas), y la tobera caliente pedía otra tanda.
   * Ahora `CockpitScene.warmEventLights` compila esas variantes en segundo plano (KHR_parallel_shader_compile) al entrar a cada vista y cada vez que su estado pide programas nuevos, a partir del fin de la precarga. Usa las mismas selecciones que `prepareView` y, en la cabina, también la de los reflejos del parabrisas, que van a un destino lineal.
   * Las luces se encienden sólo durante `compile()`, que es sincrónico, y nunca se dibuja con ellas: la imagen y el costo del cuadro no cambian.
   * Lo que cuesta del lado del navegador (armar y traducir cada sombreador, ≈ 15–100 ms cada uno en el hilo de la GPU de Chrome) se reparte en pedazos de hasta 2 programas o 5 ms por cuadro.
   * Resultado: la alarma tarda 0,23–0,25 s, contra cuadros de la cabina de ≈ 0,13 s en Chrome sin ventana. El chorro tarda 0,18–0,21 s y chorro más tobera 0,13–0,16 s.
   * Mientras compila de fondo en el exterior, la mediana del cuadro queda igual (24–31 ms), el 5 % más lento llega a 130–190 ms y el peor a ≈ 0,5–0,6 s. La precarga sigue en 412 programas y el mismo tiempo.
   * **Probado y descartado:**
     * Las luces siempre presentes con intensidad 0: en la cabina sumaban ≈ 9 % al cuadro (88 → 96 ms). En el exterior no cambiaban el cuadro, pero agrandaban cada programa y la precarga pasaba de 68 a 98 s, sumada la variante de la alarma.
     * Preparar la variante de la alarma en la precarga: ≈ 19 s más de carga.
     * Compilar justo antes de cada pasada real: concentra la traducción en un cuadro (5–8 s por tanda).
     * Lanzar en paralelo las tandas de `prepareView`: la carga no baja (66 contra 68 s) y aparecían programas de más. Chrome ya compila con todo el paralelismo que tiene.
6. **Ingreso: compilar mientras se hace lo demás.** Con un perfil de CPU y la espera de cada programa, la precarga hacía en fila: recursos (2 s), campo de estrellas en el hilo principal (4,4–5,2 s), texturas (2,3–2,6 s), compilación de la capa 0 (9,6 s; 12,5 la primera vez) y el tablero (2,4 s; 9,7 la primera vez). Casi toda la compilación era el sombreador de planeta rocoso: Ceniza 6–7,5 s y Ascua 5 s, aunque Ascua desde Umbral es un punto de 3 px. La caché de programas de Chrome no los evita en la segunda visita.
   * **Programas pedidos de entrada** (`CockpitScene.kickCabinPrograms`): apenas está armada la escena, la precarga pide sin esperar las selecciones de la cabina, sus efectos y la variante de los espejos del parabrisas. El Reflector dibuja la capa de la cabina a un destino de coma flotante sin curva fílmica, y esa variante se compilaba sincrónica en el primer cuadro. `prepareView` encuentra después los programas armados.
   * **Campo de estrellas en un Worker** (`starField.ts`, `starField.worker.ts`): los datos salen de un módulo puro con la misma semilla, comprobado bit a bit contra el código anterior (posiciones, colores y magnitudes, desde dos sistemas y con las dos densidades). La densidad y las manchas de gran escala comparten la longitud y la latitud de cada intento del muestreo por rechazo. Al cambiar de sistema queda el campo anterior hasta que llega el nuevo, sin el tirón de 4–5 s.
   * **Variante lejana del planeta** (`#define FAR`): un cuerpo procedural de menos de 24 px cuyo programa completo no está listo se dibuja con su color medio y la misma luz, fase, atmósfera y exposición. El completo se pide en el primer cuadro del juego (no compite con la precarga) y lo reemplaza al estar listo. Ya jugando, los cuerpos chicos de un sistema nuevo tampoco traban el cuadro. Los cuerpos con mapas y la Tierra no la usan.
   * Resultado en el build de producción (Iris Xe, clic apenas aparece la presentación, corridas alternadas con la versión anterior en el mismo perfil): visitas siguientes de 19–32 s a 10–13 s, y del clic al juego de 16–29 s a 7–9 s. Algunas corridas sueltas dieron ≈ 21 s con CPU ocupada por otros procesos.
   * **Probado y descartado:** límites de bucle no constantes (un uniforme siempre 0 sumado al límite) para que el compilador de D3D no desenrolle el ruido y los cráteres: diferencia dentro del ruido de la medición.

### 10.3 Objetivo y piloto IA (`sim/aipilot.ts`)

**Elegir el objetivo.** Tab recorre los contactos del sistema del más cercano al más lejano; un clic sobre un contacto en el cielo lo elige, en la cabina o en la vista exterior (el contacto más cercano al puntero, a menos de 30 px). La consola NAV tiene la lista con tipo, estado y distancia. En modo normal el HUD muestra todos los contactos como rombos tenues con su nombre; el modo técnico agrega incertidumbre y antigüedad.

**Usabilidad de la navegación (diez olas, consola NAV y HUD).**

* **Orden por sistema:** además de «por distancia», cada luna o estación aparece debajo del cuerpo que orbita, con sangría y de adentro hacia afuera. Responde «¿qué lunas tiene Júpiter?».
* **Filtros por tipo:** Todos, Planetas, Lunas, Estaciones u Otros, con cuántos hay de cada uno. Se combinan con el buscador, y el filtro y el orden se recuerdan entre sesiones.
* **Distancia útil en la lista:** el cuerpo que se orbita muestra la altitud («alt. 4.023 km») en lugar de la distancia a su centro; una estación acoplada dice «acoplada».
* **Ir con dos clics:** dos clics seguidos en una fila eligen el objetivo y ponen en marcha «Ir al objetivo». La fila se reescribe con el primer clic, así que no se usa el doble clic del navegador sino dos clics en la misma fila en menos de 0,45 s. En el buscador, Mayús+Enter elige el primero y va.
* **Ficha del objetivo** (`nav/tripEstimate.ts`):
  * qué es y qué orbita, su radio, la distancia (también sobre la superficie y en tiempo de luz), la velocidad relativa, si se acerca o se aleja, y la incertidumbre;
  * una **estimación de viaje**: transferencia de Hohmann alrededor del ancestro común de la nave y del objetivo, con el escape del cuerpo de partida desde la órbita actual (efecto Oberth) y la captura en órbita baja del de llegada, o igualar velocidad si es una estación;
  * la **próxima ventana**, según la fase que tiene que adelantarse el objetivo durante la transferencia;
  * el **Δv disponible** (90 % del LH₂ con la masa actual), en rojo si no alcanza.

  Supone órbitas circulares y coplanares; el piloto IA calcula la trayectoria real. Desde una órbita terrestre de 4.000 km da, para la Luna, 3,2 km/s y 5 d 8 h con la ventana en 1 h 11 min, y el piloto IA programó después un encendido de 2.456 m/s en 1 h 17 min (la ficha estimaba 2,45 km/s). Para Marte da 5,2 km/s y 254 días, más de lo que hay a bordo, y el piloto IA también rechaza el viaje.
* **Progreso del piloto IA:** las fases de la orden como etiquetas (hechas ✓, en curso resaltada, por venir), una barra con la fracción del camino recorrido desde que empezó y la distancia, el ETA y hasta qué hito.
* **Mapa con clic y encuadre:**
  * un clic sobre un cuerpo del mapa lo elige como objetivo;
  * el centro alterna entre la referencia, la nave y el objetivo;
  * «Encuadrar nave y objetivo» pone a los dos en pantalla con la escala justa.
* **Mapa legible:**
  * los rótulos se ponen por prioridad (objetivo, referencia, estrella, planetas, estaciones, lunas) y se omiten los que se encimarían;
  * el objetivo lleva un anillo y una línea punteada desde la nave con la distancia, y si queda fuera del mapa una flecha en el borde con su nombre;
  * la trayectoria prevista se dibuja relativa al cuerpo de referencia, y se omiten los «máximos acercamientos» que no dicen nada (el periastro de una órbita casi circular, el paso lejos de un planeta).
* **Planificador de maniobras:** pasos de ±10 y ±100 m/s junto a cada componente de Δv, y el Δv total frente al disponible, con una barra que se pone roja si no alcanza el LH₂.
* **HUD con el objetivo fuera de campo:** junto al rombo del borde, una flecha hacia dónde girar, el nombre, el ángulo con la proa y la distancia («↖ Luna · 167° · 401.890 km»).

**Salto de tiempo hasta la ventana** (`Simulation.timeSkip`, `sim/timeskip.ts`). Con las órbitas reales, la ventana de lanzamiento puede quedar lejos. Desde Selene, la ruta a Marte por el perigeo terrestre sale dentro de 1,7 años y la de Venus dentro de 2,3. A ×100 000 eso son 9 minutos reales, y la simulación completa no puede ir mucho más rápido: cuesta 0,22 ms por paso de 300 s y, con toda la CPU, avanza ≈ 4·10⁵ s por segundo. Por eso la espera se salta:

* **Esperar en la estación.** «Ir al objetivo» hacia un planeta o una luna estando acoplada (con el desacople automático) calcula la ventana sin desacoplar: la órbita de la estación es la de la nave. Si la ventana está lejos, el piloto IA la espera acoplado y desacopla 2 días antes (`DOCK_LEAD`); si no, desacopla enseguida, como antes. Es lo coherente con el soporte vital: la nave lleva suministros para 140 días, y acoplada la estación los repone y la tripulación vive en sus módulos blindados (la cuarta parte de la dosis, como en el refugio de tormentas).
* **Qué se salta** (`skipTarget`):
  * el final de la espera de la ventana (acoplada, hasta el desacople);
  * en el **crucero** de una transferencia, hasta la próxima corrección de trayectoria o, después de la última, hasta 3 días antes de la llegada (`cruiseUntil` del orbitador);
  * una hora antes de un encendido programado para dentro de mucho.

  Cada salto se ofrece en la consola NAV («⏩ Saltar 1,69 años») y con Mayús + . cuando la espera supera 6 h. Sin piloto IA, la ficha del objetivo ofrece saltar hasta poco antes de la ventana de Hohmann (hasta 30 días antes, porque la ventana real se abre antes o después según las órbitas).
* **Cómo se salta** (aproximación declarada):
  1. El salto va por tramos de hasta 30 días, para que en un crucero los consumos sigan la distancia al Sol. En cada tramo se simulan enteras 6 h (o la décima parte del tramo) y se miden los consumos que se acumulan: ebullición del LH₂, hidracina, suministros, dosis y reloj propio.
  2. El resto del tramo avanza la trayectoria y los consumos de la muestra se extrapolan. La actitud queda en la que pide el asistente a la hora nueva o, sin asistente, sigue su giro libre con el gradiente gravitatorio (§3.2). La trayectoria:
     * acoplada, la nave sigue a la estación;
     * alrededor de un planeta o una luna, la órbita cerrada va sobre rieles keplerianos, sin las mareas de los demás cuerpos (integrarla años con pasos de minutos costaría segundos);
     * alrededor de la estrella, en el crucero entre planetas, la trayectoria se integra con toda la gravedad, igual que en la simulación pero con pasos de hasta un día. Sobre rieles se perdía el tirón del planeta recién dejado, que más allá de su esfera todavía suma ≈ μ/(v·r): la primera corrección hacia Marte pasaba de 54 a 144 m/s.

     Si la trayectoria entra en la esfera de otro cuerpo (o sale de la propia), el salto se corta poco antes y lo avisa, para que eso se simule entero.
  3. Temperaturas y energía quedan en el equilibrio de la muestra.
  4. Al final, una fijación de posición, como la que haría la tripulación durante la espera.

  El salto de 1,7 años tarda ≈ 0,1 s. La misión completa de Selene a Marte (1.020 días: espera, salida por el perigeo terrestre, crucero de 395 días con tres correcciones y captura) sale en ≈ 8 s con 7 u 8 saltos. Las correcciones son las mismas que sin saltar el crucero: 53,7 m/s en ambos casos y 68,0 contra 67,1 m/s.
* **Cuándo no se puede:** pliegue activo, pilotaje manual o RCS, la nave tumbando sin asistente de actitud a más de 0,5 °/s o con un asistente que todavía no convergió, un encendido antes del final, acople en curso, una observación, el remolcador o el dron afuera, o una órbita abierta, que roza la superficie o llega al borde de la esfera de influencia. Tampoco si deja a la tripulación más de 50 días sin suministros, esperando en órbita y no acoplada (a los 60 no sobrevive). Si los suministros no alcanzan para toda la espera pero no se llega a eso, el salto se hace y lo avisa. También avisa si la dosis supera el límite de misión. Desde Selene, la espera a Marte suma 184 mSv y la de Venus 250.
* **Verificado** (`tests/timeskip.test.ts`):
  * de Selene a Marte y a Venus, el piloto IA espera acoplado, el salto llega al desacople, la estación mantuvo los suministros, el LH₂ no cambia y en los días siguientes el piloto IA desacopla y arma la salida de la Luna hacia el perigeo terrestre;
  * la misión completa de Selene a Marte, saltando todo lo que se ofrece, termina en órbita de Marte y la primera corrección no pasa de 80 m/s.

**Qué viajes puede hacer la Golondrina dentro de un sistema** (matriz de 185 pares entre planetas y lunas del Sistema Solar, desde la órbita estándar de cada uno). El piloto IA calcula cada viaje con la física del juego y lo acepta sólo si alcanza. Los límites son de la nave, no del planificador:

* **Δv: 4,1 km/s** (30 t de LH₂, con 10 % de reserva). Alcanza para la Luna desde la Tierra, para la ruta de la Luna a Marte por el perigeo terrestre, de Marte a la Tierra, entre lunas vecinas de Júpiter, Saturno y Urano, y de una luna a su planeta. No alcanza para Mercurio (12 a 28 km/s), para ir de planetas interiores a exteriores o al revés (7 a 19 km/s), ni para ir de la órbita estándar de un gigante a sus lunas: desde 3 radios de Júpiter, Ganimedes pide 12 km/s.
* **El pliegue no reemplaza al motor dentro de un sistema:** une puntos del mismo nivel de potencial, y desde la órbita de un planeta ese nivel casi nunca pasa cerca de otro. Funciona entre algunos gigantes (de Urano o Neptuno a Saturno). Ida y vuelta por otra estrella, se vuelve al mismo nivel. El consejo anterior del piloto IA, «saltar desde otro sistema eligiendo Salir cerca de ese planeta», era falso y se quitó.
* **Ebullición del LH₂ cerca del Sol** (`tankBoilRate`). El tanque recibe 350 W más 1,6 W por cada W/m² de luz solar, y el criocooler extrae 3,2 kW. A la distancia de la Tierra no hierve nada; en Venus, ≈ 250 kg/día al sol (≈ 80 kg/día en su órbita, con la sombra del planeta). Antes, el piloto IA no lo contaba: de Selene a Venus perdía 13,6 t en el crucero y llegaba sin LH₂ para frenar, repitiendo «Sin LH₂». Ahora:
  * la ventana se elige con el balance de LH₂ completo (`fuelPlan`): lo que hierve esperando, el encendido de salida, lo que hierve en el crucero (la luz crece con 1/r²) y la captura;
  * si no alcanza, lo dice con números. De la Luna a Venus: «hierven ≈ 15 t en el crucero de 166 días». En órbita de Venus: «a la ventana, en 2,4 años, quedarían 0 t»;
  * sin LH₂, se desconecta y lo dice una vez;
  * al llegar a una órbita donde el LH₂ hierve, avisa cuánto queda y por cuánto tiempo.
* **Captura elíptica con periastro bajo.** Si la circular (o la elíptica a la altura estándar) no alcanza, el frenado se hace en un periastro de 1,1 radios + 300 km, donde rinde más (efecto Oberth), con el apoastro lejos. Venus → Tierra bajó de 4,2 a 3,2 km/s de Δv, aunque la ebullición en Venus lo impide igual. Ío → Ganimedes bajó de 4,5 a 4,2 km/s.
* **El rechazo se ve.** Antes «Ir al objetivo» parecía no responder: el motivo quedaba sólo en la bitácora. Ahora la consola NAV muestra «EL PILOTO IA NO PUEDE» con el motivo (90 s, mientras el objetivo sea el mismo) y el HUD lo muestra 15 s. La ficha del objetivo anticipa el veredicto: «alcanza», «al límite», o «no alcanza» con lo que falta o con el LH₂ que herviría. Usa la transferencia ideal con un 15 % de margen, porque la ventana real suele costar más.
* **Verificado:** `tests/boiloff.test.ts` (ebullición a 1 UA y en Venus, rechazo de Selene → Venus por el crucero y de Venus → Tierra por la espera).

**Más rutas: sombra del tanque, aerofrenado y asistencias gravitatorias** (las tres se pueden apagar en Ajustes → Juego, y vienen encendidas).

* **Sombra del tanque** (`tankSunExposure`, actitud `sombra`, tecla U, tecla SOMBRA LH₂ del tablero y botón en Sistemas).
  * **Modelo.** La luz que absorbe el tanque depende de la actitud: es el área proyectada del cilindro (3,1 m de radio, 12,7 m de largo), con el domo de punta parcialmente tapado por el módulo habitable (proa al Sol) o por el escudo del reactor (popa al Sol). De costado entra el 100 % (el modelo anterior); con la popa al Sol, ≈ 22 %; a 10° de error, ≈ 39 %. La telemetría muestra la exposición y los kg/día que hierven, y cuántos herviría con la sombra.
  * **Piloto IA.** En las esperas y los cruceros (y al terminar un encendido) pone la popa al Sol, y planifica la ebullición con esa exposición (≈ 25 %, con el error de apuntado del asistente). Acoplada no puede elegir la actitud: planifica como de costado. Si al llegar a una órbita el LH₂ herviría de costado, deja la nave en sombra y lo avisa.
  * **Resultado.** En Venus el criocooler da abasto (1,25 kW contra 3,2 kW): Selene → Venus llega a la órbita de Venus con 7 t de LH₂, y Venus → Tierra también llega. Antes, las dos se rechazaban por ebullición. En Mercurio, en el perihelio, sigue hirviendo.
  * **Dos errores encontrados al probarlo.** Durante un salto de tiempo el asistente usaba la dirección al Sol de antes del salto (semanas atrás, decenas de grados corrida), y el tanque quedaba de costado. Además, el salto extrapolaba como ebullición el LH₂ de un encendido que cayera en la muestra simulada (una maniobra del aerofrenado vaciaba el tanque). Ahora la dirección al Sol se recalcula en cada paso y del LH₂ sólo se extrapola la ebullición.
* **Aerofrenado** (`universe/atmosphere.ts`, `sim/aerobrake.ts`).
  * **Atmósferas.** La alta atmósfera es exponencial a partir de una altitud de referencia, con valores medios de la franja donde se aerofrena (VIRA, MSIS, Mars-GRAM; Titán según Cassini): Venus, Tierra, Marte, los cuatro gigantes (desde 1 bar) y Titán. Las del escenario salen de la presión y la altura de escala (ρ = p/(g·H)). El techo es la altitud con ρ = 10⁻¹¹ kg/m³ (≈ 170 km en la Tierra, Venus y Marte).
  * **Simulación.** La simulación integra el arrastre respecto del centro del cuerpo, con Cd·A = 330 m², las alas de radiadores de frente. El calor es q = ½ρv³: desde 0,5 W/cm² hay alarma, desde 1 W/cm² se dañan los radiadores, y a 10 W/cm² o 3 kPa la nave se desintegra. No tiene escudo térmico, así que una aerocaptura de una sola pasada (cientos de W/cm²) le está vedada.
  * **Plan** (`aeroPlan`). La captura deja una órbita alargada por encima de la atmósfera. Se elige el apoastro más alto que se aerofrena en ≤ 120 días hasta una órbita circular baja (10 % del radio o 200 km, y 100 km sobre el techo). Cada pasada quita Δv = ρp·vp·√(2π·rp·H·(1+e)/e)/(2β), y el piloto IA lo usa sólo si ahorra ≥ 100 m/s frente a la captura circular de siempre. No se usa si la nave ya está en órbita del objetivo, ni en planetas con anillos.
  * **Campaña.**
    * En el apoastro baja el periastro al corredor de 0,25 W/cm² por pasada (≈ 100 km en Marte).
    * Lo vuelve a ajustar en el apoastro cuando las pasadas pierden efecto, o lo sube de inmediato si el calor previsto es peligroso.
    * Al llegar el apoastro a la meta, sube el periastro fuera de la atmósfera: la órbita queda circular.
    * Decide con navegación relativa al planeta (`relFix`, altimetría radar y Doppler, ±150 m). El rastreador estelar da la posición absoluta a 1 µrad de la distancia al Sol (≈ 230 km en Marte), y eso no sirve para un corredor de pocos km.
  * **Salto de tiempo.** Las pasadas van sobre rieles: entre periastros, Kepler, y en cada uno el Δv del modelo. El salto se corta un poco antes del final, porque una órbita casi circular dentro de la atmósfera cae en pocas vueltas. La alarma del altímetro se calla durante las pasadas.
  * **Resultado.** En Marte, de Selene: captura a 359 × 4.593 km y ≈ 600 pasadas en ≈ 63 días, hasta una órbita circular de ≈ 400 km. Ahorra ≈ 360 m/s frente a frenar con el motor hasta la órbita estándar. En Titán, ≈ 200 m/s en 15 días. En la Tierra y Venus no conviene: con 50 t (β ≈ 150 kg/m², contra ≈ 30 de MRO) serían años de pasadas. En los gigantes tampoco hay plan.
  * **Otro error encontrado.** El entorno (sombra, infrarrojo del planeta) se calculaba con la nave ya movida y los cuerpos en la hora anterior. Con pasos de 300 s, a 100 km de Marte la nave quedaba «dentro» del planeta, el infrarrojo se disparaba y la cabina pasaba de 370 K. Ahora todo se calcula a la misma hora.
* **Asistencias gravitatorias** (`sim/flyby.ts`).
  * **Planificación.** Si el viaje directo no alcanza (de planeta a planeta, de luna a luna, o de una luna a otro planeta por el perigeo), el piloto IA busca una ruta con un sobrevuelo: de otro hijo del mismo padre, o del propio cuerpo de salida tras una o dos vueltas (vuelta resonante, la ruta de Juno). Usa la formulación MGA-1DSM de los problemas de referencia de la ESA:
    * el exceso de salida es libre;
    * una maniobra en el espacio profundo lleva la nave por un arco de Lambert hasta el cuerpo del sobrevuelo;
    * el sobrevuelo puede ser propulsado (encendido en el periastro por la diferencia de módulo de v∞), con el periastro ≥ 1,1 radios + 300 km y por encima de la atmósfera y de los anillos.
  * **Búsqueda.** Evolución diferencial determinista con siete variables, sembrada con una grilla de sobrevuelos sin maniobra y con efemérides tabuladas e interpoladas. Cuenta la ebullición. Tarda ≈ 1 s entre lunas y ≈ 3 s entre planetas, una vez por plan. Para que fuera viable, el arco de Lambert pasó de muestrear 600 puntos a bisecar directo (mismo resultado, de 120 µs a 13 µs por arco), y eso también acelera las ventanas de siempre.
  * **Ejecución.**
    * La salida apunta al punto de la maniobra. Si la hora de salida se corre para alinear el perigeo con la Luna, el exceso se recalcula.
    * Una corrección temprana lleva la nave a ese punto. Ahí, la maniobra se replanifica desde el estado real (`replanFlyby`: se vuelven a elegir la hora del sobrevuelo y la de llegada).
    * Las correcciones apuntan al parámetro de impacto que gira la velocidad hacia el destino. Dentro de la esfera del cuerpo, si el periastro quedó corrido se corrige, y se hace el encendido del periastro.
    * Después del sobrevuelo, la primera corrección elige la hora de llegada más barata.
    * La consola muestra la fase «Asistencia» en su lugar del camino.
  * **Resultado.** Selene → Júpiter era imposible (por el perigeo terrestre pedía 4,6 km/s contra 4,1). Ahora sale con una vuelta resonante por la Tierra: 1,3 km/s de salida, 0,62 de maniobra a los 359 días, sobrevuelo a 1.081 km y captura de 0,7. Total ≈ 3,2 km/s más la salida de la Luna, y llega a la órbita de Júpiter con 2,8 t de LH₂ en ≈ 4,9 años. Entre lunas ahorra 0,1 a 0,9 km/s (Europa → Calisto por Ganimedes: 2,6 contra 3,4 km/s). Desde la órbita estándar de un planeta, un solo sobrevuelo casi nunca alcanza: la salida desde una órbita circular alta no aprovecha el efecto Oberth. Mercurio sigue fuera de alcance.
  * **Ficha.** Sigue siendo la estimación directa (Hohmann). Cuando dice «no alcanza», aclara que el piloto IA prueba además el perigeo bajo y las asistencias.
* **Verificado:** `tests/boiloff.test.ts` (exposición, Venus con y sin sombra), `tests/aerobrake.test.ts` (atmósferas, plan, una pasada simulada contra el modelo, desintegración a 40 km, misión entera a Marte con aerofrenado) y `tests/flyby.test.ts` (costo del sobrevuelo, Europa → Calisto por Ganimedes hasta la órbita, plan Selene → Júpiter con vuelta resonante; la misión entera se verificó aparte).

**La Albatros y los depósitos: hasta Neptuno y de vuelta.**

* **Dos naves** (`ship/config.ts`). La nave se elige al empezar. `selectShip` copia su especificación en `SHIP` y `MAIN_VE`, que lee todo el código; el modelo de nave se guarda con la partida.
  * **Golondrina (ECV-7):** exploración entre estrellas con pliegue. Soporte vital de 900 días (antes 140).
  * **Albatros (ECL-2):** larga distancia en el Sistema Solar, sin pliegue.
* **Cómo se dimensionó la Albatros** (con las efemérides reales y el piloto IA del juego).
  * **Costo ideal de un tramo**, con Lambert sobre las efemérides, la mejor salida en dos años. Se sale en el perigeo (937 km) de una órbita con el apoastro en el depósito de la Tierra (339.000 km). Se captura en una órbita de periastro bajo, con el apoastro en el depósito de Neptuno (340.000 km):

    | Vuelo | Salida | Captura | Total |
    |---|---|---|---|
    | 8 años | 7,5 km/s | 5,6 km/s | 13,1 km/s |
    | 9 años | 7,0 km/s | 4,5 km/s | 11,5 km/s |
    | 10 años | 6,6 km/s | 3,7 km/s | 10,3 km/s |
    | 12 años | 6,2 km/s | 2,7 km/s | 8,8 km/s |
    | 30 años (Hohmann) | 5,4 km/s | 1,2 km/s | 6,6 km/s |

    La vuelta cuesta lo mismo con los papeles cambiados.
  * **Lo que no entra en la cuenta ideal:**
    * bajar el periastro desde el depósito;
    * girar el plano: Neptuno–Tritón tiene una inclinación enorme;
    * las pérdidas de un encendido de ≈ 25 min;
    * las correcciones;
    * el encuentro final con el depósito.
  * **En la práctica:**
    * **Ida:** bajar el periastro costó 0,6 a 0,7 km/s y la salida 7,3 a 7,8 km/s, para un vuelo de 9 a 10 años. La captura en Neptuno costó 3,8 a 3,9 km/s y el encuentro de 0,3 a 1,4 km/s, según dónde quede Tritón.
    * **Vuelta:** bajar el periastro desde el depósito de Neptuno, girando el plano, costó 3,4 km/s, y la salida 4,2 km/s. Las correcciones sumaron 0,2 km/s, la captura en la Tierra 6,6 km/s y el encuentro 0,07 km/s.
    * Cada tramo pide entre 12 y 15 km/s.
  * **Especificación resultante:**
    * ocho motores nucleares térmicos avanzados de 300 kN, con Isp 950 s; la salida en el perigeo dura ≈ 20 min y no se pierde el efecto Oberth;
    * núcleo de 106 t en seco, con 160 t de LH₂ en el tanque central;
    * doce tanques desmontables de 40 t (4,8 t de estructura cada uno), que el motor vacía de afuera para adentro; vacíos, se sueltan de a pares desde el panel del techo;
    * ≈ 810 t cargada y ≈ 17 km/s por recarga (Δv por etapas, `fsDv`/`fsBurn`), con el 4 % del tanque central de reserva (la Golondrina guarda el 10 %);
    * cuatro tripulantes con soporte vital para 10 años.
* **Realismo de la Albatros: diez revisiones.** La nave se revisó pieza por pieza contra la física, en el modelo exterior y en la simulación:
  1. **Volúmenes.** Con LH₂ a 20 K (70,8 kg/m³) y un 3 % de vacío, 40 t piden ≈ 586 m³: cada desmontable pasa a 4,8 m de diámetro × 34 m (con 4,2 m entraban 32 t). El tanque central pasa a 9,5 m de diámetro (≈ 2.320 m³ para 160 t). La cuna crece hasta 25 m de diámetro.
  2. **Aislamiento y criorrefrigeradores.**
     * Los desmontables llevan aislamiento multicapa con tela beta blanca por fuera: la espuma de las etapas de lanzamiento no sirve para diez años en el vacío.
     * Los criorrefrigeradores (Brayton inverso, cuatro unidades en el adaptador de proa con caños de enfriamiento a lo largo del tanque central) extraen 3,5 kW a 20 K con 175 kW eléctricos (COP 0,02, ≈ 28 % de Carnot). Antes eran 9 kW con 60 kW, por encima del límite de Carnot.
     * Ahora regulan su potencia según el calor que tienen que extraer, con un piso del 15 %: a la distancia de Neptuno piden ≈ 45 kW.
     * El reactor arranca dando el 30 % de su potencia eléctrica (360 kW).
     * Los radiadores de cabina suben a ≈ 760 m² de planta: dos alas fijas de 9 × 40 m arriba y abajo del módulo de servicio, más los paneles adosados al habitáculo. Cerca de la Tierra, con su luz y su infrarrojo, la cabina queda a ≈ 19 °C; con los valores de antes llegaba a 28 °C, y sólo agrandando los criorrefrigeradores, a 43 °C.
     * La Golondrina conserva sus números (su criorrefrigerador también supera a Carnot; queda anotado).
  3. **Escudo de sombra.** Cada línea que sale del borde de un reactor rozando el escudo marca la sombra: con 6,2 m de radio cubre la cuna entera (los tanques llegan a 12,3 m del eje a 14,4 m del escudo, el RCS de popa a 13,3 m). Eso cuenta por la dosis de la tripulación y porque los neutrones calientan el LH₂. El costado del escudo es cónico y sigue esa línea: si fuera recto, la radiación lo cruzaría por la esquina de atrás. Tiene dos capas: hidruro de litio adelante y tungsteno atrás.
  4. **Inercia.** Sale de la geometría: seca, LH₂ del central y cada desmontable acoplado por separado (`SHIP.inertiaTank`). Antes era una interpolación con la masa y daba un rolido diez veces menor: los doce tanques a 9,9 m del eje dan 5,8·10⁷ kg·m² cargada, contra 1,9·10⁶ seca. Los brazos del RCS salen del modelo: 17 m de cabeceo y 12,6 m de rolido (antes 30 y 6).
  5. **RCS.** Los propulsores de 9 kN están dibujados a su escala (toberas de 40 cm de boca, con su válvula). A proa van en diagonal, sin toberas axiales que echen hidracina sobre el habitáculo o la cúpula del tanque. A popa van por fuera de los tanques, sin toberas hacia popa a los costados (el chorro daría en las alas).
  6. **Reactores.** Cada uno tiene doce actuadores de tambores de control en la tapa (como el NERVA), un cardán con trípode de empuje colgado del escudo y dos actuadores del cardán.
  7. **Alimentación.** El colector anular junta el LH₂ de los desmontables. Cuatro troncales con aislación de vacío, prevalvulas y fuelles de dilatación lo llevan por la celosía hasta un anillo de distribución detrás del escudo, y de ahí sale una línea con su válvula a cada turbobomba.
  8. **Comunicaciones.** La antena de alta ganancia pasa de 3,2 a 5 m (banda Ka): a 30 UA, con 1 kW de RF, da ≈ 1 Mbit/s a una antena de 34 m en la Tierra. Se agrega un terminal óptico de 40 cm de respaldo.
  9. **Agarres.** Cada desmontable tiene un agarre normalizado para el brazo robótico del depósito: placa, perno con leva y blanco de alineación.
     * Va hacia proa (a x = 11,5 m de la nave, entre el rótulo y la banda delantera; `TANK_GRIP_X` en `render/depot.ts`): acoplada la nave, es el extremo que da al depósito. Antes estaba a −4,5 m, unos 18 m más allá de lo que alcanzaba el brazo, que trabajaba en el aire sobre el tanque sin tocar nunca el agarre.
     * El brazo del depósito (dos plumas de 18 m; antes 16,5 m, con las que el codo quedaba casi recto) apunta al agarre calculado desde esa constante: en el contacto, la boca de la trampa del efector asienta a 3 cm de la placa y se traga el perno y la bola de leva. Mientras está tomado no hay vaivén; el leve movimiento de maniobra queda para cuando se retira entre un tanque y otro.
     * Verificado en el juego: la distancia entre la boca de la trampa y la cara de la placa da 2,7 cm en los dos tanques que atiende (15° y −15°). En la pose plegada, las plumas quedan a 0,8 m de los tanques del cargador. Captura: `node dev/shoot.mjs albatros-agarre` (con `?fase=0.785` el tanque de −15°).
  10. **Modo eléctrico.** Dos unidades Brayton de conversión (turboalternador y recuperador) van sobre el eje de la celosía. El reactor da hasta 1,2 MW eléctricos sin empuje, y el calor que sobra va por el lazo del primario a las alas de radiadores.
* **Realismo visual de la Albatros: diez revisiones.**
  1. **Tanque central:** mantas multicapa de ≈ 1,25 × 2 m, cosidas, con cierres, arrugas finas, tonos de rollo distintos y parches. Se veía negro por dos razones: el material era casi metal puro y, sobre todo, sus normales apuntaban hacia adentro, porque las secciones del casco iban de proa a popa y el casco las orienta por ese orden. Lo mismo pasaba con la unión cónica del módulo de servicio; las dos están corregidas.
  2. **Desmontables con historia:** cada uno tiene un tono de envejecimiento distinto (la tela beta amarillea con el ultravioleta), el depósito de origen en el rótulo y raspones del brazo alrededor del agarre.
  3. **Hollín:** las toberas tangenciales del RCS de proa ensucian las caras del módulo de servicio por las que soplan.
  4. **Calor:** los recipientes de los reactores están revenidos (pajizo, bronce y azul junto a la garganta), y la cara trasera del escudo tiene un halo alrededor de cada reactor.
  5. **Reflectores de trabajo:** cuatro, en el anillo exterior del cuadro de proa, apuntados a lo largo de los tanques. Se encienden acoplada (el brazo cambia tanques) o a la sombra.
  6. **Pasamanos:** amarillos, para actividad extravehicular, sobre el habitáculo y el módulo de servicio, con anillas de anclaje.
  7. **Marcas:** trébol de radiación en la cara delantera del escudo y franja de peligro en su borde. En la proa, blanco de acople (cruz blanca sobre placa negra) y tres retrorreflectores para el lidar del depósito; ninguno sobresale del plano de acople.
  8. **Radiadores:** cada panel tiene su tono (el recubrimiento cerámico blanco envejece distinto).
  9. **Detalle fino:** cables, mangueras, poleas, resortes, trabas, pasamanos y pernos se dejan de dibujar a más de 120 m, donde ocupan menos de un píxel y parpadearían.
  10. **Ojos de buey:** seis en los camarotes, en los flancos bajos del habitáculo, con luz cálida adentro que de noche se nota más.
* **Motor de pliegue de la Albatros** (R12, fiel a las reglas). La burbuja tiene que encerrar la nave con las alas de radiadores desplegadas: 94 m de punta a punta, ≈ 47,5 m de radio, contra ≈ 20,5 m de la Golondrina. Son 12 veces el volumen.
  * **Energía y potencia:** 48 GJ para formarla, 3 MW de sostén a 400 c, y calores de salida y de colapso 12 veces mayores. La nivelación (R4) escala sola con la masa (≈ 900 t).
    * `WARP` pasó a depender de la nave: `selectShip` escala lo que depende del volumen (`SHIP.warpVolume`).
    * La capacidad térmica del anillo deja de ser los 9 MJ/K de la Golondrina, fijos en el código.
  * **Acumulador:** 120 GJ, para dos formaciones (salto y aborto) más la nivelación. Carga con hasta 1 MW (≈ 36 h de vacío a lleno) y arranca al 82 %, como el de la Golondrina.
  * **Velocidad:** el reactor da ≈ 840 kW al sostén sin tocar el acumulador (el 70 % de su máximo eléctrico; antes eran 420 kW fijos), así que la Albatros viaja a ≈ 200 c. El piloto IA prueba primero las velocidades que el reactor sostiene solo; 3,2 años luz son unos seis días.
  * **Anillo:** 15,2 m de radio alrededor del cuadro del medio de la cuna, con 24 bobinas, sujeto al anillo exterior del cuadro y con diagonales a los de proa y popa. Tiene un sumidero de litio (≈ 130 K por formación y ≈ 90 K por salida, el doble que la Golondrina) y su junta brilla en la formación y el tránsito.
  * **Masa y Δv:** el anillo pesa 15 t, por eso los desmontables pasaron de 40 a 46 t (4,8 × 34 m → 5,1 × 34 m; la cuna, a 10,5 m del eje).
    * Con 30 t de anillo y los tanques de 40 t quedaban 15,2 km/s, menos de lo que hace falta para Neptuno y vuelta.
    * Ahora: ≈ 900 t cargada y 16,8 km/s.
  * **Partida:** desde cualquier lado. Desde Umbral hace la expedición de la Golondrina; desde el Sistema Solar, su viaje a Neptuno.
  * **Verificado:**
    * Salto con el piloto IA de Umbral a GJ 784, hasta la órbita de Cierzo: 200 c, 5,9 días de tránsito, anillo a 381 K como máximo y acumulador nunca debajo de 52,8 GJ.
    * Las pruebas de la Albatros, con una nueva del pliegue, y la ida y vuelta completa a Neptuno con la masa y los tanques nuevos (`STAR_LONG=1`, 30 min).
* **Liberación de los tanques desmontables** (`sim/tankRelease.ts`). Ya no se sueltan solos al vaciarse: quedan acoplados, con su estructura como masa muerta, hasta que se los suelta. También se puede soltar un par con LH₂: su propulsante se va con él.
  * **Secuencia** (≈ 45 s), como la separación real de una carga o una etapa, con piezas reutilizables (el brazo del depósito acopla tanques nuevos en los mismos puntos):
    1. cierre de las válvulas de aislamiento y purga de las líneas: el gas residual se ventea, y se ve salir por el acople de popa;
    2. desconexión de los acoples de LH₂ (de rotura seca);
    3. apertura de los cierres motorizados de las bandas en los tres cuadros;
    4. separación: los resortes de empuje los alejan a 0,4 m/s en línea recta (traslación pura) hasta despejar las puntas de los rayos (≈ 15 s), y recién después aparece el giro residual de la separación.
  * **Por dónde salen:** la cuna es abierta hacia afuera.
    * Los cuadros no tienen anillo exterior: cada tanque está entre dos rayos en voladizo, tomado por sus bandas, y sale derecho entre ellos. Los largueros exteriores unen las puntas de los rayos a lo largo y no cruzan ese camino.
    * El anillo de pliegue se mudó detrás de la cuna (12 m de radio, en x ≈ −16, entre las cúpulas de popa de los tanques y la raíz de los radiadores). Antes rodeaba la cuna y los tanques lo atravesaban al soltarse; los reflectores pasaron a las puntas de los rayos por lo mismo.
    * Lo que es de la nave se queda: los cierres motorizados (en los rayos), la mitad de la nave del acople de rotura seca y la línea al colector. Con el tanque se va su placa de traba y el muñón del acople.
    * Verificado con el modelo real: desde ≈ 2.000 puntos de la superficie de cada tanque, rayos en su dirección de salida no tocan ninguna pieza de la nave ni otro tanque.
  * **Cuerpos libres:** un tanque suelto siente la misma gravedad que la nave, pero no su empuje ni sus giros. Si la nave enciende los reactores, acelera y los tanques quedan atrás (se integra la aceleración no gravitatoria de la nave, con signo contrario); si la nave gira, ellos no.
  * **Restricciones:**
    * Siempre de a pares opuestos (los puestos 2j y 2j+1 de la cuna), así el centro de masa no se corre del eje del empuje; sin elegir, se sueltan los pares vacíos (un vacío suelto espera a su par).
    * Cada tanque guarda su puesto físico (`tankSlots`): al soltar un par del medio, los demás no cambian de lugar, y en el depósito el brazo acopla los nuevos en los puestos libres, primero el que completa un par.
    * No se puede con el motor encendido, acoplada (ahí el brazo del depósito cambia los vacíos por llenos), con el pliegue activo o con un encendido programado antes de que termine.
    * Si el motor arranca a mitad de la secuencia, se interrumpe y los cierres vuelven a trabarse. El salto de tiempo espera a que termine.
  * **Mandos:**
    * En el panel del techo, la sección de propulsión pasa a ser TANQUES DESMONTABLES en la Albatros: una lámpara por par (verde con LH₂, ámbar vacío, titila mientras se suelta), ARMAR y SOLTAR PAR bajo tapa roja.
    * Las lámparas son pulsadores: pulsar una elige ese par para soltarlo aunque esté cargado (se marca con un borde blanco y avisa cuánto LH₂ se perdería). Cambiar la elección desarma.
    * Son dos pasos, como toda separación real: armado, la tapa se levanta; queda armado 20 s.
    * Los mismos mandos están en SISTEMAS: un botón por par con su LH₂, el aviso de los vacíos acoplados y qué se soltaría.
  * **Piloto IA:** sus planes (Δv por etapas) cuentan con soltar los vacíos, así que mientras vuela los suelta de a pares, lejos de los encendidos; nunca suelta uno con LH₂ ni cambia la elección del piloto. Verificado: la ida y vuelta completa a Neptuno (`STAR_LONG=1`) pasa con el piloto IA soltando los pares vacíos. Hay un ajuste para que no lo haga; entonces la nave llega con menos Δv que el planificado.
* **Realismo de la cabina: diez revisiones** (`render/cockpit/cabinLife.ts`, `details.ts`, `model.ts`). La cabina es la misma en las dos naves:
  1. **Rotulación según la nave:** la lista de acople y el parche de la misión dicen ALBATROS ECL-2 (con su albatros, la Tierra y Neptuno) o GOLONDRINA ECV-7. La cabina se arma antes de elegir la nave y se vuelve a rotular al empezar.
  2. **Lapicera atada:** flota en ingravidez sujeta por su cordón (masa puntual con la cuerda como restricción y la pared como tope). Con el empuje se va hacia popa y queda colgando, vibra con los motores y el aire de la ventilación la hace derivar despacio. El cordón cuelga flojo hacia la aceleración aparente.
  3. **Bolsa de café con pajita:** pegada con abrojo, gira sobre su lengüeta con la aceleración y el abrojo la devuelve a su lugar.
  4. **Cinta en la boquilla de ventilación:** flamea extendida hacia el piloto mientras el soporte vital mueve aire. Sin energía o con el soporte vital caído queda floja, colgando hacia la aceleración o enrulada en ingravidez: un indicador real que usan las tripulaciones.
  5. **Picaduras de micrometeoroides en el vidrio exterior:** cráteres de 0,1 a 1 mm con su astillado y grietas cortas, que destellan a contraluz junto con el polvo.
  6. **Escarcha en los vidrios:** si la cabina baja de ≈ 13 °C (calefacción de los vidrios sin energía o falla térmica), crecen helechos de escarcha desde los bordes, despacio, y se van igual.
  7. **Dosímetro personal:** en la pared izquierda, con su pantalla de cristal líquido (pila propia), que muestra la dosis acumulada real y la tasa en µSv/h.
  8. **Instrumentos analógicos de respaldo:** presión, temperatura y CO₂ de cabina, con agujas que funcionan sin el bus de aviónica. La temperatura es la real de la cabina, y el CO₂ sube lentamente si se corta el depurador del soporte vital.
  9. **Extintor de agua nebulizada:** en su soporte de la pared derecha, con seguro, palanca, boquilla y rótulo.
  10. **Objetos personales:** una foto de casa y notas adhesivas («Filtro CO₂ cada 90 días», «Llamar a casa»), como en las estaciones espaciales.
* **Mecanismos de los radiadores.** Se revisaron contra las alas de paneles solares y los radiadores desplegables de la estación espacial:
  * **Acordeón:** las charnelas estaban todas corridas hacia el mismo lado, y al plegar el tercer panel quedaba dentro del primero. Ahora alternan cara de arriba y cara de abajo: plegados, los paneles quedan cara contra cara (cuatro de 5 cm); desplegados, en el mismo plano (antes formaban escalones de 9 cm).
  * **Raíz:** la bisagra estaba sobre la cara de la celosía y el paquete plegado la atravesaba. Ahora va sobre tres brazos triangulares de 45 cm, con motor y reductor (freno y traba) más allá del borde del panel. El refrigerante cruza por dos juntas rotativas, a las que llegan los lazos de los Brayton.
  * **Uniones:** tres charnelas por unión, resorte de torsión con amortiguador, trabas al final del recorrido y dos mangueras flexibles en lazo por fuera del borde (cada unión a otra distancia, para que plegadas no choquen).
  * **Sincronización:** antes cada unión abría en su propio momento. Ahora lazos de cable cerrados entre poleas en las puntas de las charnelas hacen que todas abran el mismo ángulo a la vez. Primero gira la raíz hasta quedar horizontal y después se estira el acordeón; tarda ≈ 1 min.
  * **Alas fijas de cabina (9 × 40 m):** eran dos rieles sueltos. Ahora tienen una espina de celosía de 0,7 a 0,4 m de alto, empotrada en el módulo de servicio y de un solo lado del plano de los paneles, y tornapuntas que no los atraviesan. Se desplegaron una sola vez, al armar la nave en órbita.
* **Revisión de uniones del modelo.** Se recorrió la estructura buscando piezas sueltas, apoyos en el aire e interferencias:
  * **Criorrefrigeradores:** flotaban. Ahora van sentados sobre los rayos del cuadro de proa, con la línea fría al tanque y la del calor por fuera del faldón hasta el módulo de servicio.
  * **Adaptador del módulo de servicio:** sus 16 puntales terminaban sobre el domo del tanque central (que no carga). Ahora van del aro del mamparo al **faldón de proa**, un cilindro en la unión domo–cilindro como en las etapas de los cohetes. El faldón de popa recibe la celosía y el colector.
  * **Domo de proa:** el del tanque central entraba en el mamparo del módulo de servicio; ahora queda 25 cm detrás.
  * **Cuadros de la cuna:** el de proa y el de popa caían sobre los domos de los desmontables, así que las bandas flotaban alrededor de una pieza más angosta. Ahora están sobre el tramo cilíndrico (x = 14, 1 y −12). El anillo interior toma del tanque central con una banda y doce ménsulas (antes había 20 cm de aire), y los largueros interiores siguen hasta los faldones.
  * **Tanque central:** su salida a popa no estaba conectada. Ahora cuatro caños bajan del sumidero al colector.
  * **Troncales de LH₂:** pasaban por los nudos de las esquinas de la celosía. Ahora bajan antes de ella y corren por ángulos libres de los recuperadores Brayton y de los lazos a los radiadores.
  * **Reactores:** el cardán quedaba dentro del tungsteno del escudo (había 10 cm entre el escudo y los reactores). Ahora los reactores cuelgan 1 m detrás, con la tobera acortada a 5,2 m; el escudo crece a 6,2 m para que la sombra siga cubriendo la cuna. Los actuadores del cardán atravesaban el recipiente del reactor; ahora van por fuera, a una oreja en su brida de popa.
  * **Alas de cabina:** el puntal de proa no tocaba nada. Ahora van del módulo de servicio al habitáculo, y la antena de 5 m se corrió fuera de su barrido.
  * **RCS de proa:** flotaban 14 cm sobre las caras del octógono; ahora se apoyan en ellas.
* **Suministros con consecuencias.** Sin suministros la tripulación aguanta 60 días: hay avisos a los 20, 40 y 55, y después la simulación se detiene.
  * El salto de tiempo no deja pasar ese límite.
  * El piloto IA no parte a un viaje más largo que los suministros que va a tener al salir (acoplada, la estación o el depósito los reponen) y elige ventanas que entren con 60 días de margen.
  * A Neptuno, Hohmann son 30 años: la búsqueda prueba vuelos más cortos.
* **Depósitos** (`universe/lagrange.ts`, `stations.ts`, `stationOps.ts`, `render/depot.ts`).
  * **Ubicación:** en el L1 de Tierra–Luna, Júpiter–Calisto, Saturno–Titán, Urano–Titania y Neptuno–Tritón, y en el de Sol–Marte (Marte no tiene una luna grande).
  * **Posición:** sale del equilibrio colineal en el marco que gira con la luna (`lagrangeRatio`), a partir de las posiciones del planeta y la luna. Declaramos que mantienen la posición con sus propulsores, porque el punto es inestable.
  * **Baliza:** con efeméride conocida (el modelo los predice con el par planeta–luna). La fijación con la baliza (`beaconFix`) deja la navegación exacta respecto del depósito; a la distancia de Neptuno el rastreador estelar yerra miles de km.
  * **Servicio, sin tripulación ni sala de mando:**
    * tanques llenos y LH₂;
    * un brazo robótico que acopla un tanque, o cambia uno a medio llenar por uno lleno, cada 30 min;
    * carga del tanque central y de la hidracina;
    * suministros completos en dos días.
  * **Recarga automática:** acoplado por el piloto IA, todo eso se pide solo, y no planifica la salida hasta terminar la recarga.
* **Estaciones de servicio** (`universe/serviceStations.ts`, `stations.ts`, `stationOps.ts`). Una estación automática en órbita de cada planeta y de cada luna principal del Sistema Solar: 26 en total, 8 en planetas y 18 en lunas.
  * **Excepciones:** la Luna ya tiene a Selene, que es tripulada. Fobos y Deimos no tienen dónde orbitarlas: su esfera de Hill (16 y 21 km) apenas supera su tamaño (11 y 6 km), y la órbita más baja posible no entra en la zona estable.
  * **Órbitas** (circulares, en el plano del ecuador del cuerpo, con la fase de una semilla propia):
    * planetas rocosos: 400 km de altitud, como la ISS, por encima de la alta atmósfera (≈ 170 km en Venus, la Tierra y Marte);
    * gigantes: lejos de los cinturones de radiación y de los anillos, por fuera de las lunas grandes. Júpiter a 2,5 millones de km (35 radios, por fuera de Calisto); Saturno a 2 millones, entre Titán y Jápeto; Urano a 700 000 km; Neptuno a 500 000 km, entre Tritón y el periastro de Nereida;
    * lunas: una décima del radio de altitud, entre 20 y 300 km, y 200 km por encima de la alta atmósfera (Titán, a 1 385 km). La órbita tiene que quedar dentro de 0,45 radios de Hill, el límite de las órbitas prógradas estables. La más ajustada es Mimas, con 0,43.
  * **Como los depósitos:** el mismo modelo, el mismo puerto (a 45 m del centro) y el mismo brazo; baliza de 1 millón de km; LH₂, hidracina, suministros, refrigerante, sondas y dron; reparaciones robóticas. El piloto IA pide la recarga al acoplar.
  * **A diferencia de los depósitos:** no tienen tanques desmontables (los de la Albatros sólo se cambian en los depósitos de Lagrange), ni tablón de contratos, ni mejoras. El planificador de viajes no las usa como escala de recarga, porque decide por los puntos de Lagrange.
  * **En el modelo de navegación:** entran con las efemérides del Sol al crear la partida y al cargarla, también en las partidas guardadas antes de que existieran.
  * **Guiado de acople en órbitas rápidas:** el corredor del puerto está fijo al eje del puerto, que mira en sentido opuesto al cuerpo y gira con la órbita a ω = r × v / r². Un punto del eje a 1 km se corre de costado a ω·1 km: en Umbral son 0,07 m/s, pero a 400 km de Marte (órbita de 2 h) son 0,9 m/s, tanto como la velocidad de cierre. El guiado compara las velocidades en ese marco rotante (`approachGuidance`). Antes, a 400 km de Marte, la nave pasaba horas entrando y saliendo del corredor sin acoplar; ahora acopla en ≈ 1,2 h desde 30 km, a 0,07 m/s y 0,2° (test, también a 20 km de Mimas).
  * **Planificación:** alrededor de su primario. El L1 Tierra–Luna queda apenas dentro de la esfera de la Luna, pero lo que manda ahí es la Tierra.
* **Lo que aprendió el piloto IA para viajar entre depósitos:**
  * **Encuentro:** los saltos cortos hacia un depósito, y las correcciones de la transferencia, se calculan por disparo numérico con el modelo (`nav/shoot.ts`: movimiento relativo al planeta con las mareas de la luna y del Sol). Clohessy-Wiltshire y Lambert alrededor del planeta no ven a la luna, que en la última hora desvía cientos de km. Si Newton no converge, hay continuación: las mareas crecen de a poco desde cero.
  * **Captura:** para ir a un depósito, la captura deja el periastro bajo y el apoastro a la distancia del depósito.
  * **Salida desde una órbita alta** (un depósito):
    * se baja primero el periastro y la salida se enciende en él;
    * la ventana se evalúa con el giro de plano en ese primer encendido (allá arriba la nave va lenta). Neptuno–Tritón tiene una inclinación enorme: girar el plano en el periastro costaba el doble;
    * la hora del encendido se elige simulando la caída real (`designFall`). Junto a la Luna, la línea de ápsides se desvía decenas de grados del arco kepleriano;
    * una corrección a mitad de la caída apunta al periastro buscado, sin velocidad radial (`shootPeri`).
  * **Ajuste al salir:** en la salida, la hora de llegada se vuelve a elegir para que la asíntota encaje con la órbita real.
  * **Correcciones:** los cruceros de años suman dos correcciones al final (a meses y a semanas de llegar).
  * **Navegación óptica en la aproximación final:** a menos de 50 radios de un cuerpo del Sistema Solar, la llegada se mide relativa a él (el limbo contra las estrellas y Doppler), como en las sondas reales, y quedan correcciones disponibles para ajustar el periastro.
    * Los cuerpos del Sistema Solar ya no se observan antes de planificar: sus efemérides se mantienen al día desde la Tierra, y tras diez años de vuelo el piloto IA se trababa con «40 observaciones».
    * Pero sin esa navegación, a la distancia de Neptuno el periastro previsto saltaba miles de km entre mediciones. Las seis correcciones se gastaban persiguiendo ruido a 80 días de llegar, y la Albatros entraba en la atmósfera.
  * **Corte de seguridad del frenado de captura:** es un piso fijo (superficie más 150 km, o techo de la atmósfera más 50 km). Atado al periastro buscado, una captura de periastro bajo lo rearmaba en bucle.
* **Interfaz.**
  * La pantalla de inicio elige la nave; la Albatros parte del depósito Tierra–Luna o de Selene.
  * La consola NAV muestra el depósito acoplado, con los mandos de cambio de tanques y de carga.
  * Sistemas muestra los tanques desmontables y el Δv por etapas. La cabina muestra TANQUES y SUMINISTROS en el lugar del acumulador.
  * La vista exterior tiene un modelo propio para la Albatros (`render/albatros.ts`), que no parte del de la Golondrina:
    * **Proa:** cúpula de la cabina hecha con la misma bóveda del interior (`albatrosCanopy.ts`): las ventanas coinciden por construcción y el interior se ve a través de ellas. La piel es el casco convexo de muestras de la bóveda y de unos pies hundidos en la nariz y el habitáculo, que la funden con el casco; se verificó que ningún punto de vidrio queda tapado. Por fuera, los mismos arcos, rieles y umbrales en perfil grafito y una ceja de aluminio que acompaña el arco del parabrisas. Adaptador de acople, habitáculo de 6,8 m con radiadores de cabina adosados y antena de 5 m, y módulo de servicio octogonal con el RCS de proa y las alas fijas de los radiadores de cabina.
    * **Tanque central:** de 9,5 × 34 m, estructural: corre la carga del empuje de punta a punta.
    * **Cuna:** tres cuadros anulares con rayos, largueros y diagonales. Abraza los doce tanques desmontables (4,8 × 34 m, con bandas, cierres, agarre para el brazo y la línea al colector de popa). Se ven sólo los acoplados, y se sueltan de a pares opuestos para no desbalancear la nave.
    * **Popa:** celosía de 4 m con dos alas de radiadores de 4 segmentos que se despliegan en acordeón (94 m de punta a punta), escudo de sombra y los ocho reactores con su turbobomba y su tobera.
    * La cámara exterior arranca a 120 m.
  * MISIÓN sigue el viaje «Tierra → Neptuno → Tierra».
* **Otros errores encontrados.**
  * El resumen del salto de tiempo comparaba el LH₂ total con el del tanque central.
  * Lambert buscaba el cambio de signo muestreando 600 puntos antes de bisecar. Ahora biseca directo en todo el rango: da el mismo resultado unas 12 veces más rápido, y la búsqueda de ventanas de 10 años lo nota.
  * `tryDock` sólo lo llama el bucle del juego: las pruebas tienen que llamarlo.
* **Resultado verificado** (simulación con saltos de tiempo; el piloto IA hace todo):
  * **Ida:** acoplada al depósito Tierra–Luna, espera la ventana 180 días y baja el periastro con 0,7 km/s. Sale en el perigeo hacia Neptuno con 7,8 km/s (7,3 km/s previstos; la diferencia son pérdidas del encendido de 27 min) y un vuelo de 9,8 años. Las correcciones del crucero van de 5 a 44 m/s. A un día de Neptuno, la navegación óptica encuentra el periastro 2.459 km por debajo de las nubes y lo corrige con 68 m/s. Captura con 3,9 km/s, iguala al depósito con 1,4 km/s y acopla con 1,4 km/s de sobra y 34 días de suministros.
  * **Vuelta:** recarga y espera 50 días acoplada. Baja el periastro girando el plano y sale. Tras 9,8 años, captura en la Tierra, acopla en el depósito Tierra–Luna con 1,6 km/s y 38 días de suministros de sobra.
  * La ida y vuelta tarda unos 20 años de juego.
* **Ida y vuelta completa con la física revisada** (inercia, criorrefrigeradores, radiadores): la prueba larga (`STAR_LONG=1`) pasó; acopla en los dos depósitos (44 min de simulación).
* **Verificado después de las diez revisiones:** las pruebas de la Albatros (con la nueva de inercia), la cabina a ≈ 19 °C en órbita de la Tierra durante tres días sin ebullición y el primario a 609 K como máximo tras un encendido de 1,5 km/s (corta a 720 K).
* **Pendiente:** aerocapturar en la Tierra a la vuelta ahorraría buena parte de los 6,6 km/s de la captura, pero la Albatros no tiene escudo térmico; el piloto IA no sabe planear una ruta con sobrevuelos de Júpiter o Saturno para la Albatros (sólo prueba sobrevuelos entre lunas y la vuelta resonante).
* **Verificado:** `tests/albatros.test.ts`:
  * especificación y Δv por etapas, y tanques que se sueltan;
  * tripulación sin suministros;
  * posiciones y servicio de los depósitos;
  * acople desde 40 km en Tierra–Luna y Neptuno–Tritón;
  * plan de salida desde el depósito.
  * La ida y vuelta completa corre con `STAR_LONG=1` (≈ 17 min).

**Pronóstico del mapa corregido** (`predictTrajectory`). El caché de cuerpos del modelo empezaba con un tiempo `NaN` y la condición para recargarlo era «más lejos que el umbral». Como toda comparación con `NaN` da falso, el caché no se llenaba nunca y el pronóstico salía sin gravedad: en línea recta. Pasaba desde la primera versión, pero en el sistema solar real se notaba mucho, porque una órbita terrestre baja aparecía como una recta de cientos de miles de kilómetros. Ahora el caché se carga desde el primer paso. Entre dos lecturas del modelo (hasta 30 s), cada cuerpo avanza con su velocidad, porque la Tierra recorre ≈ 900 km en ese lapso. Una prueba verifica que una órbita de 4.000 km se mantiene cerrada en el pronóstico. Sólo lo usa el mapa: el piloto IA y la simulación no cambian.

**Piloto IA.** Recibe una orden de alto nivel sobre el objetivo y la cumple encadenando los asistentes que ya tiene la nave. No hace trampa: decide con la navegación estimada (el modelo, o el lidar en alcance), usa los mismos actuadores y paga hidracina y LH₂.

* **Orientar** (cualquier objetivo): gira la proa hacia él con los CMG y lo sigue.
* **Ir al objetivo** (estación o sonda con órbita conocida): una máquina de fases.
  * **Planificar.** Lejos (> 150 km), encuentro de dos encendidos (Lambert sobre el modelo).
  * **Transferencia.** La proa sigue al objetivo y pasa al vector de maniobra 25 min antes de cada encendido. Hace hasta dos correcciones a mitad de camino: rehace el arco con la misma llegada, apuntando a un punto de espera fuera del objetivo.
  * **Igualar.** Por encima de 2 m/s anula la velocidad relativa con el motor principal.
  * **Acercamiento.** Saltos cortos con Clohessy-Wiltshire desde el estado relativo medido, con un tramo de como mucho ~1/3 de órbita. A pocos km Lambert queda casi degenerado y el error de las efemérides pesa más que el arco. El punto de espera es 1,2 km sobre el eje cenital del puerto o 300 m detrás de la sonda, en su órbita (barra V). Hace una corrección a mitad del salto, porque el motor enciende con ~5° de tolerancia de apuntado. Al llegar, la proa se adelanta contra la velocidad relativa y el frenado queda centrado.
  * **Aproximación final.** Con RCS y lidar: el corredor del puerto hasta el acople, o la estación a 30 m de la sonda.
    * **Orientación:** en los últimos 150 m la proa se alinea paralela al eje del puerto, con el balanceo de la nave acoplada, y no apunta al puerto: así la nariz, a 15,5 m del centro de masa, no se desplaza al corregir.
    * **Espera a 12 m:** no entra hasta estar centrada (< 0,3 m) y alineada (< 2°); el contacto final es a 0,1 m/s.
    * **Retirada:** si llega al plano del puerto sin captura, retrocede hasta pasar el punto de espera (no sólo unos centímetros) y desde ahí vuelve a intentar.
    * **Captura y retracción:** la captura blanda ocurre al contacto de los anillos (nariz a < 0,4 m del plano del puerto, < 0,35 m/s, < 10°). Desde ahí el anillo amortigua y se retrae durante 6 s, alineando la nave con el puerto hasta el acople rígido. Antes bastaban 4 m y la nave aparecía acoplada de golpe (un salto de hasta 4 m en un cuadro); ahora el paso máximo entre cuadros es de unos 2 mm. La pantalla OBJETIVO muestra CONTACTO en lugar de DIST < 4 m.
    * **Re-acople tras desacoplar:** la captura se arma cuando la nariz se separa 10 m del anillo (antes 30 m). Con 30 m, un acople pedido enseguida de desacoplar quedaba entrando y saliendo del anillo sin poder capturar nunca.
    * **Medición en los últimos km:** el piloto IA enciende el lidar para la aproximación final, y las balizas de acople de Umbral dan la velocidad relativa a menos de 5 km. La velocidad del modelo deriva con cada pulso del RCS y hacía que el guiado fino corrigiera contra un dato falso.
    * **Tres saltos sin llegar:** si quedó a más de 25 km, planifica otra tanda en vez de alternar cada segundo entre igualar y aproximación.
    * **Resultado:** las capturas quedan a 0,11 m/s y < 1°; antes podían entrar al límite de 10° y fallar.
    * **Giro urgente:** con un encendido ya debido, gira con ayuda del RCS a ≈ 2 °/s, para no derivar minutos lejos del objetivo.
* **Distancia y tiempo remanente** (`aiTrip`). Con el piloto IA llevando la nave, el panel de vuelo del HUD y la telemetría extensa (M) agregan dos líneas: `OBJ IA <objetivo>: <distancia>` y `ETA <tiempo> · <hasta qué>`. La distancia sale del modelo, igual que las decisiones del piloto (en un viaje entre estrellas, los años luz que faltan sumando las etapas). El tiempo es hasta el próximo hito que el piloto ya calculó:
  * en un encuentro, el final de la transferencia o del salto corto, y en la aproximación final, la distancia dividida por la velocidad de cierre;
  * en una inserción en órbita, el hito que guarda el orbitador en cada decisión: la llegada del arco, o el apoastro o periastro donde enciende;
  * en un pliegue, la salida;
  * en un viaje entre estrellas, la suma de los tránsitos que faltan a la velocidad efectiva elegida, aclarando cuántas preparaciones de salto quedan (dependen de la carga y del enfriado, así que no se suman).
  * Si todavía no hay plan (planificar, salir de una esfera, igualar sin cierre), muestra «—» en vez de inventar un número.
* **Mando del piloto.**
  * Cualquier orden manual de actitud, traslación, empuje o maniobra desconecta al piloto IA.
  * Rotar con los mandos sólo interviene mientras se mueven.
  * Cambiar de objetivo rehace la orden con el nuevo.
  * Si el objetivo es un planeta o una luna, «Ir» cae a «Orientar» y lo explica: la inserción en órbita sigue siendo una decisión del piloto en NAV.
* **Tiempo.** Un encendido armado para dentro de horas ya no frena la aceleración temporal. Los subpasos se acortan sólo en los últimos 5 min antes de encender.
* **Verificado** (`tests/aipilot.test.ts`):
  * Desde 3 km, acopla.
  * Desde 40 km con 15 m/s, iguala con el motor, salta y acopla en ≈ 2 h.
  * Desde 600 km hace el ciclo completo: espera de 16 h, transferencia de 15 h, una corrección, frenado a 17 km, salto CW y acople en ≈ 33 h, con ≈ 25 m/s de Δv.

### 10.4 Viajes entre estrellas desde la CARTA (`sim/voyage.ts`, `nav/route.ts`)

**Elegir el destino.** La pestaña CARTA de la consola de navegación tiene un buscador sobre el catálogo completo: por nombre o designación, sin importar tildes, espacios ni mayúsculas. Muestra hasta 8 resultados, primero los que empiezan como lo escrito y después los más cercanos, con su tipo espectral, si tienen planetas catalogados y si quedan a un salto o con escalas. También se elige con un clic sobre la estrella en el mapa. La ficha del destino muestra la distancia, la antigüedad de su luz, los planetas (conocidos, con su órbita en el modelo, o sólo catalogados), un resumen del plan de saltos junto al botón para partir y, debajo, el plan completo. La ruta se dibuja en ámbar sobre la carta.

**Plan de saltos automático** (`nav/jumpPlan.ts`, `voyagePreview` en `sim/voyage.ts`). Apenas se elige un destino en otro sistema, la CARTA calcula y muestra el viaje como lo haría el piloto IA, sin que el jugador tenga que hacer cuentas:
* **Tramos:** de dónde a dónde, distancia, tránsito a la velocidad efectiva que usará la IA (la que el reactor sostiene solo: 400 c la Golondrina), con los 90 s de formación (R1), y la dispersión de la salida (R7).
* **Saltos y escalas**, y el **alcance**: el tramo más largo frente a los 11,5 ly posibles.
* **Antes del primer salto:** si la nave está dentro de una zona de marea (R3a), la salida con el mismo encendido prógrado que arma la IA (Δv, LH₂ por la ecuación del cohete y tiempo de subida hasta el radio de marea por la cónica), en paralelo con la carga del acumulador. En un viaje a un planeta de otro nivel de energía, la salida de la esfera del planeta. Desde Umbral: 466 m/s, 3,7 t de LH₂ y ≈ 15 h de subida; una prueba verifica que el encendido de la IA es el del plan.
* **Consumo:** la energía de cada salto (formación y nivelación típica, 4,4 GJ con la Golondrina) y la que se junta antes de cada uno para poder abortar (8,4 GJ). Sale del reactor: el pliegue no gasta propulsante.
* **Tiempo total:** tránsitos más preparación (la primera carga o la salida de la marea, la más larga; en cada escala, reponer lo gastado a 450 kW, ≈ 3 h). No incluye el enfriado del anillo, que depende de su temperatura de entonces, ni la transferencia final de un planeta de otro nivel (se avisa aparte).
* **Soporte vital:** los días a bordo contra el viaje, en rojo si no alcanzan.
* **Por qué no se puede llegar:** si ninguna cadena de escalas sirve, el camino *minimax* sobre el catálogo da el salto más corto que haría falta (`minLongestHopLy`): por ejemplo, a Pleione hace falta uno de 164 ly.

Es una estimación con el modelo del momento: el plan real de cada salto (lado de salida, nivel isopotencial, dispersión con el error del modelo) lo resuelve la IA al armarlo, con las reglas de siempre. La ruta se calcula una vez por destino; la salida de la marea y la carga, cada 2 s.

**Siguiente paso.** Arriba de la CARTA, un recuadro dice qué hacer: *Paso 1 de 2 · Elegí un destino* (buscar o hacer clic en el mapa), *Paso 2 de 2 · Partí* («Navegar con la IA», cuántas confirmaciones va a pedir y qué falta antes, como desacoplar), *No se puede llegar* (con el motivo) o *Ya estás en este sistema*. Con un viaje en curso, el recuadro muestra el salto (1 de 2, hacia qué escala), las fases (incluida *Confirmar*), qué está haciendo la IA y qué te toca a vos: nada, «Confirmar pliegue» (con lo que gasta y que es el punto de no retorno) o «Desacoplar y partir». Las dos opciones que antes estaban sólo en Ajustes → Juego también están en la ficha: *Pedirme confirmación antes de cada salto* y, acoplada, *Desacoplar sola al partir*. La pestaña PLIEGUE avisa que el destino de la CARTA ya tiene su plan y que no hace falta tocarla para partir: queda para un **salto manual**, y lleva a la CARTA con un botón. Su nota de reglas mostraba τ ≥ 10⁻¹⁰ s⁻² y ahora usa el límite vigente (10⁻⁹).

**Elegir un planeta.** El mismo buscador encuentra también los cuerpos conocidos de cualquier sistema (planetas, lunas, estaciones y sondas): «Tierra» devuelve *Tierra — planeta de Sol*. Elegirlo selecciona su estrella y lo deja como objetivo de *Al llegar*, así que un viaje a la Tierra son dos clics: buscar y «Navegar con la IA». Si el cuerpo es del sistema donde está la nave, el botón pasa a ser «Ir con la IA a …» (la misma orden que «Ir al objetivo»). Al llegar a una estrella sin objetivo, el piloto IA dice cómo seguir: elegir un cuerpo conocido en la CARTA, o descubrirlos con CIENCIA → cámara en modo barrido.

**Ruta con escalas.** El pliegue llega a 12 ly por tramo (11,5 ly de margen, porque la salida queda a millones de km de la estrella). La ruta se busca con A* sobre el catálogo, con la distancia de cada salto más una penalización de 1,5 ly por escala: cada escala cuesta horas de preparación, así que se prefieren menos escalas a igual distancia. Por ejemplo, el Sol queda a 2 saltos y Tau Ceti a 3.

**Sistemas generados.** Cualquier estrella del catálogo puede ser escala o destino. Al elegirla se genera su sistema con una semilla fija por estrella, de modo que es siempre el mismo y se regenera igual al cargar la partida:
* **Estrella:** real (posición y tipo espectral del catálogo). Su masa verdadera se aparta de la del tipo espectral según la dispersión del modelo; la medición de salida del pliegue la descubre.
* **Planetas:** generados y ficticios, según la luminosidad y la línea de hielo. Las estrellas con exoplanetas catalogados conservan sus nombres.
* **Sol:** tiene sus planetas reales, sus lunas principales (Luna; Fobos y Deimos; Ío, Europa, Ganimedes y Calisto; Mimas, Encélado, Tetis, Dione, Rea, Titán y Jápeto; Miranda, Ariel, Umbriel, Titania y Oberón; Tritón y Nereida, con sus semiejes, excentricidades, masas, radios y albedos reales) y la Estación Selene. Las lunas regulares giran en el plano del ecuador de su planeta, orientado con el polo de rotación de la IAU: las de Saturno quedan a ≈ 28° de la eclíptica, las de Urano a ≈ 98° (gira de costado y al revés: sus lunas giran alrededor del polo opuesto al «norte» de la IAU) y Tritón es retrógrada (157° sobre el ecuador de Neptuno). Sus fases para 2384 no se conocen: salen de una semilla por luna. Las partidas guardadas antes reciben las lunas nuevas en su modelo al cargar. Con ellas el sistema tiene 28 cuerpos con gravedad: a ×1000 junto a Europa, ≈ 4,4 ms de simulación por cuadro.
* Sol, viajes de prueba desde la órbita estándar de Titán: a Encélado, ≈ 5,3 km/s (su captura sola cuesta 3,6: está muy adentro del pozo de Saturno), rechazado; a la órbita de Saturno, salida de 2 040 m/s contra el movimiento de Titán; a Júpiter, ≈ 4,6 km/s por el perigeo de Saturno, rechazado. El perigeo de esa ruta queda por fuera de los anillos (1,05 veces su borde, 2,27 radios en Saturno).
* **Sol, efemérides:** la tripulación conoce sus efemérides desde el principio (`addSolEphemerides` en `sim/priors.ts`): sus órbitas entran al modelo como observadas, con σ de 200 m, al crear la partida y al cargarla.
* **Conocimiento de la tripulación:** sólo el del catálogo (tipo espectral, masa con su incertidumbre, luz de hace tantos años como años luz). Salvo en el Sol, los planetas se descubren al llegar, observando.

**La orden «Navegar con la IA».** El piloto IA encadena, por etapa:
1. **Salir de la zona de marea** con el motor: un encendido prógrado que sube el apoastro a ≈ 2,2 veces el radio de marea del cuerpo dominante, según el modelo. Desde Umbral son ≈ 470 m/s y ≈ 10 h.
2. **Desplegar los radiadores, subir el reactor y cargar el acumulador** hasta 8,4 GJ (la formación y la reserva para abortar). Se hace mientras sube.
3. **Esperar** que el anillo esté por debajo del límite de formación.
4. **Resolver y cargar el plan de salida** con el modelo (`solveWarp`): salida del lado de donde se viene, sobre el nivel isopotencial, probando velocidades efectivas desde 400 c hasta encontrar una solución válida.
5. **Cancelar la rotación** con el motor apagado y **formar el campo**. Antes, si así está configurado, espera la confirmación del piloto.
6. **Tránsito y salida:** los hace el motor de pliegue. En cada escala repite desde el paso 2; al llegar al destino devuelve el mando.

**Un planeta de otro nivel de energía** (`sim/carry.ts`). El último salto sale sobre el mismo nivel Φ con que se formó (R4). Si ese nivel no pasa por la esfera del planeta elegido, no puede salir dentro de ella; y si la nave llega casi quieta respecto de la estrella, alcanzar un planeta que va a 30 km/s con el motor es imposible. Es el caso de la Tierra desde HR 7703: el nivel de partida en Ceniza llega en el Sol a la esfera de 1,089 UA; el de la Tierra está 61 MJ/kg más abajo, y su pozo cubre sólo 0,43 MJ/kg en el borde de su esfera. Un buceo de Oberth en la escala pediría al menos 6 km/s, por la velocidad tangencial necesaria para no caer en la estrella. La solución que usa el piloto IA aprovecha R5 (el pliegue conserva la velocidad respecto del cuerpo de referencia): un nivel Φ tiene su propia velocidad orbital (en una órbita circular |Φ★| = v²), parecida a la del planeta si los niveles son parecidos.
1. **Salida.** En el origen, la nave sale de la esfera de su planeta antes del primer salto: encendido prógrado a 1,12 veces la de escape, y espera a 1,3 esferas de distancia para que la referencia del pliegue ya sea la estrella. Lleva su velocidad orbital (≈ 28,9 km/s desde Ceniza), y cada salto la conserva.
2. **Salto a la última escala.** La salida se elige del lado que hace que la órbita alrededor de esa estrella contenga la dirección que va a hacer falta al llegar: la del movimiento del planeta.
3. **Espera en la escala.** La velocidad gira con la órbita; el último salto se forma cuando apunta a esa dirección (se busca en el próximo período con la órbita propagada).
4. **Llegada.** El último salto sale sobre la esfera del nivel, 7° delante del planeta. La nave queda en una órbita alrededor de la estrella casi igual a la del planeta, y la inserción en órbita hace el resto con el motor.

Se activa al fijar el viaje si el objetivo de *Al llegar* es un planeta (o una luna de un planeta) de órbita conocida y el nivel de partida no cae dentro de su esfera. La CARTA lo avisa antes de partir, con el costo.

**Verificado:** de HR 7703 (acoplada en Umbral) a la órbita de la Tierra, todo automático:
* salida de Ceniza: 864 m/s;
* escala en CD-23 14742 a los 14 d 14 h, con un error de dirección previsto de 2,1°;
* llegada al Sol a los 45 d 4 h;
* transferencia: 1 352 m/s y 192 días de vuelo, con correcciones de 20, 60, 21 y 23 m/s;
* medición de la aproximación final: el periastro real estaba a 2 090 km de altitud, no a 4 000;
* captura elíptica: 419 m/s.

Llega a los 235 d 18 h a una órbita de 3 884 × 194 159 km, gastando 19,5 t de LH₂. Una órbita baja circular habría pedido 3,6 km/s, y a bordo quedaban 3,4.

**Autonomía** (Ajustes → Juego → *Pliegue en los viajes de la IA*): *Con confirmación* (por omisión) deja todo listo y espera que el piloto pulse «Confirmar pliegue» (NAV o CARTA) o FORMAR, porque la formación es el punto de no retorno. *Automático* forma los campos sin preguntar. En los dos casos, un mando manual de empuje o «Desconectar» lo detiene, y el tránsito se puede abortar como siempre. Si la nave está acoplada, espera el desacople, salvo que esté activo el desacople automático.

**Delegación completa (tres opciones).**
* **Desacople automático** (Ajustes → Juego, apagado por omisión): con una orden estando acoplada (un viaje o «Ir al objetivo»), el piloto IA despliega los radiadores, que la nave exige, y desacopla. Nunca enciende el motor principal a menos de 500 m de una estación: espera que la separación de los resortes (0,25 m/s) abra la distancia, porque el chorro la golpearía.
* **Destino compuesto** (CARTA → *Al llegar*): además de la estrella se elige un objetivo conocido del sistema de llegada, por ejemplo Umbral (encuentro y acople), la Petrel (quedarse junto a ella) o un planeta o una luna (entrar en órbita). Al salir del último pliegue, el piloto IA sigue solo con la misma orden que «Ir al objetivo». En un sistema generado los cuerpos se descubren al llegar, así que antes no hay objetivos para elegir.
* **Inserción en órbita** (Ajustes → Juego, encendida por omisión; `sim/orbiter.ts`): «Ir al objetivo» a un planeta o una luna deja de limitarse a orientar la proa. La secuencia es:
  1. **Observar.** Si la órbita del cuerpo no está determinada o es incierta frente a la altitud buscada (σ > máx(2 km, 8 % del radio de la órbita)), primero la mide: barrido con la cámara si no tiene órbita; seguimiento con cámara y radar si la tiene. También dentro de su esfera, porque una órbita ajustada desde lejos se degrada en días, salvo con el periastro a menos de 8 h.
  2. **Salto corto.** Si el planeta está lejos (más de 3 esferas), prueba un pliegue dentro del sistema hacia él. Sólo sirve si el nivel isopotencial de partida pasa cerca del planeta: el pliegue no cambia la distancia a la estrella (R4). Si no sirve, estima la transferencia con el motor (salida, Hohmann y captura) y, si el LH₂ no alcanza, la rechaza enseguida sin gastar nada.
  3. **Salida.** Si la nave orbita un cuerpo que no está en el camino:
     * **Una luna del cuerpo buscado** (de Selene a la Tierra): salida dirigida, como el encendido transterrestre de las Apollo. La velocidad con la que deja la esfera se suma a la de la luna, así que el exceso hiperbólico tiene que apuntar *contra* el movimiento de la luna, con el valor que deja la órbita alrededor del planeta con un ápside a la distancia de la luna y el otro en la altitud buscada (≈ 750 m/s desde la Luna hacia 4 000 km de altitud). La velocidad que hace falta en cada punto de la órbita sale de la hipérbola que pasa por ahí con esa asíntota (cerrada: con θ el ángulo entre la posición y la asíntota y k = √(e² − 1), (μ/v∞²)k² − r·sinθ·k − r(1 − cosθ) = 0). Busca en la próxima vuelta el instante de menor Δv (≈ 650 m/s desde Selene), descartando hipérbolas con el perilunio por delante y a menos de 1,08 radios. Antes salía prógrado y a cualquier hora: la órbita terrestre quedaba con el perigeo al azar, a veces con el apogeo fuera de la esfera de la Tierra, y el viaje tardaba de 80 a 150 días.
     * **Otro cuerpo del mismo padre** (de la Tierra a Marte o a Venus, de una luna a otra; `transferWindow`): como una misión real con cónicas encadenadas. Busca la ventana en un «porkchop»: arco de Lambert entre las posiciones de los dos cuerpos, barriendo el día de salida y el tiempo de vuelo (0,4–1,6 veces el de Hohmann). Mira varias oportunidades, de tres a cinco años (un período sinódico y algo; Tierra–Marte son 2,1 años), porque las ventanas cambian mucho de una a otra con órbitas excéntricas e inclinadas, y penaliza la espera con ≈ 30 m/s por año: una ventana más lejana sólo si ahorra de verdad (hacia Venus, la siguiente pedía v∞ 5,2 km/s y la de 2,3 años después 2,7). El costo de cada punto lleva el efecto Oberth en las dos puntas: salida con un solo encendido desde la órbita de estacionamiento, √(v∞² + v_esc²) − v, más el giro de plano si la asíntota sale del plano de esa órbita (declinación); y captura en el periastro buscado. Si el total supera el LH₂ disponible lo rechaza y da los números. Si no, espera en órbita hasta la ventana (puede ser más de un año), recalcula el exceso con el modelo de ese momento y enciende una sola vez en el punto de la órbita que deja la asíntota sobre el arco. Ya en la esfera del Sol sigue ese arco, con su llegada, en vez de planificar otro. Antes: encendido prógrado a 1,12 veces la velocidad de escape, a cualquier hora y en cualquier dirección, y después otro encendido alrededor del Sol para corregir; hacia Marte gastaba los 30 t sin salir de la Tierra.
     * **De una luna a otro planeta** (de Selene a Marte o a Venus): por el perigeo del planeta, la ruta que se estudia para salir de la órbita lunar. Sale de la luna hacia un perigeo bajo (1,1 radios + 300 km) y la salida hacia el otro planeta se enciende ahí, a ~10 km/s: por el efecto Oberth, ≈ 800 m/s dan el exceso que desde la órbita de la luna costaría kilómetros por segundo. La ventana se planifica con esa órbita supuesta (el costo de salida de una órbita elíptica se mide en su periastro). La línea de ápsides queda del lado opuesto a donde está la luna al salir, y la asíntota tiene que salir ν∞ después del perigeo: como la luna da la vuelta en un mes, elige el día (cerca de la ventana) en que se alinean. Al alejarse, la gravedad de la luna mueve el perigeo miles de km (en la prueba, a 3 000 km *bajo* la superficie): mientras falta más de un día y medio, lo corrige con encendidos tangenciales chicos cerca del apogeo, y recién entonces arma la salida. Si al armarla cuesta mucho más que lo planificado (más de 1,3 veces), no la enciende y lo dice.
     * **Otro cuerpo** (fuera de esos casos): encendido prógrado a 1,12 veces la velocidad de escape hasta salir de su esfera.
     * **Encendidos largos.** Con 60 kN contra ~70 t, una inyección translunar (2,46 km/s) dura ≈ 45 min, un cuarto de la órbita de estacionamiento. Con un vector fijo el arco quedaba mal: la corrección a mitad de camino pedía 1 338 m/s. Ahora el encendido se vuela con la dirección del planificado fija en el marco orbital local (prógrado, normal, radial) y se corta al alcanzar la energía del arco: la corrección baja a 20–50 m/s y la pérdida por gravedad queda en ≈ 6 % (18,5 t contra 17,5 ideales). Rehacer el arco de Lambert en cada segundo también da en el blanco, pero dirige el empuje de costado y pierde ≈ 25 %. En una salida hiperbólica, ganada la mitad de la energía, el resto se guía en lazo cerrado hacia la asíntota planificada (fase terminal, como la de un lanzador): sin ella, un giro de plano de 28° repartido en una hora de motor dejaba la asíntota corrida y la primera corrección hacia Venus pedía 1 229 m/s; con ella, 24 m/s. Las correcciones cortas rehacen el arco con la misma llegada. Si se acaba el LH₂ en medio de un encendido, se cancela y se avisa (antes quedaba «encendiendo» para siempre, con la aceleración temporal frenada).
  4. **Transferencia.** Encuentro de Lambert con el modelo, pero apuntando a un punto *desplazado* del cuerpo: la distancia de impacto b = r_p·√(1 + 2μ/(r_p·v∞²)) que, con su gravedad, da el periastro buscado, del lado que deja una órbita prógrada. Hace correcciones con la misma llegada: a mitad de camino y cerca del final; en los viajes de más de 20 días, también una a los pocos días de la salida, como las misiones reales (el error del encendido crece con la distancia).
  5. **Llegada.** Dentro de su esfera, si el periastro previsto se aparta más de 15 % (o es peligroso), compara tres correcciones y elige la más barata:
     * girar la velocidad y frenar en el periastro;
     * frenar ya, a una órbita con un ápside donde está la nave y el otro en la altitud buscada;
     * esperar el apoastro, si la órbita ya es cerrada, y corregir ahí. Se compara con la captura incluida, como las otras dos (antes sólo el ajuste: esperar ganaba casi siempre, una vuelta entera de días); si el apoastro acaba de pasar, por unos minutos, corrige ya.

     Antes de cada nueva corrección vuelve a medir. Si la corrección cuesta más que capturar donde quedó un periastro seguro, o más que el LH₂ disponible, acepta ese periastro y lo dice.
  6. **Aproximación final.** En una hipérbola, a 1–2 días del periastro, vuelve a medir el cuerpo aunque el modelo parezca bueno: su gravedad amplifica el error relativo, y unos m/s de error en la velocidad son miles de km en el periastro (en la llegada a la Tierra, 2 000 km: de 4 000 km de altitud prevista a 1 980 reales). La corrección que sigue cuesta decenas de m/s.
  7. **Captura.** Frenado centrado en el periastro y guiado en lazo cerrado. Con 60 kN contra ~70 t, los ≈ 2,3 km/s de la captura en la Tierra son ≈ 40 min de motor, un cuarto de la órbita final: un vector fijo frenaría cada vez más de costado. Se arma con media hora de anticipación (los subpasos de la aceleración temporal se acortan solos), la proa espera en la dirección retrógrada del instante de encendido, y desde ahí frena contra la velocidad del momento hasta la energía de la órbita buscada (semieje (r_p + r_a)/2). Corta antes si, ya pasado el periastro, el periastro bajaría a la superficie; lo que quede de excentricidad lo corrigen los ápsides. La simulación renueva la dirección del encendido en cada subpaso: a ×100 000 un cuadro dura casi 3 h, y con la del principio del cuadro la proa quedaba desalineada y el motor apagado durante horas. En los gigantes la captura es elíptica: periastro a 3 radios y apoastro hasta 25 veces más lejos, como las misiones reales; circularizar ahí costaría ≈ 10 km/s. En un planeta rocoso también es elíptica si la circular no alcanza con el LH₂ a bordo (lo avisa al estimar la viabilidad).
  8. **Verificación.** Cuando el modelo dice «en órbita», observa el objetivo antes de devolver el mando (hasta tres veces), porque el error del modelo pesa en el periastro.

  Altitud: 3 radios en los gigantes y ≈ 0,6 radios más 100–200 km en los rocosos, siempre dentro de un tercio de la esfera de Hill: más afuera, la marea del planeta deforma la órbita en pocas vueltas. Una luna chica muy adentro del pozo de un gigante puede no tener ninguna órbita estable (Ámbar: esfera de Hill de 818 km sobre la superficie, y a 60 km de altitud la marea de Cierzo, 5,6 % de su gravedad, la estrella en horas, como pasaría con Fobos); entonces «Ir» se queda en orientar y lo explica. Una luna se alcanza en dos etapas: órbita del planeta a 0,8 de la distancia de la luna y desde ahí la luna. Una sonda o una estación de un planeta lejano también va en dos etapas:
  * primero la órbita del planeta, con el mismo sentido de giro que el objetivo (si no, el encuentro cuesta el doble de su velocidad orbital);
  * después el encuentro.

  Todo encuentro del piloto IA se rechaza si pide más Δv que el LH₂ a bordo con 10 % de reserva. Apagada, «Ir al objetivo» a un cuerpo masivo sólo orienta. Las decisiones tienen cadencia adaptativa: en crucero cada pocos minutos, cerca de un encendido cada segundo.

**Verificado** (`tests/voyage.test.ts`): la ruta respeta el alcance, la generación es determinista, guardar y cargar conserva los sistemas generados, y sin confirmación no se forma el campo. Un viaje automático a la estrella generada más cercana sale de la marea, carga, salta y llega. De Umbral al Sol: 2 saltos en ≈ 19,7 días, con 3,7 t de LH₂.

**Verificado** (`tests/aideleg.test.ts`):
* Con los ajustes por omisión la IA no parte acoplada; con la inserción apagada no toma un planeta.
* Desde Umbral, desacople automático y órbita de Ceniza: 498 m/s en el apoastro y frenado en el periastro, ≈ 1,3 km/s en total (el Hohmann ideal es ≈ 1,2 km/s), en ≈ 22 h.
* De Selene a la órbita de la Tierra (4 000 km de altitud buscada): salida de ≈ 650 m/s contra el movimiento de la Luna, dos o tres correcciones de 20–60 m/s (la gravedad de la Luna, al alejarse, mueve el perigeo miles de km: el plan de cónicas encadenadas la ignora, como en un vuelo real) y frenado de ≈ 2,3 km/s en el perigeo. En seis fases distintas de la Luna, de 6,2 a 7,4 días, con 22,5–23,9 t de LH₂, en órbitas de ≈ 3 000 × 5 000 km de altitud. Antes: de 80 a 150 días, y en algunas fases la nave se estrellaba contra la Luna.
* Destino compuesto GJ 784 + Cierzo, todo automático, en ≈ 12 d 20 h con 3,9 t de LH₂ (la mayor parte para salir de la marea de Ceniza). La secuencia es: salto interestelar, observación de Cierzo (±0,59 UA → ±2 300 km), salto corto hasta su esfera (llega a ≈ 1,9 km/s relativa), corrección de 27 m/s y captura elíptica. El periastro real queda en ≈ 5 R: bajarlo a 3 R costaba más que la captura, así que lo aceptó.

Probado aparte:
* Petrel: el encuentro pedía ≈ 3,8 km/s contra 3,7 a bordo, así que se quedó en órbita de Cierzo y lo explicó.
* Bruma, desde casa: pide ≈ 7,1 km/s contra 4,1, así que la rechazó al instante, sin gastar LH₂.
* Desde una órbita terrestre de 4 000 km:
  * a la Luna: inyección de 2 460 m/s (el Hohmann ideal da 2 450), vuelo de 5 d 11 h, una corrección de 20–50 m/s y captura de ≈ 650 m/s: órbita lunar de ≈ 800 × 1 500 km en 5,5 días;
  * a Mercurio: ≈ 14 km/s directo (5,4 para salir de la Tierra, 8,6 para frenar), como un vuelo directo real; MESSENGER y BepiColombo llegaron con varias asistencias gravitatorias, que el piloto no planifica. Lo rechaza al instante;
  * a Venus y a Marte: con las órbitas reales la mejor ventana de los próximos años pide ≈ 4,6 km/s cada una (v∞ de salida 2,73 y 3,74 km/s, como las ventanas reales), más que los 4,1 a bordo: las rechaza. Con las órbitas generadas de antes pedían 4,9 y 6,1;
  * a Venus, probado con las órbitas de antes y 60 t de LH₂ (más de lo que carga la nave): espera la ventana 336 días en órbita (estable: el perigeo no se mueve más de 1 km), un encendido de 4 137 m/s, 201 días de crucero con correcciones de 24 y 3,5 m/s, una de 29 m/s al llegar y la captura elíptica de 844 m/s en el periastro.
* Desde Selene, por el perigeo terrestre: Venus y Marte piden ≈ 2,7 km/s y entran. De Selene a Marte, todo con la IA: espera la ventana 620 días en órbita lunar sin gastar nada; sale de la Luna (730 m/s); corrige el perigeo tres veces (68, 34 y 27 m/s); enciende 827 m/s a 937 km de la Tierra (764 planificados); 393 días de crucero con correcciones de 24, 72 y 4 m/s; captura elíptica de 1 336 m/s: órbita de Marte de 2 725 × 136 568 km, con 7,7 t de LH₂ de sobra.

## 12. Accesibilidad y niveles

* **Asistido** y **Experto** comparten la misma física. Asistido agrega explicaciones contextuales, previsiones, maniobras automatizables y diagnóstico guiado. Experto muestra datos crudos y deja la ejecución en manos del piloto.
* Toda señal sonora tiene equivalente visual. Las sonificaciones se rotulan como tales.
* Teclado completo; reasignable en versiones futuras. Todas las operaciones están en las consolas además de en los controles físicos; el movimiento de cámara puede apagarse y el modo técnico (M) muestra la telemetría extensa.

## 13. Límites y dependencias reales de esta versión

* Navegador moderno con WebGL; sin servidor.
* Sin N cuerpos para planetas, sin atmósferas para aerofrenado ni aterrizajes.
* El modelo de navegación es un EKF por cuerpo, no un ajuste orbital global.
* La galaxia fuera del vecindario de Imperial no tiene datos estelares individuales.

## 14. Economía de contratos (`src/economy/`)

La nave trabaja como un **contratista**: una agencia o un consorcio (siempre ficticios) le encarga un trabajo y le paga contra **entregables verificables con el estado de la simulación**, como los pasos de la misión guiada. La tripulación compra en las estaciones lo que consume y paga averías, remolques y tasas de puerto. No hay puntajes, multiplicadores, medallas ni recompensas al azar: todo crédito (₡, entero) que entra o sale es un **asiento** del libro (`ledger.ts`) con su concepto, su fecha de misión (MT), su número de comprobante y el contrato al que se imputa. El saldo es siempre la suma de los asientos (test).

La economía **lee** la simulación y no cambia su física. Las únicas excepciones son acciones explícitas del jugador: comprar consumibles, pagar reparaciones, instalar mejoras y subir o bajar la carga de un contrato de transporte (que pesa y baja el Δv).

### 14.1 La información vale cuando llega

Es la regla central del juego (§4) expresada en dinero. Un hito de datos se **cumple** donde se mide (la masa de GJ 784 al salir del pliegue, las efemérides de Cierzo con σ < 150 000 km) y queda **a bordo**. **Vale** cuando lo recibe quien lo compró:

* **Entregado en el puerto** de la estación de entrega (al acoplar, por sus medios o remolcada): paga el total, más la prima por calidad si la tiene.
* **Transmitido** con la orden «Transmitir datos»: paga una fracción (el *factor de transmisión*, porque se envían productos comprimidos y no los registros crudos), y el cobro queda **pendiente hasta que la señal llega**, MT + d/c. De GJ 784 a Umbral son 3,22 años, casi siempre después del plazo, así que además se cobra la multa por demora.

Los cobros pendientes (datos transmitidos, regalías) se acreditan una sola vez, con la hora de llegada de la señal, aunque un salto de tiempo los pase de largo (test). Lo transmitido ya no se puede entregar en el puerto.

### 14.2 Contratos

Un contrato (`contracts.ts`) se guarda como datos: cliente, estación de entrega, anticipo, plazo y gracia, hitos con su pago, factor de transmisión, multa por día de demora con tope, política de abandono y seguro opcional. Sus condiciones, funciones puras sobre `sim`, se reconstruyen al cargar. Estados: ofrecido, aceptado, cumplido, vencido o rescindido. Después del plazo, la entrega se acepta con multa hasta la gracia; pasada la gracia, el contrato vence. Al vencer o rescindirlo se cobra lo entregado y, si el contrato lo dice, se devuelve la parte del anticipo no justificada.

| Tipo | Entregable (condición verificable) | Estado |
|---|---|---|
| Expedición Golondrina | Tránsito a GJ 784; masa de GJ 784 (σ < 1 % en `kb.starMass`); Cierzo observado con σ < 150 000 km (prima por σ); hipótesis de Ámbar resueltas (≥ 2, con evidencia de ≥ 2 instrumentos propios; prima si se resuelven las cuatro); regreso al puerto de partida; salvamento opcional de la Petrel (40 % de su valor declarado) | Implementado. Los `STEPS` de `mission.ts` siguen iguales; el contrato va encima |
| Efemérides | Un cuerpo con nombre observado con σ ≤ la pedida, o N planetas de un sistema sin planetas conocidos | Generado |
| Masa y radio estelar | σ relativa de la masa ≤ 0,5 % o 0,3 % y del radio ≤ 1 %. La masa la mide la salida del pliegue (≈ 0,1 %); el radio pide apuntar la cámara a la estrella desde dentro del sistema (diámetro aparente y distancia), porque el catálogo lo da con 10–15 %. Así no alcanza con pasar por la estrella en una escala: hay que observarla. Los contratos de masa aceptados antes de este cambio no piden el radio | Generado |
| Corredor | Umbral explícito para saltar con seguridad: masa ≤ 0,3 % y todos los planetas conocidos del sistema con σ ≤ 50 000 km (al menos dos, si los hay). Paga además una regalía por uso: cobros pendientes programados cada 120 días, hasta 10. Se programan una sola vez por contrato, con la primera entrega de sus datos | Generado |
| Transporte | La carga (kg) sube a bordo al aceptar y se paga al entregarla en la estación de destino. El viaje de la Albatros (relevo del depósito de Neptuno y regreso) es un transporte con entregas en `dep-neptuno` y `dep-tierra`, verificado con `flags['alb:neptuno']` y `flags['alb:vuelta']` | Generado y de guion |
| Investigación | Hipótesis resueltas con evidencia de ≥ 2 instrumentos | Dentro de la Expedición (es la única investigación del juego) |
| Salvamento | Objeto recuperado y entregado en el puerto (la Petrel) | Dentro de la Expedición |
| Despliegue | Sonda dejada en una órbita con tolerancias de a, e o altitud | **Diseñado, sin implementar**: las sondas de la simulación (`ProbeFlight`) vuelan hasta un blanco y se pierden; no tienen estado orbital que verificar. Hace falta una sonda o baliza como cuerpo propagado |
| Asistencia | Llegar junto a una nave sin propulsión y llevarla al puerto | **Diseñado, sin implementar**: no hay naves sin propulsión en la simulación (la Petrel es una sonda y entra como salvamento) |

**Tablón.** Cada estación ofrece de 3 a 5 contratos, que se renuevan cada 30 días MT. El tablón depende sólo de la estación, del período, de la nave y del catálogo: cada estrella usa su semilla fija (la misma familia de semillas que `procedural.ts`), así que dos partidas nuevas, o una guardada y cargada, ven las mismas ofertas (test). El tipo, el cuerpo, la precisión pedida, el pago y el plazo salen de esa semilla y de la dificultad: `D = 0,6·escalas + d/10 ly + factor espectral` (0 para las enanas M, 0,8 para gigantes, enanas blancas o marrones). El pago base se multiplica por 1 + D; el riesgo es bajo por debajo de 1,5 y alto desde 3.

Como aproximación declarada, el tablón sólo ofrece relevamientos posibles: el generador sabe cuántos planetas tiene el sistema.

**Estrellas múltiples.** El catálogo registra 267 sistemas con componentes (por ejemplo, 36 Ophiuchi: K2V+K1V+K5V), pero el generador modela una sola estrella, y la salida del pliegue mediría la masa de todo el sistema. Por eso el tablón no ofrece masa ni corredor para ellas: sólo efemérides de sus planetas y transporte. Si una estrella no admite ningún trabajo, cede su lugar a otra candidata, y el tablón sigue teniendo de 3 a 5 ofertas (test).

**Antecedentes.** Se registran los contratos cumplidos (a tiempo o no), los vencidos, los rescindidos y los remolques. Los contratos de más valor (≥ ₡ 100 000) y los corredores piden antecedentes, como en una licitación: «se requieren 2 levantamientos cumplidos a tiempo». La interfaz los muestra como un historial, no como un nivel.

**Saldo negativo.** Es deuda con la estación base. Mientras dura, el tablón sólo muestra contratos de bajo riesgo y la estación no vende mejoras. Nunca bloquea el juego.

### 14.3 Costos

Se cobra sólo cuando hay una transacción real (`costs.ts`):

* **Compras:** al acoplar se abre la cuenta de puerto. Lo que entregan las líneas en `stationService` (LH₂, hidracina, LH₂ y estructura de los tanques del brazo robótico) se factura al detenerse o completarse cada trasvase. Antes de empezar se muestra el costo estimado: en el botón, en el panel del depósito y, desde la sala de mando de la estación, en el registro al abrirse la línea. Los suministros que la estación repone se cobran por lo que subió la reserva de a bordo, porque acoplada se reponen solos y un salto de tiempo acoplado los extrapola.
* **Tasa de puerto:** por día acoplada, liquidada al desacoplar. Cubre amarre, umbilical y lo que la tripulación consume acoplada.
* **Reparaciones:** en el puerto, por componente que no está en servicio pleno (un componente degradado cuesta la mitad). El parche del dron en vuelo sólo gasta repuestos (30 % del precio), que se reponen y se pagan en el próximo puerto.
* **Reposición** de sondas, del dron perdido y del refrigerante (lazos y reserva).
* **Remolque:** factura al completarse en `stepTug`: fijo + horas desde el pedido + km hasta la nave. Si el contrato está asegurado, la póliza devuelve el siniestro menos la franquicia.
* **Dosis:** por encima de 250 mSv, la tripulación queda en licencia médica (30 días + 0,2 días por mSv de exceso) sin aceptar contratos nuevos. No hay multa en dinero.
* **Seguro opcional:** prima del 4 % del contrato al aceptar, o antes del primer hito acoplada en la estación de entrega. Cubre reparaciones y remolque, con una franquicia de ₡ 10 000.

La ebullición y el propulsante gastado de más no se cobran aparte: se pagan al reponerlos. La **liquidación** del contrato (en el informe de la expedición) suma lo cobrado y lo gastado imputado a él, por concepto, y muestra el propulsante a reponer. Lo que se repone en la escala donde termina un contrato se imputa a ese contrato. La carga inicial de la Expedición la provee el cliente.

| Precio | Umbral (frontera) | Selene | Depósitos | Estaciones de servicio |
|---|---|---|---|---|
| LH₂ | ₡ 2,00/kg | ₡ 1,20/kg | ₡ 1,00/kg | ₡ 1,40/kg |
| Hidracina | ₡ 20/kg | ₡ 12/kg | ₡ 12/kg | ₡ 15/kg |
| Soporte vital | ₡ 45/día·tripulante | ₡ 30 | ₡ 30 | ₡ 36 |
| Tasa de puerto | ₡ 600/día | ₡ 400/día | ₡ 150/día | ₡ 200/día |
| Remolque | ₡ 50 000 + ₡ 500/h + ₡ 0,05/km | ₡ 40 000 + ₡ 400/h + ₡ 0,04/km | ídem Selene | ₡ 45 000 + ₡ 450/h + ₡ 0,045/km |
| Reparaciones | ×1,5 | ×1 | ×1 | ×1,3 (robóticas) |

Umbral está a 3 ly de cualquier otra estación y trae casi todo por pliegue. Selene produce LH₂ con el hielo polar de la Luna. Las estaciones de servicio se abastecen desde los depósitos, así que el LH₂ y la hidracina llevan el flete, y sus reparaciones las hacen robots. Todos los valores salen de un solo objeto, `ECON` en `prices.ts`.

### 14.4 Mejoras

Pocas y realistas (`upgrades.ts`). Se pagan y se instalan acoplada: la nave queda retenida los días del trabajo, el MT corre (se salta si se puede) y la tasa de puerto también.

* **Tanque de LH₂ ampliado** (₡ 110 000, 6 días): 36 t en lugar de 30, con 900 kg de estructura. Cambian la inercia seca y la del propulsante.
* **Radiadores reforzados** (₡ 65 000, 3 días): perforan dos de cada cinco impactos; 350 kg.
* **Detector infrarrojo de bajo ruido** (₡ 45 000, 2 días): el ruido térmico baja al 60 %.
* **Dron de repuesto** (₡ 50 000, 1 día): queda listo si se pierde el primero; 180 kg.
* **Bahía de sondas ampliada** (₡ 40 000, 1 día): entran cuatro sondas; 60 kg.

`applyUpgrades` parte de la nave de serie (`selectShip`) y aplica las instaladas en orden, así que al cargar una partida SHIP y la inercia quedan iguales que al guardarla. Más masa seca es menos Δv con la misma carga (test). Con los paneles de serie, el sorteo de impactos no cambia.

### 14.5 Calibración

Verificada con estados sintéticos del recorrido de referencia (§9.1: ≈ 26 t de LH₂ con el encuentro final, ≈ 300 kg de hidracina, ≈ 40 días, un radiador parchado por el dron y reposición completa en Umbral al volver):

| Relación | Resultado |
|---|---|
| Expedición limpia (regreso por sus medios, Petrel recuperada, hipótesis resueltas): ganancia neta positiva que alcanza para una mejora intermedia | ≈ ₡ 287 000 netos; las mejoras intermedias cuestan ₡ 45 000–65 000 |
| La misma expedición remolcada desde 700 000 km: claramente menor, no ruinosa | ≈ ₡ 215 000 (≈ 75 % de la limpia; el remolque cuesta ≈ ₡ 90 000 y ahorra ≈ 7 t de LH₂) |
| Llenar los 30 t de LH₂ en Umbral: parte significativa del contrato (15–35 %) | ₡ 60 000 contra ₡ 280 000: ≈ 21 % |
| Transmitir los datos de GJ 784 en vez de traerlos | El 35 % de su valor, 3,22 años después, y con multa por demora (tope ₡ 40 000) |

Pagos de la Expedición: anticipo ₡ 60 000; tránsito ₡ 30 000, masa ₡ 40 000, Cierzo ₡ 50 000, Ámbar ₡ 60 000, regreso ₡ 40 000; primas por calidad de hasta el 25 % en Cierzo y Ámbar; Petrel ₡ 60 000. Plazo: 365 días con 365 de gracia y ₡ 400 por día de demora. Saldo de apertura: ₡ 20 000.

### 14.6 Guardado y partidas viejas

La economía (libro, contratos, antecedentes, mejoras, licencia, cuenta de puerto) se guarda con la partida desde la versión 3. Una partida de antes (v ≤ 2) recibe una economía coherente con su progreso: el saldo de apertura, el contrato del guion aceptado en MT 0 con su anticipo, y los hitos que `mission.done` (o las banderas de la Albatros) ya registran, cumplidos y acreditados una sola vez. Lo que todavía no se entregó físicamente (la Petrel sin volver al puerto) queda a bordo. El viaje libre empieza sin contrato, con el saldo de apertura. El autoguardado de `main.ts` no cambia: todo vive dentro de `sim`.
