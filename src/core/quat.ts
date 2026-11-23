import type { Vec3 } from './vec3.ts';
import { norm, cross, dot, len } from './vec3.ts';

/** Cuaternión unitario q = w + xi + yj + zk. Rota del marco nave al marco inercial (MT). */
export interface Quat { w: number; x: number; y: number; z: number }

export const qIdentity = (): Quat => ({ w: 1, x: 0, y: 0, z: 0 });

export const qMul = (a: Quat, b: Quat): Quat => ({
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
});

export const qConj = (q: Quat): Quat => ({ w: q.w, x: -q.x, y: -q.y, z: -q.z });

export const qNormalize = (q: Quat): Quat => {
  const l = Math.hypot(q.w, q.x, q.y, q.z) || 1;
  return { w: q.w / l, x: q.x / l, y: q.y / l, z: q.z / l };
};

/** Interpolación esférica entre dos orientaciones (k = 0 → a, 1 → b), por el camino corto. */
export const qSlerp = (a: Quat, b: Quat, k: number): Quat => {
  let c = a.w * b.w + a.x * b.x + a.y * b.y + a.z * b.z;
  const s = c < 0 ? -1 : 1; c *= s;
  if (c > 0.9995) return qNormalize({ w: a.w + (s * b.w - a.w) * k, x: a.x + (s * b.x - a.x) * k, y: a.y + (s * b.y - a.y) * k, z: a.z + (s * b.z - a.z) * k });
  const th = Math.acos(c), sn = Math.sin(th), ka = Math.sin((1 - k) * th) / sn, kb = (s * Math.sin(k * th)) / sn;
  return { w: a.w * ka + b.w * kb, x: a.x * ka + b.x * kb, y: a.y * ka + b.y * kb, z: a.z * ka + b.z * kb };
};

/** Rota un vector del marco nave al inercial. */
export const qRotate = (q: Quat, v: Vec3): Vec3 => {
  // v' = q v q*  (forma optimizada)
  const ix = q.w * v.x + q.y * v.z - q.z * v.y;
  const iy = q.w * v.y + q.z * v.x - q.x * v.z;
  const iz = q.w * v.z + q.x * v.y - q.y * v.x;
  const iw = -q.x * v.x - q.y * v.y - q.z * v.z;
  return {
    x: ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
    y: iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
    z: iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
  };
};

/** Rota un vector del marco inercial al marco nave. */
export const qRotateInv = (q: Quat, v: Vec3): Vec3 => qRotate(qConj(q), v);

export const qFromAxisAngle = (axis: Vec3, angle: number): Quat => {
  const a = norm(axis), s = Math.sin(angle / 2);
  return { w: Math.cos(angle / 2), x: a.x * s, y: a.y * s, z: a.z * s };
};

/** Integra dq/dt = ½ q ⊗ (0, ω_cuerpo) durante dt, exactamente para ω constante. */
export const qIntegrateBody = (q: Quat, wBody: Vec3, dt: number): Quat => {
  const wl = len(wBody);
  if (wl * dt < 1e-12) return q;
  const dq = qFromAxisAngle(wBody, wl * dt);
  return qNormalize(qMul(q, dq));
};

/** Cuaternión que lleva el vector unitario a al vector unitario b (arco mínimo). */
export const qFromTo = (a: Vec3, b: Vec3): Quat => {
  const na = norm(a), nb = norm(b);
  const d = dot(na, nb);
  if (d < -0.999999) {
    const ax = Math.abs(na.x) < 0.9 ? cross(na, { x: 1, y: 0, z: 0 }) : cross(na, { x: 0, y: 1, z: 0 });
    return qFromAxisAngle(ax, Math.PI);
  }
  const c = cross(na, nb);
  return qNormalize({ w: 1 + d, x: c.x, y: c.y, z: c.z });
};

/** Orientación con el eje +X de la nave apuntando a fwd y +Z lo más cerca posible de up. */
export const qLookAt = (fwd: Vec3, up: Vec3): Quat => {
  const f = norm(fwd);
  let r = cross(up, f); // +Y nave = up × fwd (marco derecho: X adelante, Y izquierda, Z arriba)
  if (len(r) < 1e-9) r = cross({ x: 0, y: 0, z: 1 }, f);
  if (len(r) < 1e-9) r = cross({ x: 0, y: 1, z: 0 }, f);
  const y = norm(r);
  const z = cross(f, y);
  // matriz de rotación con columnas f, y, z → cuaternión
  const m00 = f.x, m01 = y.x, m02 = z.x;
  const m10 = f.y, m11 = y.y, m12 = z.y;
  const m20 = f.z, m21 = y.z, m22 = z.z;
  const tr = m00 + m11 + m22;
  let q: Quat;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = { w: 0.25 * s, x: (m21 - m12) / s, y: (m02 - m20) / s, z: (m10 - m01) / s };
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    q = { w: (m21 - m12) / s, x: 0.25 * s, y: (m01 + m10) / s, z: (m02 + m20) / s };
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    q = { w: (m02 - m20) / s, x: (m01 + m10) / s, y: 0.25 * s, z: (m12 + m21) / s };
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    q = { w: (m10 - m01) / s, x: (m02 + m20) / s, y: (m12 + m21) / s, z: 0.25 * s };
  }
  return qNormalize(q);
};

/** Vector de rotación (eje·ángulo, marco nave) que lleva q a target. */
export const qErrorBody = (q: Quat, target: Quat): Vec3 => {
  let e = qMul(qConj(q), target);
  if (e.w < 0) e = { w: -e.w, x: -e.x, y: -e.y, z: -e.z };
  const s = Math.sqrt(e.x * e.x + e.y * e.y + e.z * e.z);
  if (s < 1e-12) return { x: 0, y: 0, z: 0 };
  const ang = 2 * Math.atan2(s, e.w);
  return { x: (e.x / s) * ang, y: (e.y / s) * ang, z: (e.z / s) * ang };
};

/** Ejes del marco nave en coordenadas inerciales. */
export const shipAxes = (q: Quat) => ({
  fwd: qRotate(q, { x: 1, y: 0, z: 0 }),
  left: qRotate(q, { x: 0, y: 1, z: 0 }),
  up: qRotate(q, { x: 0, y: 0, z: 1 }),
});
