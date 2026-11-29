"""Mapas máximos de la Tierra, la Luna y Marte (color y relieve), a lo sumo 16384 px de ancho.
Uso: bajar las URL de fuentes_ultra.txt a <carpeta>/dl/<nombre>/ y correr
  python procesar_ultra_relieve.py <carpeta> public/textures/ultra [tierra] [luna] [marte]

Relieve: las pendientes (este, norte) se calculan acá con la elevación en coma flotante y se guardan como mapa
(R = pendiente este, G = pendiente norte, ±0,5 rad/rad alrededor de 0,5, como el que arma el juego en el navegador con la
elevación de 8 bits). Así el modo máximo no muestra los escalones de una elevación de 256 niveles."""
import sys, os, glob
import numpy as np
from PIL import Image
Image.MAX_IMAGE_PIXELS = None

D, OUT = sys.argv[1], sys.argv[2]
MAXW = 16384
SLOPE_MAX = 0.5
os.makedirs(OUT, exist_ok=True)
only = set(sys.argv[3:])
def want(n): return not only or n in only
def src(name): return glob.glob(os.path.join(D, 'dl', name, '*'))[0]
def lum(a): return a[..., 0] * 0.2126 + a[..., 1] * 0.7152 + a[..., 2] * 0.0722

def save_jpg(name, a, q=92, mode='RGB'):
    f = os.path.join(OUT, name)
    Image.fromarray(a, mode).save(f, quality=q, optimize=True, progressive=True)
    print(name, f'{a.shape[1]}x{a.shape[0]}', f'{os.path.getsize(f) / 1e6:.1f} MB', flush=True)

def resize_u8(im, w):
    w = min(w, im.size[0]); w -= w % 2
    return im if im.size == (w, w // 2) else im.resize((w, w // 2), Image.LANCZOS, reducing_gap=3.0)

def slope_map(hkm, rkm):
    """Pendientes este y norte (rad/rad) de una elevación en km (filas de norte a sur, columnas hacia el este)."""
    H, W = hkm.shape
    lat = (np.pi / 2 - (np.arange(H) + 0.5) * np.pi / H).astype(np.float32)
    cl = np.maximum(0.05, np.cos(lat))[:, None]
    dlon, dlat = np.float32(2 * (2 * np.pi / W)), np.float32(2 * (np.pi / H))
    gE = (np.roll(hkm, -1, axis=1) - np.roll(hkm, 1, axis=1)) / np.float32(rkm) / (dlon * cl)
    up = np.vstack([hkm[:1], hkm[:-1]]); dn = np.vstack([hkm[1:], hkm[-1:]])
    gN = (up - dn) / np.float32(rkm) / dlat
    rg = np.zeros((H, W, 3), np.uint8)
    rg[..., 0] = np.clip(np.round((gE / SLOPE_MAX * 0.5 + 0.5) * 255), 0, 255)
    rg[..., 1] = np.clip(np.round((gN / SLOPE_MAX * 0.5 + 0.5) * 255), 0, 255)
    return rg

# ── Tierra ──
if want('tierra'):
    im = resize_u8(Image.open(src('tierra-color')).convert('RGB'), MAXW)
    col = np.asarray(im)
    save_jpg('earth-color.jpg', col)
    W = im.size[0]; del im
    # elevación de tierra firme: GEBCO 0–6400 m en 8 bits -> la codificación del juego (0–1 ≈ 0–8,8 km)
    e = np.asarray(resize_u8(Image.open(src('tierra-elev')).convert('L'), W))
    ev = e.astype(np.float32) / 255 * 6400 / 8800
    save_jpg('earth-topology.jpg', (np.clip(ev, 0, 1) * 255 + 0.5).astype(np.uint8), q=95, mode='L')
    del ev
    # agua: la batimetría marca la tierra firme con 255, pero también llegan a 255 los mares someros; la elevación da 0
    # en el mar y en la costa baja (menos de ≈ 12 m). Se combinan con el color (el mar es azul oscuro): agua donde la
    # batimetría tiene profundidad, o donde la elevación es nula y el color es de mar
    b = np.asarray(resize_u8(Image.open(src('tierra-bat')).convert('L'), W))
    water = np.zeros(b.shape, np.uint8)
    for j in range(0, b.shape[0], 512):
        c = col[j:j + 512].astype(np.int16)
        sea = (c[..., 2] > c[..., 0] + 8) & (c[..., 0] < 90)
        water[j:j + 512] = (((b[j:j + 512] < 252) | ((e[j:j + 512] <= 1) & sea)) * 255).astype(np.uint8)
    del b, e, col
    f = os.path.join(OUT, 'earth-water.png'); Image.fromarray(water, 'L').save(f, optimize=True)
    print('earth-water.png', f'{os.path.getsize(f) / 1e6:.1f} MB', 'fracción de agua', round(float((water > 0).mean()), 3), flush=True)
    # luces nocturnas: Black Marble 2016 (13500 px), con el mismo brillo medio que el mapa normal
    li = Image.open(src('tierra-luces')).convert('L')
    la = np.asarray(li).astype(np.float32)
    ref = np.asarray(Image.open(os.path.join(os.path.dirname(OUT), 'earth-lights.jpg')).convert('L')).astype(np.float32)
    k = (ref.mean() + 1e-3) / (la.mean() + 1e-3)
    print('luces: media', la.mean(), 'normal', ref.mean(), 'factor', round(k, 3))
    save_jpg('earth-lights.jpg', np.clip(la * k, 0, 255).astype(np.uint8), q=92, mode='L')

# ── Luna: color por «pan-sharpening» (el color real del mapa normal de 4096, del CGI Moon Kit, con el detalle del
# mosaico LROC WAC del USGS a 16384) y pendientes de LOLA 64 px/° (PDS, 23040 -> 16384). El servidor del CGI Moon Kit
# rechaza las descargas automáticas; el WAC es el mosaico morfológico (iluminación rasante): su detalle entra atenuado
# (exponente 0,6) para no duplicar la luz que el juego calcula con las pendientes de LOLA ──
if want('luna'):
    wim = Image.open(src('luna-wac')); wim.seek(2)                       # copia reducida de 27291 x 13646
    wac = np.asarray(wim.convert('L').resize((MAXW, MAXW // 2), Image.LANCZOS)).astype(np.float32) + 1
    del wim
    low = np.asarray(Image.fromarray(wac, 'F').resize((4096, 2048), Image.BILINEAR).resize((MAXW, MAXW // 2), Image.BILINEAR))
    ratio = np.clip(wac / np.maximum(low, 1), 0.2, 3.0) ** 0.6
    del wac, low
    col4 = Image.open(os.path.join(os.path.dirname(OUT), 'moon-color.jpg')).convert('RGB').resize((MAXW, MAXW // 2), Image.BICUBIC)
    col = np.asarray(col4); del col4
    out = np.empty_like(col)
    for j in range(0, col.shape[0], 512):
        out[j:j + 512] = np.clip(col[j:j + 512].astype(np.float32) * ratio[j:j + 512, :, None], 0, 255).astype(np.uint8)
    save_jpg('moon-color.jpg', out); del col, out, ratio
    # LOLA LDEM_64 (PDS): 23040 x 11520, int16 LSB, altura = DN × 0,5 m, longitudes 0..360 E (centro en 180°)
    a = np.fromfile(src('luna-lola64'), dtype='<i2').reshape(11520, 23040).astype(np.float32)
    a = np.roll(a, 11520, axis=1)
    print('LOLA', a.shape, a.min() * 0.5, a.max() * 0.5, 'm')
    hkm = a * 0.0005
    del a
    imf = Image.fromarray(hkm, 'F').resize((MAXW, MAXW // 2), Image.BILINEAR)
    hkm = np.asarray(imf).astype(np.float32); del imf
    print('Luna: elevación', round(float(hkm.min()), 2), round(float(hkm.max()), 2), 'km')
    save_jpg('moon-slope.jpg', slope_map(hkm, 1737.4), q=93)

# ── Marte: color Viking (23059 -> 16384) y pendientes de MOLA 32 px/° (11520, centro en 180°) ──
if want('marte'):
    im = resize_u8(Image.open(src('marte-viking')).convert('RGB'), MAXW)
    a = np.array(im, copy=True); del im
    out = np.empty_like(a)
    for j in range(0, a.shape[0], 512):
        f = a[j:j + 512].astype(np.float32) / 255
        L = lum(f)[..., None]
        warm = L * np.array([1.35, 0.85, 0.55], np.float32)
        blue = np.clip((f[..., 2:3] - f[..., 0:1]) * 3 + 0.3, 0, 1)
        f = f * (1 - 0.75 * blue) + warm * 0.75 * blue
        f = f * 0.35 + lum(f)[..., None] * np.array([1.42, 0.9, 0.62], np.float32) * 0.65
        out[j:j + 512] = (np.clip(f, 0, 1) * 255 + 0.5).astype(np.uint8)
    save_jpg('mars-color.jpg', out); del a, out
    raw = np.fromfile(src('marte-mola32'), dtype='>i2').reshape(5760, 11520).astype(np.float32) / 1000
    raw = np.roll(raw, 5760, axis=1)                          # 0..360 E -> 0° al centro
    print('MOLA 32', raw.min(), raw.max(), 'km')
    save_jpg('mars-slope.jpg', slope_map(raw, 3389.5), q=93)
