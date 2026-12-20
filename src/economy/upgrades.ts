// Mejoras de la nave: pocas y realistas, instaladas en un puerto con su tiempo de trabajo acoplado. Cada una modifica la
// especificación activa (SHIP) de forma explícita: `applyUpgrades` parte de la nave de serie (selectShip) y aplica las
// instaladas, así que al cargar una partida SHIP queda igual que al guardarla. Más masa seca es menos Δv: la física la
// cobra sola (shipMass, fsDv e inertia leen SHIP).
import { SHIP, selectShip } from '../ship/config.ts';
import type { ShipModel, ShipSpec } from '../ship/config.ts';
import { ECON } from './prices.ts';

export interface UpgradeDef {
  id: keyof typeof ECON.upgrades;
  name: string; desc: string;
  /** Dónde se ofrece (los depósitos automáticos no instalan) y para qué naves. */
  stations: string[]; ships: ShipModel[];
  apply: (S: ShipSpec) => void;
}

export const UPGRADES: UpgradeDef[] = [
  {
    id: 'tanque', name: 'Tanque de LH₂ ampliado (+6 t)', stations: ['umbral', 'selene'], ships: ['golondrina'],
    desc: 'Un tramo de 2,5 m más en el tanque principal: 36 t de LH₂ en lugar de 30, con 900 kg de estructura y aislamiento. Lleno da ≈ 0,5 km/s más; con la misma carga, un poco menos (más masa seca). Cambia la inercia.',
    apply: S => {
      const k = (S.lh2Max + 6_000) / S.lh2Max;
      S.lh2Max += 6_000; S.dryMass += 900;
      // la estructura nueva, un anillo de 3,1 m de radio a ≈ 9 m del centro de masa (Steiner); el LH₂, un cilindro más
      // largo: el rolido crece con la masa y el cabeceo y la guiñada algo más (la longitud entra al cuadrado)
      S.inertiaDry = [S.inertiaDry[0] + 900 * 3.1 ** 2, S.inertiaDry[1] + 900 * 9 ** 2, S.inertiaDry[2] + 900 * 9 ** 2];
      S.inertiaPropFull = [S.inertiaPropFull[0] * k, S.inertiaPropFull[1] * k ** 2, S.inertiaPropFull[2] * k ** 2];
    },
  },
  {
    id: 'radiadores', name: 'Radiadores reforzados', stations: ['umbral', 'selene'], ships: ['golondrina', 'albatros', 'hornero'],
    desc: 'Paneles con una lámina de Whipple delante de los tubos del lazo: de cada cinco impactos de polvo que los alcanzan, sólo dos perforan. 350 kg más.',
    apply: S => { S.radArmor = 0.4; S.dryMass += 350; },
  },
  {
    id: 'ir', name: 'Detector infrarrojo de bajo ruido', stations: ['selene', 'umbral'], ships: ['golondrina', 'albatros', 'hornero'],
    desc: 'Matriz de HgCdTe enfriada más fría: el ruido de la temperatura medida baja al 60 %. Las series térmicas de Ámbar convergen antes.',
    apply: S => { S.irNoise = 0.6; },
  },
  {
    id: 'dron', name: 'Dron de repuesto', stations: ['umbral', 'selene'], ships: ['golondrina', 'albatros', 'hornero'],
    desc: 'Un segundo dron de servicio en la bahía: si el primero se pierde, el de repuesto queda listo. 180 kg con su cuna.',
    apply: S => { S.dryMass += 180; },
  },
  {
    id: 'sondas', name: 'Bahía de sondas ampliada (+2)', stations: ['umbral', 'selene'], ships: ['golondrina', 'albatros', 'hornero'],
    desc: 'Dos lanzadores más: entran cuatro sondas de muestreo. Se entrega con las dos sondas nuevas. 60 kg de estructura.',
    apply: S => { S.probesMax = 4; S.dryMass += 60; },
  },
];

export const upgradeDef = (id: string) => UPGRADES.find(u => u.id === id) ?? null;
export const upgradePrice = (id: string) => ECON.upgrades[id as keyof typeof ECON.upgrades]?.price ?? 0;
export const upgradeDays = (id: string) => ECON.upgrades[id as keyof typeof ECON.upgrades]?.days ?? 0;

/** Especificación activa = la nave de serie más las mejoras instaladas (en orden de instalación). */
export function applyUpgrades(model: ShipModel, ids: readonly string[]) {
  selectShip(model);
  for (const id of ids) upgradeDef(id)?.apply(SHIP);
}
