"""Saturno (Cassini ISS, PDS), Urano y Neptuno (Hubble OPAL) -> texturas del juego (equirectangular, longitud este,
0° al centro, norte arriba). Uso: bajar las URL de fuentes_gigantes.txt a <carpeta>/dl/<nombre>/ y correr
  python procesar_gigantes.py <carpeta> public/textures
Imprime la luminancia lineal media de cada textura (el factor k de src/render/bodyMaps.ts = albedo / media)."""
import sys, os, glob
import numpy as np
from PIL import Image

D, OUT = sys.argv[1], sys.argv[2]

def lum(a): return a[..., 0] * 0.2126 + a[..., 1] * 0.7152 + a[..., 2] * 0.0722
def lin(x): return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)

def fill_rows(a, bad):
    """Filas sin datos -> interpolación lineal entre las filas buenas más cercanas (o la más cercana en los bordes)."""
    good = np.where(~bad)[0]
    out = a.copy()
    for j in np.where(bad)[0]:
        lo, hi = good[good < j], good[good > j]
        if len(lo) and len(hi):
            t = (j - lo[-1]) / (hi[0] - lo[-1]); out[j] = a[lo[-1]] * (1 - t) + a[hi[0]] * t
        else:
            out[j] = a[lo[-1]] if len(lo) else a[hi[0]]
    return out

def save(name, a, w):
    im = Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGB').resize((w, w // 2), Image.LANCZOS)
    f = os.path.join(OUT, f'{name}-color.jpg'); im.save(f, quality=90, optimize=True, progressive=True)
    b = np.asarray(im).astype(np.float32) / 255
    wlat = np.cos((np.arange(b.shape[0]) + 0.5) / b.shape[0] * np.pi - np.pi / 2)[:, None]
    m = float((lin(lum(b)) * wlat).sum() / (wlat.sum() * b.shape[1]))
    print(name, f'{w}x{w // 2}', f'{os.path.getsize(f) / 1e6:.2f} MB', 'lum lineal media', round(m, 4))

# ── Saturno: Cassini ISS RGB, 11 de agosto de 2011. FITS 3601 x 1801 x 3, float. El encabezado declara la latitud de
# −90 a +90 y la longitud oeste de 360 a 0, pero los datos tienen el norte en la primera fila: la tormenta de 2010–2011
# (35° N) y la sombra de los anillos (al sur, con el Sol al norte del plano de los anillos) lo muestran. Sin datos (0): los
# polos, la sombra de los anillos y la línea del ecuador; se interpolan entre latitudes.
f = glob.glob(os.path.join(D, 'dl', 'saturno', '*.fits'))[0]
a = np.frombuffer(open(f, 'rb').read(), dtype='>f4', offset=2880, count=3601 * 1801 * 3).reshape(3, 1801, 3601)
a = np.moveaxis(a, 0, 2)[:, :3600].astype(np.float32)          # la última columna repite la primera
bad = (a.max(axis=2) <= 0).mean(axis=1) > 0.02
a = fill_rows(a, bad)
a = np.clip(a / np.percentile(a, 99.7), 0, 1)
a = np.roll(a, a.shape[1] // 2, axis=1)                         # 0..360 E -> 0° al centro
save('saturn', a, 3600)

# ── Urano: OPAL 2026a, 721 x 361. Hubble ve el hemisferio norte (verano boreal); el borde inferior trae distorsiones del
# limbo. Se conserva hasta ≈ 4° N y el sur se completa con el norte reflejado (como el casquete de bruma que vio Voyager).
f = glob.glob(os.path.join(D, 'dl', 'urano', '*'))[0]
a = np.asarray(Image.open(f).convert('RGB')).astype(np.float32)[:, :720] / 255
H = a.shape[0]; cut = int(H * 0.477)
for j in range(cut, H): a[j] = a[H - 1 - j] if H - 1 - j < cut else a[cut - 1]
save('uranus', a, 1440)

# ── Neptuno: OPAL 2026a, 721 x 361, sin datos al norte de ≈ 70° N; las distorsiones del limbo (franjas oscuras)
# bajan hasta ≈ 30° N: de ahí al polo, el color medio de las latitudes limpias de abajo (sin franjas copiadas) ──
f = glob.glob(os.path.join(D, 'dl', 'neptuno', '*'))[0]
a = np.asarray(Image.open(f).convert('RGB')).astype(np.float32)[:, :720] / 255
top = int(a.shape[0] * 0.34)
a[:top] = np.median(a[top:top + 12].reshape(-1, 3), axis=0)
# transición suave de 6 filas entre el relleno y los datos
for k in range(6): a[top + k] = a[top + k] * (k + 1) / 7 + a[top - 1] * (6 - k) / 7
save('neptune', a, 1440)
