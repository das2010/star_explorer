// Costo de GPU de la superficie y la atmósfera magnética de la estrella, con la estrella llenando la pantalla (vista
// exterior a 1,6 radios, como estrella-limbo): con todo, sin la atmósfera (bucles, prominencias, cromosfera) y la
// superficie de antes de los bucles no se puede reconstruir, así que la referencia es «sin atmósfera».
globalThis.__ext = true;
globalThis.__reps ??= 3;
globalThis.__antes = async (S, D, wait) => {
  const s0 = await fetch('/dev/shots/estrella-limbo.js').then(r => r.text());
  await new (Object.getPrototypeOf(async function () {}).constructor)('D', 'wait', s0)(D, wait);
  if (globalThis.__limboOpts) await window.__limbo(globalThis.__limboOpts);
};
globalThis.__configs = (S) => {
  const sv = [...S.starVis.values()][0];
  const off = () => { const lod = sv.setLod; sv.setLod = (px) => { lod(px); sv.mesh.material.uniforms.uAtmo.value = 0; for (const c of sv.mesh.children) c.visible = false; }; return () => { sv.setLod = lod; }; };
  const sinCascara = () => { const lod = sv.setLod; sv.setLod = (px) => { lod(px); for (const c of sv.mesh.children) c.visible = false; }; return () => { sv.setLod = lod; }; };
  const sinDisco = () => { const lod = sv.setLod; sv.setLod = (px) => { const v = lod(px); sv.mesh.material.uniforms.uNLoops.value = 0; sv.mesh.material.uniforms.uNProms.value = 0; return v; };
    const n = [sv.mesh.material.uniforms.uNLoops.value, sv.mesh.material.uniforms.uNProms.value];
    return () => { sv.setLod = lod; sv.mesh.material.uniforms.uNLoops.value = n[0]; sv.mesh.material.uniforms.uNProms.value = n[1]; }; };
  return [['con atmósfera', () => () => {}], ['sin atmósfera', off], ['sin cáscara', sinCascara], ['sin bucles (en ninguna)', sinDisco]];
};
const s1 = await fetch('/dev/shots/medir-gpu-pasadas.js').then(r => r.text());
await new (Object.getPrototypeOf(async function () {}).constructor)('D', 'wait', s1)(D, wait);
