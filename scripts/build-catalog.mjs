// Construye src/data/catalog.json a partir del mapa galáctico de Imperial.
//
// Imperial proyecta cada estrella real (l, b, d de SIMBAD / NASA Exoplanet Archive)
// sobre un plano de juego con (scripts/fetch_stars.py, galactic_to_game):
//   d_plane = d·|cos b| ; r = min(240, 240·d_plane/70) px
//   x = 750 − r·cos l ; y = 500 − r·sin l ; z = 0.5·d·sin b
// Acá invertimos esa proyección para recuperar posiciones heliocéntricas 3D en años luz.
// La dirección (l) se conserva aun con el radio recortado a 240 px; la distancia se toma de distanceLy.
// Incertidumbre de reconstrucción: z se redondeó a 0.1 → σ(sin b) ≈ 0.1/d; x,y a 0.1 px → σ(l) ≈ 0.1/r.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const argPath = process.argv.slice(2).find(a => !a.startsWith('--'));
const src = argPath ?? resolve(here, '../../imperial/src/data/galaxy.json');
const out = resolve(here, '../src/data/catalog.json');
const g = JSON.parse(readFileSync(src, 'utf8'));

const SOL_X = 750, SOL_Y = 500;
const stars = [];
for (const s of g.systems) {
  const d = s.distanceLy ?? 0;
  const c = s.coordinates;
  let X = 0, Y = 0, Z = 0, sigma = 0;
  if (d > 0) {
    const dx = c.x - SOL_X, dy = c.y - SOL_Y;
    const rpx = Math.hypot(dx, dy);
    const sinb = Math.max(-1, Math.min(1, (2 * (c.z ?? 0)) / d));
    const cosb = Math.sqrt(1 - sinb * sinb);
    const l = rpx > 1e-9 ? Math.atan2(-dy, -dx) : 0;
    X = d * cosb * Math.cos(l);
    Y = d * cosb * Math.sin(l);
    Z = d * sinb;
    const sl = rpx > 0 ? 0.05 / rpx : 0.5;
    const sb = Math.min(1, 0.1 / d);
    sigma = d * Math.hypot(sl, sb);
  }
  stars.push({
    id: s.id,
    name: s.name,
    spec: s.spectralType || '',
    d: +d.toFixed(3),
    p: [+X.toFixed(4), +Y.toFixed(4), +Z.toFixed(4)],
    sp: +sigma.toFixed(4),
    exo: !!s.hasExoplanets,
    pl: s.planetNames ?? undefined,
    nb: s.neighborhood,
    comp: s.stellarComponents?.map(k => ({ id: k.id, name: k.name, spec: k.spectralType, m: k.massSol, a: k.separationAu, P: k.periodYr })),
  });
}
const doc = {
  provenance: {
    source: 'imperial/src/data/galaxy.json (generado por imperial/scripts/fetch_stars.py desde SIMBAD + NASA Exoplanet Archive)',
    frame: 'Heliocéntrico galáctico: +X hacia el centro galáctico (l=0), +Y hacia l=90°, +Z hacia el polo norte galáctico. Unidad: año luz.',
    method: 'Proyección inversa del plano de juego de Imperial. sp = incertidumbre 1σ de la reconstrucción (ly), no la del catálogo original.',
    generated: new Date().toISOString().slice(0, 10),
  },
  stars,
};
writeFileSync(out, JSON.stringify(doc));
console.log(`catalog.json: ${stars.length} estrellas`);

if (process.argv.includes('--pairs')) {
  const dist = (a, b) => Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]);
  const isGK = s => /^[GK]\d/.test(s.spec) && /V/.test(s.spec) && !/I{2,}/.test(s.spec);
  const isKMe = s => /^(K|M|dM)/.test(s.spec);
  for (const h of stars.filter(s => isGK(s) && !s.exo && s.d > 8 && s.d < 40)) {
    const nn = stars.filter(o => o !== h).map(o => [o, dist(h, o)]).sort((a, b) => a[1] - b[1]).slice(0, 4);
    const cand = nn.filter(([o, dd]) => dd > 2.5 && dd < 7 && isKMe(o) && !o.exo);
    if (cand.length) console.log(h.name, h.spec, h.d, '→', nn.map(([o, dd]) => `${o.name}(${o.spec},${o.exo ? 'exo' : '-'}) ${dd.toFixed(2)}`).join(' | '));
  }
}
