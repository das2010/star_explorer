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

Las pruebas (Node 22+, sin dependencias extra) cubren conservación de energía y momento angular, Tsiolkovsky, equilibrio térmico, tiempo de luz, ruido instrumental, invariantes del pliegue (ε conservada, ciclos sin ganancia, deriva isopotencial → masa), bloqueo por marea, aceleración temporal, consumo de actitud y guardado/restauración determinista.

## Datos

* `src/data/catalog.json`: 3 369 estrellas reales del mapa galáctico de Imperial, con posición 3D reconstruida (`npm run catalog` lo regenera desde `../imperial/src/data/galaxy.json`).
* Los sistemas planetarios de HR 7703 y GJ 784 son **generados para la misión** (ficticios); el catálogo no registra planetas confirmados en esas estrellas.

## Controles

| Acción | Teclas |
|---|---|
| Rotar | W/S cabeceo · A/D guiñada · Q/E rolido |
| Trasladar (RCS) | H/N adelante/atrás · J/L izquierda/derecha · I/K arriba/abajo |
| Motor principal | Shift/Ctrl acelerador · Z máximo · X corte |
| Asistentes | T mantener · R anular rotación · B prógrado · G retrógrado |
| Tiempo | , más lento · . más rápido · / ×1 |
| Vista | V cabina/exterior · F, +, − campo visual |
