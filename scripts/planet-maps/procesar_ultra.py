"""Versiones «ultra» de los mapas: la resolución nativa del original, hasta 16384 px de ancho (el máximo de una textura
WebGL en las placas actuales), con el mismo tratamiento que procesar.py (recentrado, huecos, color natural).
Uso: con los originales ya bajados en <carpeta>/dl/<nombre>/ (fuentes.txt),
  python procesar_ultra.py <carpeta> public/textures/ultra
Trabaja por franjas de filas: una imagen de 16384 x 8192 en coma flotante ocupa 1,6 GB."""
import sys, os, glob
import numpy as np
from PIL import Image
Image.MAX_IMAGE_PIXELS = None

D, OUT = sys.argv[1], sys.argv[2]
MAXW = 16384
os.makedirs(OUT, exist_ok=True)

def lum(a): return a[..., 0] * 0.2126 + a[..., 1] * 0.7152 + a[..., 2] * 0.0722

def load_u8(name, roll=False):
    im = Image.open(glob.glob(os.path.join(D, 'dl', name, '*'))[0])
    if im.mode not in ('RGB', 'L'): im = im.convert('RGB')
    w = min(MAXW, im.size[0] - im.size[0] % 2); h = w // 2
    if im.size != (w, h): im = im.resize((w, h), Image.LANCZOS, reducing_gap=3.0)
    a = np.asarray(im)
    if a.ndim == 2: a = a[:, :, None].repeat(3, axis=2)
    if roll: a = np.roll(a, a.shape[1] // 2, axis=1)
    return np.array(a, copy=True)   # escribible: el arreglo que entrega PIL es de sólo lectura

def strips(a, fn, step=512):
    """Aplica fn (float32 0..1 -> float32 0..1) por franjas y devuelve uint8."""
    out = np.empty_like(a)
    for j in range(0, a.shape[0], step):
        f = a[j:j + step].astype(np.float32) / 255.0
        out[j:j + step] = (np.clip(fn(f), 0, 1) * 255 + 0.5).astype(np.uint8)
    return out

def fill_holes(a, thr=4):
    """Píxeles negros sin datos -> promedio de su fila (uint8, en el lugar)."""
    l = a.max(axis=2) < thr
    if not l.any(): return a
    g = a[~l].mean(axis=0) if (~l).any() else np.array([128, 128, 128])
    for j in np.where(l.any(axis=1))[0]:
        row = l[j]; v = a[j][~row]
        a[j][row] = (v.mean(axis=0) if len(v) > a.shape[1] * 0.1 else g).astype(np.uint8)
    return a

def saturate(s, tint=(1, 1, 1)):
    t = np.array(tint, np.float32)
    return lambda f: (lum(f)[..., None] + (f - lum(f)[..., None]) * s) * t

def colorize(dark, bright, mean):
    d, b = np.array(dark, np.float32), np.array(bright, np.float32)
    return lambda f: (d * (1 - lum(f)[..., None]) + b * lum(f)[..., None]) * (0.35 + 0.65 * lum(f)[..., None] / mean)

def save(name, a, q=92):
    f = os.path.join(OUT, f'{name}-color.jpg')
    Image.fromarray(a, 'RGB').save(f, quality=q, optimize=True, progressive=True)
    print(name, f'{a.shape[1]}x{a.shape[0]}', f'{os.path.getsize(f) / 1e6:.1f} MB', flush=True)

def mars_fix(f):
    L = lum(f)[..., None]
    warm = L * np.array([1.35, 0.85, 0.55], np.float32)
    blue = np.clip((f[..., 2:3] - f[..., 0:1]) * 3 + 0.3, 0, 1)
    f = f * (1 - 0.75 * blue) + warm * 0.75 * blue
    return f * 0.35 + lum(f)[..., None] * np.array([1.42, 0.9, 0.62], np.float32) * 0.65

only = set(sys.argv[3:])
def want(n): return not only or n in only

if want('mercury'): save('mercury', strips(fill_holes(load_u8('mercurio')), saturate(0.35, (1.06, 1.0, 0.92))))
if want('mars'): save('mars', strips(load_u8('marte'), mars_fix))
if want('io'): save('io', strips(fill_holes(load_u8('io')), saturate(0.9)))
if want('europa'):
    a = fill_holes(load_u8('europa', roll=True)); m = float(lum(a[::8, ::8].astype(np.float32) / 255).mean())
    save('europa', strips(a, colorize((0.52, 0.36, 0.25), (1.0, 0.96, 0.9), m)))
if want('ganymede'): save('ganymede', strips(fill_holes(load_u8('ganimedes', roll=True)), saturate(0.9)))
if want('callisto'):
    a = fill_holes(load_u8('calisto', roll=True)); m = float(lum(a[::8, ::8].astype(np.float32) / 255).mean())
    save('callisto', strips(a, colorize((0.22, 0.19, 0.16), (0.92, 0.88, 0.82), m)))
for nm, out, s in [('mimas', 'mimas', 0.3), ('encelado', 'enceladus', 0.25), ('tetis', 'tethys', 0.3), ('dione', 'dione', 0.3), ('rea', 'rhea', 0.3), ('japeto', 'iapetus', 0.65)]:
    if want(out): save(out, strips(fill_holes(load_u8(nm, roll=True)), saturate(s)))
