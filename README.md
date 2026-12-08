# Star - Explorer

Simulador de exploración espacial para un jugador: pilotás la *Golondrina*, una nave científica con motor de pliegue hiperlumínico, desde la estación Umbral (HR 7703) hasta GJ 784, a 3,22 años luz, para investigar una luna con calor inexplicable y averiguar qué le pasó a la sonda *Petrel*.

**Diseño completo, contrato científico y reglas del motor:** [docs/DESIGN.md](docs/DESIGN.md)

## Ejecutar

```powershell
npm install
npm run dev
```

Abrir http://localhost:5173. Requiere un navegador con WebGL.

## Verificar

```powershell
npm test
npm run typecheck
```

Las pruebas (Node 22+, sin dependencias extra) cubren conservación de energía y momento angular, Tsiolkovsky, equilibrio térmico, tiempo de luz, ruido instrumental, invariantes del pliegue (ε conservada, ciclos sin ganancia, deriva isopotencial → masa), bloqueo por marea, aceleración temporal, consumo de actitud y guardado/restauración determinista. `tests/economy.test.ts` verifica la contabilidad (saldo = suma de los asientos, cobros pendientes acreditados una vez), los hitos, la transmisión con demora de luz, las compras, el remolque, el tablón determinista, la migración de partidas viejas, las mejoras y la calibración de la Expedición Golondrina.

## Recursos estáticos y arranque

Los mapas de superficie del exterior y las cajas redondeadas de naves, depósitos y estaciones se entregan precalculados en `public/generated`: PNG sin pérdida y geometrías comprimidas sin cuantizar posiciones, normales, UV ni índices. Los materiales de microrrelieve comparten programas por tipo de superficie y conservan sus parámetros individuales. No se reduce la calidad gráfica ni la precisión de la simulación.

Las fábricas reutilizan los píxeles en memoria, con transformaciones UV independientes para cada consumidor; las geometrías se copian antes de transformarlas. La caché persistente del navegador admite hasta 96 MiB de archivos, verifica SHA-256 y elimina revisiones anteriores. Sólo trabaja durante el arranque. Si falta un recurso, está dañado o cambió el código, se utiliza el generador procedural correspondiente. Si el navegador bloquea el almacenamiento, se carga desde la red.

Después de cambiar código TypeScript de `src`, las dependencias o el generador, regenerar el paquete con `npm run dev` activo en otra terminal:

```powershell
npm run assets:bake
npm run assets:check
npm run assets:verify
```

El generador necesita Node 22+ y Chrome o Edge (variable `CHROME` para otra ubicación). `assets:check` comprueba revisión e integridad sin navegador; `assets:verify` compara los recursos restaurados píxel a píxel y byte a byte, y prueba caché, corrupción y almacenamiento bloqueado en un perfil aislado. El paquete se incluye en `npm run build`. En desarrollo, `http://localhost:5173/?procedural` permite comprobar el arranque sin el paquete ni la caché persistente; mantiene la reutilización en memoria.

## Datos

* `src/data/catalog.json`: 3 369 estrellas reales del mapa galáctico de Imperial, con posición 3D reconstruida (`npm run catalog` lo regenera desde `../imperial/src/data/galaxy.json`).
* Los sistemas planetarios de HR 7703 y GJ 784 son **generados para la misión** (ficticios); el catálogo no registra planetas confirmados en esas estrellas.
* En el Sistema Solar, además de Selene y los depósitos de los puntos de Lagrange, hay una **estación de servicio automática** (ficticia) en órbita de cada planeta y de cada luna principal, salvo la Luna (tiene a Selene) y Fobos y Deimos (no admiten órbitas estables). Venden propulsante, suministros y refrigerante, reparan y tienen baliza; no tienen tablón de contratos.

## Cabina

Se juega sentado en la cabina, a pantalla completa: parabrisas panorámico, consola frontal con los instrumentos principales y consolas laterales.

* **Frente izquierdo:** objetivo (distancia, velocidad relativa, cierre, estado del encuentro o del acople).
* **Centro:** pantalla táctica con contactos del modelo, incertidumbre, trayectoria y vectores.
* **Frente derecho:** estado de la nave (potencia, energía, propulsante, temperaturas, advertencias).
* **Fascia:** empuje solicitado y aplicado, modo de propulsión, asistentes, preparación del pliegue, misión o mensajes y cronómetro. Cuando el piloto IA está esperando una ventana, la fascia y el HUD muestran el aviso «⏩ Saltar N días» (Mayús + . o NAV [1]); el salto omite la espera, no cambia la fecha de partida que eligió la IA y se hace de a una etapa por vez.
* **Botonera y pedestal:** asistentes de actitud y traslación, aceleración temporal, radiadores, lidar, radar, fijación de posición y pulsadores protegidos de desacople, formación del campo y aborto.
* **Consolas:** 1 navegación (NAV, PLIEGUE, CARTA) · 2 sistemas · 3 ciencia · 4 bitácora (misión y registro).
* **Contratos y créditos:** la nave trabaja por contrato y cobra en créditos (₡) contra entregables verificables: los datos valen al entregarlos en el puerto, o una fracción transmitidos, cuando llega la señal. En la bitácora están el saldo, los contratos con sus hitos, los cobros pendientes y el libro. Acoplada, también el tablón de la estación, las compras, las reparaciones y las mejoras ([docs/DESIGN.md §14](docs/DESIGN.md)).
* **Ajustes del juego:** pulsador ⚙ AJUSTES del tablero, a la derecha de la alarma maestra (o tecla O). Abre un panel con nivel de ayuda, sonido y volumen, sonificación, movimiento de cámara, sensibilidad y sentido del arrastre para mirar, modo técnico, gráficos (niveles de calidad Baja/Media/Alta/Ultra, resolución de render 50–150 %, sombras, partículas, manchas y polvo del vidrio, reflejos del tablero (no / pantallas / completos), resplandor del sol, brillo, campo visual, límite de cuadros, suavizado MSAA y contador de rendimiento), guardar o cargar la expedición y la lista de controles. La simulación queda en pausa mientras está abierto.

## Controles

| Acción | Teclas y ratón |
|---|---|
| Rotar | W/S cabeceo · A/D guiñada · Q/E rolido · arrastrar el controlador del apoyabrazos derecho: arriba/abajo cabeceo, lados guiñada, Alt + lados rolido (vuelve al centro al soltar) |
| Trasladar (RCS) | H/N adelante/atrás · J/L izquierda/derecha · I/K arriba/abajo |
| Motor principal | Shift/Ctrl acelerador · Z máximo · X corte · arrastrar el mando de empuje del apoyabrazos izquierdo |
| Asistentes | T mantener · R anular rotación · B prógrado · G retrógrado · botonera bajo las pantallas |
| Objetivo | Tab: el siguiente contacto (por distancia) · clic sobre un contacto en el cielo (cabina o vista exterior) · lista en la consola NAV |
| Piloto IA | Y (o la tecla PILOTO IA del tablero): con una estación o sonda como objetivo, va hasta ella y acopla o mantiene la estación; con un planeta o luna, orienta la proa y la sigue · cualquier mando manual lo desconecta |
| Tiempo | , más lento · . más rápido · / ×1 |
| Mirar | arrastrar con el ratón (o botón derecho): la cabeza gira sobre el cuello, con paralaje · rueda: inclinarse hacia donde mirás · C vista libre (Esc la suelta) · doble clic o Esc: al frente |
| Consolas | se iluminan al mirarlas; 1–4 o clic simple para abrirlas; la misma tecla o Esc vuelve al frente |
| Operar | clic en botones, interruptores, pantallas y lámpara de ALARMA (reconoce la alarma) |
| Vista | V cabina/exterior · F, +, − campo visual (telescopio) · M modo técnico |
| Vista exterior | arrastrar: orbitar · rueda: distancia · doble clic en una parte: centrarla · Esc: vista completa |
| Ajustes | O (o el pulsador ⚙ AJUSTES del tablero) · Esc para cerrar |
| Parasol | P, o arrastrar la barra del parasol enrollable del parabrisas |

En modo Asistido, la cabina señala en cian el control que pide el paso actual de la misión, y la pantalla de misión dice qué hacer y dónde. Al pasar el cursor por cualquier control aparece una ayuda con su efecto y su atajo. El HUD muestra el horizonte local de la referencia con el rumbo y el cabeceo.

Mientras se opera una consola, los mandos de vuelo del teclado quedan bloqueados (Esc para volver). El movimiento de cámara (respuesta al empuje, vibración) se ajusta en el panel de ajustes.
