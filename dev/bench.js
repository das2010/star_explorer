// Banco de medición de rendimiento (sólo en desarrollo). Se carga desde la consola de la página en `npm run dev`:
//   eval(await fetch('/dev/bench.js').then(r => r.text())); await __bench.run('nombre', 6000)
// Mide por cuadro: CPU de la simulación, la cabina, la escena (incluye las pasadas) y los paneles; tiempo de GPU de las
// pasadas (EXT_disjoint_timer_query_webgl2); llamadas de dibujo y triángulos; e intervalo entre cuadros. Desactiva la
// resolución dinámica mientras mide (usa la misma consulta de GPU) para comparar a resolución fija.
(() => {
  if (window.__bench) return;
  const B = window.__bench = { on: false, s: {}, wrapped: new WeakSet() };
  const push = (k, v) => { (B.s[k] ??= []).push(v); };
  const wrap = (obj, name, key) => {
    if (!obj || B.wrapped.has(obj[name])) return;
    const f = obj[name];
    const g = function (...a) { if (!B.on) return f.apply(this, a); const t = performance.now(); const r = f.apply(this, a); push(key, performance.now() - t); return r; };
    B.wrapped.add(g); obj[name] = g;
  };
  B.attach = () => {
    const sc = __sc(), sim = __se();
    wrap(sc, 'render', 'escena'); wrap(__ck(), 'update', 'cabina'); wrap(__pn(), 'render', 'paneles'); wrap(sim, 'advance', 'sim');
    if (!B.gpuWrapped) {
      B.gpuWrapped = true;
      const gl = sc.renderer.getContext(), ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'), pend = [];
      const passes = sc.passes.bind(sc);
      sc.passes = () => {
        if (!B.on) return passes();
        sc.renderer.info.autoReset = false; sc.renderer.info.reset();
        let q = null;
        if (ext && !B.detail) { q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); }
        passes();
        if (q) { gl.endQuery(ext.TIME_ELAPSED_EXT); pend.push(q); }
        push('llamadas', sc.renderer.info.render.calls); push('triángulos (k)', sc.renderer.info.render.triangles / 1000);
        sc.renderer.info.autoReset = true;
        while (pend.length && gl.getQueryParameter(pend[0], gl.QUERY_RESULT_AVAILABLE)) {
          const qq = pend.shift(); const ns = gl.getQueryParameter(qq, gl.QUERY_RESULT); gl.deleteQuery(qq);
          if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) push('GPU', ns / 1e6);
        }
      };
    }
  };
  // detalle: tiempo de GPU de cada llamada a renderer.render, según la capa de la cámara y el destino
  // (no se puede anidar con la consulta de las pasadas: con detalle, la total es la suma)
  B.detail = false;
  B.attachDetail = () => {
    if (B.detailWrapped) return; B.detailWrapped = true;
    const sc = __sc(), r = sc.renderer, gl = r.getContext(), ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'), pend = [];
    const render = r.render.bind(r);
    r.render = (scene, cam) => {
      if (!B.on || !B.detail || !ext) return render(scene, cam);
      const rt = r.getRenderTarget();
      const key = 'gpu:' + (rt ? (rt.isWebGLCubeRenderTarget || rt.texture?.mapping ? 'entorno/cubo' : `rt ${rt.width}x${rt.height}`) : `capas ${cam.layers.mask}`) + (scene.overrideMaterial ? ' (override)' : '') + (r.shadowMap.needsUpdate ? ' +sombras' : '');
      const q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); render(scene, cam); gl.endQuery(ext.TIME_ELAPSED_EXT); pend.push([key, q]);
      while (pend.length && gl.getQueryParameter(pend[0][1], gl.QUERY_RESULT_AVAILABLE)) { const [k, qq] = pend.shift(); const ns = gl.getQueryParameter(qq, gl.QUERY_RESULT); gl.deleteQuery(qq); push(k, ns / 1e6); }
    };
  };
  // OJO (dic 2026): en Chrome sobre ANGLE/D3D11 gl.finish NO espera a la placa: devuelve con los comandos en cola. Los
  // primeros 10–20 cuadros de un bucle sincrónico salen 3–4 veces más rápidos que el régimen sostenido y la mediana
  // cae de un lado o del otro según el caso. Para comparar costos de GPU usar dev/shots/medir-gpu-pasadas.js (consultas
  // de temporizador por pasada con el bucle real, alternando configuraciones).
  /**
   * Medición sincrónica (la que vale): dibuja n cuadros seguidos (cabina + escena con sus pasadas), espera a la GPU en
   * cada uno (gl.finish) y mide el tiempo total. No depende de la cadencia de requestAnimationFrame, que el navegador
   * reduce en paneles en segundo plano. La simulación no avanza: es la misma imagen n veces.
   */
  B.measure = (name, n = 60, detail = false) => {
    B.detail = detail; if (detail) B.attachDetail();
    B.attach();
    const sc = __sc(), ck = __ck(), pn = __pn(), sim = B.sim ?? __se(), gl = sc.renderer.getContext();
    const dyn = sc.dynRes; sc.dynRes = false; sc.applyScale?.(1);
    for (let i = 0; i < 5; i++) { ck.update(sim, 1 / 60, performance.now() / 1000, pn.prefs.technical, sc.external); sc.render(sim, 1 / 60); }
    gl.finish();
    B.s = {}; B.on = true;
    for (let i = 0; i < n; i++) {
      const t0 = performance.now();
      ck.update(sim, 1 / 60, performance.now() / 1000, pn.prefs.technical, sc.external);
      sc.render(sim, 1 / 60);
      gl.finish();
      push('cuadro (CPU+GPU)', performance.now() - t0);
    }
    B.on = false;
    // las consultas pendientes ya terminaron: se recogen
    B.on = true; sc.render(sim, 1 / 60); gl.finish(); B.on = false;
    sc.dynRes = dyn;
    const med = a => { const o = [...a].sort((x, y) => x - y); return o[o.length >> 1]; };
    const p95 = a => { const o = [...a].sort((x, y) => x - y); return o[Math.min(o.length - 1, Math.floor(o.length * 0.95))]; };
    const tot = a => a.reduce((x, y) => x + y, 0);
    const q25 = a => { const o = [...a].sort((x, y) => x - y); return o[Math.floor(o.length / 4)]; };
    const out = { nombre: name, px: `${sc.renderer.domElement.width}x${sc.renderer.domElement.height}` };
    for (const [k, v] of Object.entries(B.s)) out[k] = k === 'llamadas' || k.startsWith('tri') ? Math.round(med(v)) : k.startsWith('gpu:') ? `${(tot(v) / n).toFixed(2)} ms/cuadro` : `q25 ${q25(v).toFixed(2)} · med ${med(v).toFixed(2)} · p95 ${p95(v).toFixed(2)}`;
    return out;
  };
  /** Ablación: tiempo de cuadro (mediana de n) con cada cambio aplicado; [rótulo, aplicar → devuelve deshacer]. */
  B.ablate = (items, n = 40) => {
    const base = () => { const r = B.measure('x', n); return parseFloat(/med ([\d.]+)/.exec(r['cuadro (CPU+GPU)'])[1]); };
    const out = { base: +base().toFixed(2) };
    for (const [label, apply] of items) { const undo = apply(); try { out[label] = +(base() - out.base).toFixed(2); } finally { undo?.(); } }
    return out;
  };
  /** Oculta un objeto de la escena durante la medición (el render no lo vuelve a mostrar: se envuelve onBeforeRender). */
  B.hide = (o) => () => { const was = o.layers.mask; o.traverse(c => { c.userData.__m = c.layers.mask; c.layers.mask = 0; }); return () => o.traverse(c => { c.layers.mask = c.userData.__m; }); };
  // ── escenas de prueba: simulaciones propias (no tocan la partida en curso) y cámara fija ──
  const nz = v => { const n = Math.hypot(v.x, v.y, v.z); return { x: v.x / n, y: v.y / n, z: v.z / n }; };
  const toLocal = (q, v) => { const qc = { x: -q.x, y: -q.y, z: -q.z, w: q.w }; const ix = qc.w * v.x + qc.y * v.z - qc.z * v.y, iy = qc.w * v.y + qc.z * v.x - qc.x * v.z, iz = qc.w * v.z + qc.x * v.y - qc.y * v.x, iw = -qc.x * v.x - qc.y * v.y - qc.z * v.z; return { x: ix * qc.w + iw * -qc.x + iy * -qc.z - iz * -qc.y, y: iy * qc.w + iw * -qc.y + iz * -qc.x - ix * -qc.z, z: iz * qc.w + iw * -qc.z + ix * -qc.y - iy * -qc.x }; };
  const look = (sim, d, dy = 0, dp = 0) => { const l = toLocal(sim.ship.q, nz(d)), sc = __sc(); sc.extYaw = Math.atan2(-l.y, -l.x) + dy; sc.extPitch = Math.max(-1.45, Math.min(1.45, Math.asin(-l.z) + dp)); sc.extS.yaw = sc.extYaw; sc.extS.pitch = sc.extPitch; };
  const place = (sim, body, altKm, angDeg, zOff = 0.15) => {
    const sys = sim.u.sys(sim.ship.systemId), M = sys.stateOf(body, sim.t), S = sys.stateOf(sys.star.id, sim.t), R = sys.byId.get(body).radius, mu = 6.674e-11 * sys.byId.get(body).mass;
    const sun = nz({ x: S.r.x - M.r.x, y: S.r.y - M.r.y, z: S.r.z - M.r.z }), a = angDeg * Math.PI / 180;
    const d = nz({ x: sun.x * Math.cos(a) - sun.y * Math.sin(a), y: sun.x * Math.sin(a) + sun.y * Math.cos(a), z: sun.z + zOff });
    const rr = R + altKm * 1e3, t = nz({ x: -d.y, y: d.x, z: 0 }), vc = Math.sqrt(mu / rr);
    if (sim.ship.docked) { sim.ship.radDeployed = true; sim.undock(); }
    sim.ship.r = { x: M.r.x + d.x * rr, y: M.r.y + d.y * rr, z: M.r.z + d.z * rr }; sim.ship.v = { x: M.v.x + t.x * vc, y: M.v.y + t.y * vc, z: M.v.z + t.z * vc };
    sim.navFix();
  };
  const toward = (sim, id) => { const p = sim.u.sys(sim.ship.systemId).stateOf(id, sim.t).r; return { x: p.x - sim.ship.r.x, y: p.y - sim.ship.r.y, z: p.z - sim.ship.r.z }; };
  B.scenes = {
    'umbral-cabina': () => { const S = __se().constructor, sim = new S(__se().u.catalog, 7703, 'umbral'); __sc().external = false; return sim; },
    'umbral-exterior': () => { const S = __se().constructor, sim = new S(__se().u.catalog, 7703, 'umbral'); const sc = __sc(); sc.external = true; sc.extDist = sc.extS.dist = 30; sc.extYaw = sc.extS.yaw = 2.4; sc.extPitch = sc.extS.pitch = 0.3; return sim; },
    'selene-exterior': () => { const S = __se().constructor, sim = new S(__se().u.catalog, 7703, 'selene'); const sc = __sc(); sc.external = true; sc.extDist = sc.extS.dist = 420; look(sim, toward(sim, 'selene'), 0.25, 0.15); return sim; },
    'tierra-orbita': () => { const S = __se().constructor, sim = new S(__se().u.catalog, 7703, 'selene'); place(sim, 'sol-d', 2500, 30, 0.3); const sc = __sc(); sc.external = true; sc.extDist = sc.extS.dist = 60; look(sim, toward(sim, 'sol-d'), 0, 0.6); return sim; },
    'tierra-cabina': () => { const S = __se().constructor, sim = new S(__se().u.catalog, 7703, 'selene'); place(sim, 'sol-d', 2500, 30, 0.3); const d = nz(toward(sim, 'sol-d')); sim.ship.q = { x: 0, y: 0, z: 0, w: 1 }; const l = d; const ax = { x: 0, y: -l.z, z: l.y }, an = Math.acos(Math.max(-1, Math.min(1, l.x))), sn = Math.sin(an / 2), nl = Math.hypot(ax.y, ax.z) || 1; sim.ship.q = { x: 0, y: ax.y / nl * sn, z: ax.z / nl * sn, w: Math.cos(an / 2) }; __sc().external = false; return sim; },
    'luna-cerca': () => { const S = __se().constructor, sim = new S(__se().u.catalog, 7703, 'selene'); place(sim, 'luna', 600, 82, 0.1); const sc = __sc(); sc.external = true; sc.extDist = sc.extS.dist = 45; look(sim, toward(sim, 'luna'), 0, 0.55); return sim; },
  };
  /** Mide una lista de escenas (por omisión, todas) con n cuadros cada una. */
  B.suite = (names = Object.keys(B.scenes), n = 40) => {
    const out = [];
    for (const k of names) { B.sim = B.scenes[k](); const r = B.measure(k, n); out.push({ escena: k, cuadro: r['cuadro (CPU+GPU)'], llamadas: r.llamadas, 'tri k': r['triángulos (k)'] }); }
    B.sim = null; __sc().external = false;
    return out;
  };
  /**
   * A/B de un interruptor de window.__perf en la misma escena: alterna apagado/encendido `rounds` veces (n cuadros cada
   * vez) y da la mediana de las medianas, además de llamadas y triángulos de cada lado.
   */
  B.ab = (scene, flag, n = 30, rounds = 3) => {
    B.sim = B.scenes[scene]();
    const res = { off: [], on: [] }, info = {};
    for (let k = 0; k < rounds; k++) for (const st of ['off', 'on']) {
      window.__perf[flag] = st === 'on';
      const r = B.measure(scene, n);
      res[st].push(parseFloat(/med ([\d.]+)/.exec(r['cuadro (CPU+GPU)'])[1]));
      info[st] = { llamadas: r.llamadas, 'tri k': r['triángulos (k)'] };
    }
    window.__perf[flag] = true; B.sim = null; __sc().external = false;
    const med = a => [...a].sort((x, y) => x - y)[a.length >> 1];
    return { escena: scene, flag, apagado: { ms: med(res.off), ...info.off, rondas: res.off }, encendido: { ms: med(res.on), ...info.on, rondas: res.on } };
  };
  B.run = async (name, ms = 6000, detail = false) => {
    B.detail = detail; if (detail) B.attachDetail();
    B.attach();
    const sc = __sc(), dyn = sc.dynRes; sc.dynRes = false; sc.applyScale?.(1);
    await new Promise(r => setTimeout(r, 1500));
    B.s = {}; B.on = true;
    let last = performance.now(); const frames = [];
    const tick = () => { const n = performance.now(); frames.push(n - last); last = n; if (B.on) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    await new Promise(r => setTimeout(r, ms));
    B.on = false; sc.dynRes = dyn;
    const med = a => { const o = [...a].sort((x, y) => x - y); return o[o.length >> 1]; };
    const p95 = a => { const o = [...a].sort((x, y) => x - y); return o[Math.min(o.length - 1, Math.floor(o.length * 0.95))]; };
    const out = { nombre: name, cuadros: frames.length - 1, 'intervalo ms': +med(frames.slice(1)).toFixed(1) };
    const tot = a => a.reduce((x, y) => x + y, 0);
    const nF = (B.s.escena ?? []).length || 1;
    for (const [k, v] of Object.entries(B.s)) out[k] = k === 'llamadas' || k.startsWith('tri') ? Math.round(med(v)) : k.startsWith('gpu:') ? `${(tot(v) / nF).toFixed(2)} ms/cuadro (${v.length} llamadas)` : `${med(v).toFixed(2)} / p95 ${p95(v).toFixed(2)}`;
    return out;
  };
})();
