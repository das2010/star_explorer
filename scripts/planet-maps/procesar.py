"""Mapas reales de NASA/USGS -> texturas del juego (equirectangular, longitud este, 0° al centro, norte arriba).

Uso: bajar cada URL de fuentes.txt a <carpeta>/dl/<nombre>/ y correr
  python procesar.py <carpeta> public/textures <carpeta>/manifest.json
El manifiesto da el factor k de cada textura (src/render/bodyMaps.ts; Ío se bajó a mano a 1,5)."""
import sys, os, glob, json
import numpy as np
from PIL import Image
Image.MAX_IMAGE_PIXELS = None

D = sys.argv[1]            # carpeta con dl/<nombre>/
OUT = sys.argv[2]          # public/textures
MAN = sys.argv[3]          # manifiesto json

def src(name):
    fs = glob.glob(os.path.join(D, 'dl', name, '*'))
    return fs[0]

def load(name, w):
    im = Image.open(src(name))
    if im.mode == 'P': im = im.convert('RGB')
    if im.mode not in ('RGB', 'L'): im = im.convert('RGB')
    h = w // 2
    im = im.resize((w, h), Image.LANCZOS, reducing_gap=3.0)
    a = np.asarray(im).astype(np.float32) / 255.0
    if a.ndim == 2: a = a[:, :, None].repeat(3, axis=2)
    return a

def roll_half(a):   # centro en 180° -> centro en 0°
    return np.roll(a, a.shape[1] // 2, axis=1)

def lum(a): return a[..., 0] * 0.2126 + a[..., 1] * 0.7152 + a[..., 2] * 0.0722

def fill_holes(a, thr=0.015):
    """Píxeles sin datos (negro) -> promedio de su fila con datos (o el global)."""
    m = lum(a) < thr
    if not m.any(): return a
    g = a[~m].mean(axis=0)
    for j in range(a.shape[0]):
        row = m[j]
        if row.any():
            v = a[j][~row]
            a[j][row] = v.mean(axis=0) if len(v) > a.shape[1] * 0.1 else g
    return a

def saturate(a, s, tint=(1, 1, 1)):
    L = lum(a)[..., None]
    return np.clip((L + (a - L) * s) * np.array(tint, np.float32), 0, 1)

def colorize(a, dark, bright):
    L = lum(a)[..., None]
    return np.clip(np.array(dark, np.float32) * (1 - L) + np.array(bright, np.float32) * L, 0, 1) * (0.35 + 0.65 * L / max(1e-3, L.mean()))

def srgb_to_lin(x): return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)

def save(name, a, alpha=None, q=88):
    os.makedirs(OUT, exist_ok=True)
    img = (np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)
    if alpha is not None:
        rgba = np.dstack([img, (alpha * 255 + 0.5).astype(np.uint8)])
        f = f'{name}-color.png'; Image.fromarray(rgba, 'RGBA').save(os.path.join(OUT, f), optimize=True)
    else:
        f = f'{name}-color.jpg'; Image.fromarray(img, 'RGB').save(os.path.join(OUT, f), quality=q, optimize=True, progressive=True)
    cov = alpha if alpha is not None else np.ones(a.shape[:2], np.float32)
    w = cov * np.cos((np.arange(a.shape[0]) + 0.5) / a.shape[0] * np.pi - np.pi / 2)[:, None]   # por área
    meanLin = float((srgb_to_lin(lum(np.clip(a, 0, 1))) * w).sum() / w.sum())
    print(name, f, a.shape[1], 'x', a.shape[0], f'{os.path.getsize(os.path.join(OUT, f)) / 1e6:.2f} MB', 'lum lineal media', round(meanLin, 3))
    return f, meanLin

man = {}
def entry(id_, f, meanLin, albedo, **kw):
    # la textura se multiplica por k en el sombreador: reflectancia media ≈ albedo geométrico (como la Luna: 0,12)
    k = min(albedo / max(meanLin, 1e-3), 2.5)
    man[id_] = {'file': f, 'k': round(k, 3), 'mean': round(meanLin, 4), **kw}

# ── Mercurio: color MESSENGER (realzado) -> casi gris pardo, cálido ──
a = load('mercurio', 4096); a = fill_holes(a); a = saturate(a, 0.35, (1.06, 1.0, 0.92))
f, m = save('mercury', a); entry('sol-b', f, m, 0.142)
# ── Marte: Viking color (centro 0°); las regiones oscuras azuladas -> pardo oscuro ──
a = load('marte', 4096)
L = lum(a)[..., None]; warm = np.clip(L * np.array([1.35, 0.85, 0.55], np.float32), 0, 1)
blue = np.clip((a[..., 2:3] - a[..., 0:1]) * 3 + 0.3, 0, 1)        # cuánto tira a azul
a = np.clip(a * (1 - 0.75 * blue) + warm * 0.75 * blue, 0, 1)
a = np.clip(a * 0.35 + lum(a)[..., None] * np.array([1.42, 0.9, 0.62], np.float32) * 0.65, 0, 1)   # tono marciano también en lo oscuro (pardo, no violeta)
f, m = save('mars', a); entry('sol-e', f, m, 0.17, topo='mars-elevation.png')
# MOLA: 1440x720, int16 big-endian, metros, 0..360 E (centro 180°)
raw = np.fromfile(src('marte-mola'), dtype='>i2').reshape(720, 1440).astype(np.float32)
raw = np.roll(raw, 720, axis=1)
tmin, tspan = -9000.0, 31000.0
print('MOLA', raw.min(), raw.max())
Image.fromarray(np.clip((raw - tmin) / tspan * 255 + 0.5, 0, 255).astype(np.uint8), 'L').save(os.path.join(OUT, 'mars-elevation.png'), optimize=True)
man['sol-e'].update({'topoMin': tmin / 1000, 'topoSpan': tspan / 1000, 'topoW': 1440, 'topoH': 720})
# ── Ío: Galileo/Voyager color (centro 0°) ──
a = load('io', 4096); a = fill_holes(a); a = saturate(a, 0.9)
f, m = save('io', a); entry('io', f, m, 0.63)
# ── Europa: gris (centro 180°) -> beige con lineae pardo rojizas ──
a = roll_half(load('europa', 4096)); a = fill_holes(a)
a = colorize(a, (0.52, 0.36, 0.25), (1.0, 0.96, 0.9))
f, m = save('europa', a); entry('europa', f, m, 0.67)
# ── Ganimedes: color (centro 180°) ──
a = roll_half(load('ganimedes', 4096)); a = fill_holes(a); a = saturate(a, 0.9)
f, m = save('ganymede', a); entry('ganimedes', f, m, 0.43)
# ── Calisto: gris (centro 180°) -> pardo grisáceo ──
a = roll_half(load('calisto', 4096)); a = fill_holes(a)
a = colorize(a, (0.22, 0.19, 0.16), (0.92, 0.88, 0.82))
f, m = save('callisto', a); entry('calisto', f, m, 0.22)
# ── Saturno: mapas Cassini 2014 (0..360 E de izquierda a derecha), colores realzados (UV-IR) -> casi naturales ──
for nm, out, id_, alb, s, w in [('mimas', 'mimas', 'mimas', 0.96, 0.3, 2048), ('encelado', 'enceladus', 'encelado', 0.99, 0.25, 4096),
                                ('tetis', 'tethys', 'tetis', 0.8, 0.3, 2048), ('dione', 'dione', 'dione', 0.7, 0.3, 2048),
                                ('rea', 'rhea', 'rea', 0.7, 0.3, 2048), ('japeto', 'iapetus', 'japeto', 0.25, 0.65, 2048)]:
    a = roll_half(load(nm, w)); a = fill_holes(a); a = saturate(a, s)
    f, m = save(out, a); entry(id_, f, m, alb)
# ── Tritón: color casi natural, sólo el hemisferio sur (centro 0°) -> alfa = cobertura ──
a = load('triton', 2048); cov = (lum(a) > 0.02).astype(np.float32)
a = saturate(a, 0.45, (1.04, 0.98, 0.96))
f, m = save('triton', a, alpha=cov); entry('triton', f, m, 0.76, partial=True)
# ── Urano: Voyager 2, gris, ~40 % (hemisferio sur) ──
for nm, id_, alb in [('ariel', 'ariel', 0.53), ('umbriel', 'umbriel', 0.26), ('titania', 'titania', 0.35), ('oberon', 'oberon', 0.31), ('miranda', 'miranda', 0.32)]:
    a = load(nm, 1440); cov = (lum(a) > 0.02).astype(np.float32)
    a = saturate(a, 1.0, (1.0, 0.99, 0.97))
    f, m = save(nm, a, alpha=cov); entry(id_, f, m, alb, partial=True)
# ── Júpiter: Cassini (nubes) ──
a = load('jupiter', 3600); f, m = save('jupiter', a); entry('sol-f', f, m, 0.52)
json.dump(man, open(MAN, 'w'), indent=1)
print('manifiesto', MAN)
