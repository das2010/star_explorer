// Convierte los mapas de color de resolución máxima (public/textures/ultra/*-color.*) a KTX2 UASTC con mipmaps, para
// que la GPU los reciba comprimidos (BC7 en Windows: 4 veces menos memoria de video que RGBA y sin calcular mipmaps al
// subirlos). Los archivos van a public/textures/ultra/ktx2/ (fuera de git: se regeneran con este script) y se anotan en
// manifest.json, que el juego lee para saber cuáles hay; si falta alguno usa el JPEG de siempre.
//
//   node dev/ktx2.mjs            convierte los que faltan (o cuyo original cambió)
//   node dev/ktx2.mjs moon earth sólo esos cuerpos
//
// Requiere KTX-Software (toktx) y ffmpeg/ffprobe. Corre con prioridad baja para no frenar el juego ni las capturas.
import { readdirSync, statSync, existsSync, writeFileSync, readFileSync, mkdirSync, rmSync, copyFileSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { setPriority, tmpdir, cpus } from 'node:os';
import { join } from 'node:path';

const DIR = 'public/textures/ultra', OUT = join(DIR, 'ktx2'), MANIFEST = join(OUT, 'manifest.json');
const TOKTX = process.env.TOKTX ?? 'C:/Program Files/KTX-Software/bin/toktx.exe';
const CAP = 12288;   // ancho máximo del color en la GPU (ULTRA_W_DAY en planets.ts)
// primero los cuerpos donde más se nota (Tierra, Luna, Marte, Mercurio); después los demás por tamaño
const FIRST = ['earth', 'moon', 'mars', 'mercury'];
const only = process.argv.slice(2);
try { setPriority(19); } catch { /* sin permiso: prioridad normal */ }
mkdirSync(OUT, { recursive: true });
const manifest = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : { files: {} };
const save = () => writeFileSync(MANIFEST, JSON.stringify(manifest, null, 1));

const srcs = readdirSync(DIR).filter(f => /-color\.(jpg|png|webp)$/.test(f))
  .filter(f => !only.length || only.some(o => f.startsWith(o)))
  .sort((a, b) => {
    const ra = FIRST.findIndex(p => a.startsWith(p + '-')), rb = FIRST.findIndex(p => b.startsWith(p + '-'));
    return (ra < 0 ? 99 : ra) - (rb < 0 ? 99 : rb) || statSync(join(DIR, b)).size - statSync(join(DIR, a)).size;
  });
const threads = Math.max(2, Math.min(4, cpus().length >> 1));
for (const f of srcs) {
  const src = join(DIR, f), name = f.replace(/\.(jpg|png|webp)$/, ''), dst = join(OUT, name + '.ktx2');
  const key = `ultra/${f}`;
  if (existsSync(dst) && statSync(dst).mtimeMs > statSync(src).mtimeMs) { manifest.files[key] = `ultra/ktx2/${name}.ktx2`; continue; }
  const [w] = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', src]).toString().trim().split(',').map(Number);
  // múltiplos de 8 (bloques de 4 × 4 en todos los niveles grandes) y proporción 2:1 exacta
  const W = Math.floor(Math.min(CAP, w) / 8) * 8, H = W / 2;
  let input = src, tmp = null;
  if (f.endsWith('.webp')) { tmp = join(tmpdir(), `ktx2-${name}.png`); execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', src, '-pix_fmt', 'rgb24', tmp]); input = tmp; }
  // se trabaja fuera de public/: un archivo a medio escribir (bloqueado por toktx) ahí adentro tumba el vigilante de Vite
  const work = join(tmpdir(), `ktx2-${name}.ktx2`);
  const t0 = Date.now();
  console.log(`${f} → ${W}×${H} …`);
  const code = await new Promise(res => {
    const p = spawn(TOKTX, ['--t2', '--encode', 'uastc', '--uastc_quality', '1', '--uastc_rdo_l', '2', '--zcmp', '19', '--genmipmap',
      '--lower_left_maps_to_s0t0', '--assign_oetf', 'srgb', '--resize', `${W}x${H}`, '--threads', String(threads), work, input], { stdio: 'inherit' });
    try { setPriority(p.pid, 19); } catch { /* ídem */ }
    p.on('exit', res);
  });
  if (tmp) rmSync(tmp, { force: true });
  if (code !== 0) { console.error(`  falló (${code})`); rmSync(work, { force: true }); continue; }
  copyFileSync(work, dst); rmSync(work, { force: true });
  manifest.files[key] = `ultra/ktx2/${name}.ktx2`; save();
  console.log(`  ${((statSync(dst).size) / 1e6).toFixed(1)} MB en ${Math.round((Date.now() - t0) / 1000)} s`);
}
save();
console.log('listo:', Object.keys(manifest.files).length, 'mapas en KTX2');
