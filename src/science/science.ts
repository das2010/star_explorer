// Investigación: hipótesis, predicciones y evidencia. La evidencia sólo surge de mediciones.
export type HypStatus = 'abierta' | 'apoyada' | 'fuertemente apoyada' | 'debilitada' | 'descartada';

export interface Hypothesis { id: string; title: string; claim: string; prediction: string; score: number; status: HypStatus }
export interface Evidence { id: string; t: number; instrument: string; text: string; effects: Record<string, number>; value: number }

export interface ScienceBoard {
  subject: string;
  hypotheses: Hypothesis[];
  evidence: Evidence[];
  notes: string[];
  irSamples: { t: number; tHot: number; sig: number; eclipsed: boolean; meanAnomalyDeg: number }[];
  dataValue: number;           // valor científico acumulado
  conclusion: string | null;
}

export function newScienceBoard(): ScienceBoard {
  return {
    subject: 'Ámbar — emisión térmica inesperada (informe Petrel, hace 3,4 años)',
    hypotheses: [
      { id: 'H1', title: 'Artefacto de iluminación', claim: 'El “calor” es luz estelar reflejada o un albedo bajo local.', prediction: 'Durante el eclipse por Cierzo la zona caliente debería enfriarse a < 60 K en minutos.', score: 0, status: 'abierta' },
      { id: 'H2', title: 'Calor residual de un impacto', claim: 'Un impacto reciente dejó una región tibia que se enfría.', prediction: 'Zona circular, sin gases; temperatura constante a lo largo de la órbita.', score: 0, status: 'abierta' },
      { id: 'H3', title: 'Calentamiento de marea', claim: 'La excentricidad forzada por la resonancia 2:1 con Plomo flexiona Ámbar y disipa calor.', prediction: 'e > 0,005 sostenida; período de Plomo ≈ 2× el de Ámbar; temperatura que varía con la fase orbital.', score: 0, status: 'abierta' },
      { id: 'H4', title: 'Océano interno y criovulcanismo', claim: 'Agua líquida bajo el hielo escapa por fracturas del polo sur.', prediction: 'Pluma de H₂O; sales en los granos; campo magnético inducido.', score: 0, status: 'abierta' },
    ],
    evidence: [], notes: [], irSamples: [], dataValue: 0, conclusion: null,
  };
}

export function addEvidence(b: ScienceBoard, e: Omit<Evidence, 'id'> & { key?: string }): boolean {
  const id = e.key ?? `${e.instrument}:${e.text.slice(0, 40)}`;
  if (b.evidence.some(x => x.id === id)) return false;
  b.evidence.push({ ...e, id });
  b.dataValue += e.value;
  recompute(b);
  return true;
}

export function recompute(b: ScienceBoard) {
  for (const h of b.hypotheses) {
    h.score = b.evidence.reduce((s, e) => s + (e.effects[h.id] ?? 0), 0);
    h.status = h.score <= -3 ? 'descartada' : h.score < 0 ? 'debilitada' : h.score >= 4 ? 'fuertemente apoyada' : h.score >= 1.5 ? 'apoyada' : 'abierta';
  }
}

/** Interpreta una medición térmica de Ámbar. */
export function onAmbarThermal(b: ScienceBoard, t: number, th: { tHot?: number; tHotSig: number; tPoleExpected: number; eclipsed: boolean; tDisk: number }, meanAnomalyDeg: number) {
  if (th.tHot === undefined) {
    b.notes.push(`${fmtT(t)} IR: disco de Ámbar ${th.tDisk.toFixed(0)} K; zona polar no resuelta (acercarse a < 3 Gm).`);
    return;
  }
  b.irSamples.push({ t, tHot: th.tHot, sig: th.tHotSig, eclipsed: th.eclipsed, meanAnomalyDeg });
  const excess = th.tHot - th.tPoleExpected;
  if (excess > 4 * th.tHotSig) {
    addEvidence(b, { key: 'ir-excess', t, instrument: 'IR', value: 10, text: `Polo sur a ${th.tHot.toFixed(0)} ± ${th.tHotSig.toFixed(0)} K; la iluminación sola explicaría ${th.tPoleExpected.toFixed(0)} K.`, effects: { H2: 0.5, H3: 0.5, H4: 0.5 } });
  }
  if (th.eclipsed && excess > 4 * th.tHotSig) {
    addEvidence(b, { key: 'ir-eclipse', t, instrument: 'IR (eclipse)', value: 25, text: `Durante el eclipse la zona sigue a ${th.tHot.toFixed(0)} K: el calor no es luz reflejada.`, effects: { H1: -5, H3: 1, H4: 1 } });
  }
  // variación con la fase: dos muestras separadas > 60° de anomalía media con diferencia significativa
  const s = b.irSamples;
  for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length; j++) {
    const dphi = Math.abs(((s[i].meanAnomalyDeg - s[j].meanAnomalyDeg + 540) % 360) - 180);
    const dT = Math.abs(s[i].tHot - s[j].tHot);
    if (dphi > 60 && dT > 3 * Math.hypot(s[i].sig, s[j].sig)) {
      addEvidence(b, { key: 'ir-series', t, instrument: 'IR (serie)', value: 20, text: `La temperatura polar cambia ${dT.toFixed(0)} K entre fases orbitales separadas ${dphi.toFixed(0)}°: el calor sigue a la órbita.`, effects: { H2: -3, H3: 2.5 } });
      return;
    }
  }
}

export function onAmbarOrbit(b: ScienceBoard, t: number, e: number, eSig: number, periodRatio: number | null) {
  if (e > 3 * eSig && e > 0.005) {
    addEvidence(b, { key: 'ecc', t, instrument: 'Astrometría/radar', value: 15, text: `Excentricidad de Ámbar e = ${e.toFixed(4)} ± ${eSig.toFixed(4)}: no circularizada pese a las mareas → forzada.`, effects: { H3: 1.5 } });
  }
  if (periodRatio !== null && Math.abs(periodRatio - 2) < 0.02) {
    addEvidence(b, { key: 'resonance', t, instrument: 'Astrometría', value: 10, text: `Plomo/Ámbar: razón de períodos ${periodRatio.toFixed(3)} ≈ 2 (resonancia de movimiento medio).`, effects: { H3: 1.5 } });
  }
}

export function onAmbarSpectrum(b: ScienceBoard, t: number, species: { name: string; snr: number }[], geometry: string) {
  const names = species.map(s => s.name);
  if (names.includes('H₂O')) addEvidence(b, { key: 'spec-h2o', t, instrument: 'Espectrómetro', value: 20, text: `Vapor de agua en la pluma del polo sur (${geometry}).`, effects: { H2: -2, H4: 2, H1: -1 } });
  if (names.includes('CO₂') || names.includes('NH₃')) addEvidence(b, { key: 'spec-vol', t, instrument: 'Espectrómetro', value: 10, text: `CO₂/NH₃ en la pluma: volátiles del interior.`, effects: { H4: 1 } });
  if (names.includes('CH₄') || names.includes('H₂')) addEvidence(b, { key: 'spec-hydro', t, instrument: 'Espectrómetro', value: 15, text: `Trazas de ${names.filter(n => n === 'CH₄' || n === 'H₂').join(' y ')}: compatibles con química hidrotermal — no son evidencia de vida.`, effects: { H4: 0.5 } });
}

export function onProbeSample(b: ScienceBoard, t: number, species: string[], speedKms: number) {
  addEvidence(b, { t, instrument: 'Sonda de muestreo', value: 30, text: `Granos de la pluma con NaCl: el agua estuvo en contacto con roca (océano salado). Paso a ${speedKms.toFixed(1)} km/s.`, effects: { H4: 2.5, H2: -1 } });
  if (species.includes('SiO₂ (nanogranos)')) addEvidence(b, { t, instrument: 'Sonda de muestreo', value: 35, text: 'Nanogranos de sílice: requieren agua a > 90 °C en contacto con roca → actividad hidrotermal en el fondo oceánico. Indicio de habitabilidad, no de vida.', effects: { H4: 1.5, H3: 0.5 } });
}

export function onInduced(b: ScienceBoard, t: number, response: number, sig: number, source: string) {
  if (response > 3 * sig) addEvidence(b, { t, instrument: `Magnetómetro (${source})`, value: 25, text: `Campo inducido con respuesta ${response.toFixed(2)} ± ${sig.toFixed(2)}: hay una capa conductora global → océano salado.`, effects: { H4: 2 } });
}

export function onPetrelData(b: ScienceBoard, t: number) {
  addEvidence(b, { t, instrument: 'Registro Petrel', value: 40, text: 'Tres años de datos de la Petrel: la temperatura polar oscila con la órbita de Ámbar y los impactos de polvo crecían en cada periastro: el toro de Ámbar la silenció.', effects: { H3: 1.5, H2: -1 } });
}

const fmtT = (t: number) => `t+${(t / 3600).toFixed(1)} h`;
