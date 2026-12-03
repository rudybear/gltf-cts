/**
 * Independent reference implementation of the KHR_interactivity math (the oracle's expected values).
 *
 * Written from the specification text, NOT from the owner's interpreter or from any engine. Types (Specification.adoc l.268-303):
 * `float` is an IEEE-754 binary64 ("double precision", l.274); `int` is a two's complement 32-bit integer (l.292); vectors are
 * XYZW, matrices column-major (l.4986-4990): element (row r, column c) of an NxN matrix is at index `c * N + r`.
 *
 * Integer operations are computed with BigInt and wrapped with `BigInt.asIntN(32, ..)` (exact int32 wrap, no 53-bit tricks), the
 * bit counts with explicit loops; floating point operations use plain JS doubles, which is what the spec's own implementation tips
 * name (`a % b`, `Math.min`, `a ** b`, ...). Where the spec says "implementation-defined approximation" (transcendental functions,
 * matrix inverse, OkLab) the expected value is compared with a tolerance in the graph (see check.ts); everything else exactly.
 */

export type V = number | boolean | number[];

// ---- helpers ----------------------------------------------------------------------
const map1 = (a: number | number[], f: (x: number) => number): number | number[] => (Array.isArray(a) ? a.map(f) : f(a));
const map2 = (a: number | number[], b: number | number[], f: (x: number, y: number) => number): number | number[] =>
  Array.isArray(a) ? a.map((x, i) => f(x, (b as number[])[i])) : f(a, b as number);
const map3 = (a: number | number[], b: number | number[], c: number | number[], f: (x: number, y: number, z: number) => number): number | number[] =>
  Array.isArray(a) ? a.map((x, i) => f(x, (b as number[])[i], (c as number[])[i])) : f(a, b as number, c as number);

// ---- float scalar semantics (component-wise) ------------------------------------------
const isNeg0 = (x: number) => x === 0 && 1 / x < 0;
export const fabs = (a: number): number => (Number.isNaN(a) ? NaN : a < 0 ? -a : a === 0 ? 0 : a);
export const fsign = (a: number): number => (Number.isNaN(a) ? NaN : a < 0 ? -1 : a > 0 ? 1 : a);
export const ftrunc = (a: number): number => (!Number.isFinite(a) ? a : a < 0 ? Math.ceil(a) : Math.floor(a));
export const ffloor = (a: number): number => (!Number.isFinite(a) ? a : Math.floor(a));
export const fceil = (a: number): number => (!Number.isFinite(a) ? a : Math.ceil(a));
/** Half-way cases away from zero; negative values greater than -0.5 become -0 (l.555-580). */
export const fround = (a: number): number => {
  if (!Number.isFinite(a)) return a;
  const m = Math.abs(a);
  // floor(m + 0.5) is wrong for 0.49999999999999994 and for m >= 2^52; compute from the fraction instead
  const fl = Math.floor(m);
  const r = m - fl >= 0.5 ? fl + 1 : fl;
  return a < 0 || isNeg0(a) ? -r : r;
};
export const ffract = (a: number): number => a - ffloor(a);
export const fmin = (a: number, b: number): number => {
  if (Number.isNaN(a) || Number.isNaN(b)) return NaN;
  if (a === 0 && b === 0) return isNeg0(a) ? a : b; // -0 is less than +0
  return a < b ? a : b;
};
export const fmax = (a: number, b: number): number => {
  if (Number.isNaN(a) || Number.isNaN(b)) return NaN;
  if (a === 0 && b === 0) return isNeg0(a) ? b : a;
  return a > b ? a : b;
};
export const fclamp = (a: number, b: number, c: number): number => fmin(fmax(a, fmin(b, c)), fmax(b, c));
export const fsat = (a: number): number => fmin(fmax(a, 0), 1);
export const fmix = (a: number, b: number, c: number): number => (1 - c) * a + c * b;
export const fsmooth = (a: number, b: number, c: number): number => {
  const t = fsat((c - fmin(a, b)) / fabs(b - a));
  return t * t * (3 - 2 * t);
};
/** `a % b` semantics: NaN if a is infinite or b is zero, a if b is infinite, else a - b * trunc(a / b) (sign of the dividend). */
export const frem = (a: number, b: number): number => {
  if (Number.isNaN(a) || Number.isNaN(b) || !Number.isFinite(a) || b === 0) return NaN;
  if (!Number.isFinite(b)) return a;
  return a % b;
};

// ---- vectorised float ops -------------------------------------------------------------
export const R = {
  abs: (a: number | number[]) => map1(a, fabs),
  sign: (a: number | number[]) => map1(a, fsign),
  trunc: (a: number | number[]) => map1(a, ftrunc),
  floor: (a: number | number[]) => map1(a, ffloor),
  ceil: (a: number | number[]) => map1(a, fceil),
  round: (a: number | number[]) => map1(a, fround),
  fract: (a: number | number[]) => map1(a, ffract),
  neg: (a: number | number[]) => map1(a, (x) => -x),
  add: (a: number | number[], b: number | number[]) => map2(a, b, (x, y) => x + y),
  sub: (a: number | number[], b: number | number[]) => map2(a, b, (x, y) => x - y),
  mul: (a: number | number[], b: number | number[]) => map2(a, b, (x, y) => x * y),
  div: (a: number | number[], b: number | number[]) => map2(a, b, (x, y) => x / y),
  rem: (a: number | number[], b: number | number[]) => map2(a, b, frem),
  min: (a: number | number[], b: number | number[]) => map2(a, b, fmin),
  max: (a: number | number[], b: number | number[]) => map2(a, b, fmax),
  clamp: (a: number | number[], b: number | number[], c: number | number[]) => map3(a, b, c, fclamp),
  saturate: (a: number | number[]) => map1(a, fsat),
  mix: (a: number | number[], b: number | number[], c: number | number[]) => map3(a, b, c, fmix),
  smoothStep: (a: number | number[], b: number | number[], c: number | number[]) => map3(a, b, c, fsmooth),
  rad: (a: number | number[]) => map1(a, (x) => (x * Math.PI) / 180),
  deg: (a: number | number[]) => map1(a, (x) => (x * 180) / Math.PI),
  sin: (a: number | number[]) => map1(a, (x) => (x === 0 ? x : Number.isFinite(x) ? Math.sin(x) : NaN)),
  cos: (a: number | number[]) => map1(a, (x) => (x === 0 ? 1 : Number.isFinite(x) ? Math.cos(x) : NaN)),
  tan: (a: number | number[]) => map1(a, (x) => (x === 0 ? x : Number.isFinite(x) ? Math.tan(x) : NaN)),
  asin: (a: number | number[]) => map1(a, (x) => (x === 0 ? x : Math.abs(x) > 1 ? NaN : Math.asin(x))),
  acos: (a: number | number[]) => map1(a, (x) => (x === 1 ? 0 : Math.abs(x) > 1 ? NaN : Math.acos(x))),
  atan: (a: number | number[]) => map1(a, (x) => (x === 0 ? x : x === Infinity ? Math.PI / 2 : x === -Infinity ? -Math.PI / 2 : Math.atan(x))),
  atan2: (a: number | number[], b: number | number[]) => map2(a, b, Math.atan2),
  sinh: (a: number | number[]) => map1(a, Math.sinh),
  cosh: (a: number | number[]) => map1(a, Math.cosh),
  tanh: (a: number | number[]) => map1(a, Math.tanh),
  asinh: (a: number | number[]) => map1(a, Math.asinh),
  acosh: (a: number | number[]) => map1(a, (x) => (x < 1 ? NaN : Math.acosh(x))),
  atanh: (a: number | number[]) => map1(a, (x) => (Math.abs(x) > 1 ? NaN : Math.atanh(x))),
  exp: (a: number | number[]) => map1(a, Math.exp),
  log: (a: number | number[]) => map1(a, (x) => (x < 0 ? NaN : Math.log(x))),
  log2: (a: number | number[]) => map1(a, (x) => (x < 0 ? NaN : Math.log2(x))),
  log10: (a: number | number[]) => map1(a, (x) => (x < 0 ? NaN : Math.log10(x))),
  sqrt: (a: number | number[]) => map1(a, (x) => (x < 0 ? NaN : Math.sqrt(x))),
  cbrt: (a: number | number[]) => map1(a, Math.cbrt),
  /** IEEE pow with the two changes of l.1458-1459: NaN^(+-0) = 1 and (+-1)^(+-Inf), (+-1)^NaN are NaN. */
  pow: (a: number | number[], b: number | number[]) =>
    map2(a, b, (x, y) => {
      if (Number.isNaN(x) && y === 0) return 1;
      if (Math.abs(x) === 1 && (!Number.isFinite(y) || Number.isNaN(y))) return NaN;
      return x ** y;
    })
};

// ---- vector ops -------------------------------------------------------------------
export const vlength = (a: number[]): number => {
  if (a.some((x) => x === Infinity || x === -Infinity)) return Infinity;
  if (a.some(Number.isNaN)) return NaN;
  if (a.every((x) => x === 0)) return 0;
  return Math.hypot(...a);
};
export const vnormalize = (a: number[]): { value: number[]; isValid: boolean } => {
  const l = vlength(a);
  if (l === 0 || Number.isNaN(l) || l === Infinity) return { value: a.map(() => 0), isValid: false };
  return { value: a.map((x) => x / l), isValid: true };
};
export const vdot = (a: number[], b: number[]): number => a.reduce((s, x, i) => s + x * b[i], 0);
export const vcross = (a: number[], b: number[]): number[] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const vrotate2D = (a: number[], ang: number): number[] => [a[0] * Math.cos(ang) - a[1] * Math.sin(ang), a[0] * Math.sin(ang) + a[1] * Math.cos(ang)];
/** a + 2 * (r x (r x a) + w * (r x a))  (l.1633-1636). */
export const vrotate3D = (a: number[], q: number[]): number[] => {
  const r = q.slice(0, 3);
  const rxa = vcross(r, a);
  const rxrxa = vcross(r, rxa);
  return a.map((x, i) => x + 2 * (rxrxa[i] + q[3] * rxa[i]));
};

// ---- matrices (column-major) -------------------------------------------------------------
const at = (m: number[], n: number, r: number, c: number) => m[c * n + r];
export const mtranspose = (m: number[]): number[] => {
  const n = Math.sqrt(m.length);
  return m.map((_, i) => at(m, n, Math.floor(i / n), i % n)); // out(r,c) = in(c,r): index c*n+r holds in(row c, col r)
};
/** Laplace expansion (independent of any elimination order an engine may use). */
export const mdet = (m: number[]): number => {
  const n = Math.sqrt(m.length);
  const sub = (r0: number, c0: number): number[] => {
    const out: number[] = [];
    for (let c = 0; c < n; c++) for (let r = 0; r < n; r++) if (r !== r0 && c !== c0) out.push(at(m, n, r, c));
    return out;
  };
  if (n === 1) return m[0];
  if (n === 2) return m[0] * m[3] - m[2] * m[1];
  let d = 0;
  for (let c = 0; c < n; c++) d += (c % 2 ? -1 : 1) * at(m, n, 0, c) * mdet(sub(0, c));
  return d;
};
/** Inverse through the adjugate: (1 / det) * cofactor^T. */
export const minverse = (m: number[]): { value: number[]; isValid: boolean } => {
  const n = Math.sqrt(m.length);
  const d = mdet(m);
  if (d === 0 || !Number.isFinite(d)) return { value: m.map(() => 0), isValid: false };
  const out = new Array<number>(m.length);
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      const minor: number[] = [];
      for (let cc = 0; cc < n; cc++) for (let rr = 0; rr < n; rr++) if (rr !== r && cc !== c) minor.push(at(m, n, rr, cc));
      const cof = ((r + c) % 2 ? -1 : 1) * (n === 2 ? minor[0] : mdet(minor));
      out[r * n + c] = cof / d; // inverse(c', r') = cofactor(r', c') / det  -> stored at column r, row c
    }
  return { value: out, isValid: true };
};
export const mmul = (a: number[], b: number[]): number[] => {
  const n = Math.sqrt(a.length);
  const out = new Array<number>(a.length).fill(0);
  for (let c = 0; c < n; c++) for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) out[c * n + r] += at(a, n, r, k) * at(b, n, k, c);
  return out;
};
/** M * v with M column-major (column vector convention; l.1652-1683). */
export const mtransform = (v: number[], m: number[]): number[] => {
  const n = v.length;
  return v.map((_, r) => v.reduce((s, x, c) => s + at(m, n, r, c) * x, 0));
};
/** T * R * S exactly as printed in l.1844-1869 (column-major result). */
export const mcompose = (t: number[], r: number[], s: number[]): number[] => {
  const [rx, ry, rz, rw] = r;
  return [
    s[0] * (1 - 2 * (ry * ry + rz * rz)), s[0] * 2 * (rx * ry + rz * rw), s[0] * 2 * (rx * rz - ry * rw), 0,
    s[1] * 2 * (rx * ry - rz * rw), s[1] * (1 - 2 * (rx * rx + rz * rz)), s[1] * 2 * (ry * rz + rx * rw), 0,
    s[2] * 2 * (rx * rz + ry * rw), s[2] * 2 * (ry * rz - rx * rw), s[2] * (1 - 2 * (rx * rx + ry * ry)), 0,
    t[0], t[1], t[2], 1
  ];
};
/** Unit quaternion of a rotation matrix B (column-major 3x3; the spec leaves the algorithm open, any correct one gives +-q). */
export const quatFromMat3 = (m: number[]): number[] => {
  const m00 = m[0], m10 = m[1], m20 = m[2], m01 = m[3], m11 = m[4], m21 = m[5], m02 = m[6], m12 = m[7], m22 = m[8];
  const tr = m00 + m11 + m22;
  let q: number[];
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s];
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
  }
  return q;
};
/** Decompose (l.1880-1937) for a matrix produced by matCompose (positive determinant case, no shear). */
export const mdecompose = (a: number[]): { translation: number[]; rotation: number[]; scale: number[] } => {
  const col = (c: number) => [a[c * 4], a[c * 4 + 1], a[c * 4 + 2]];
  const s = [0, 1, 2].map((c) => vlength(col(c)));
  const b: number[] = [];
  for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) b.push(a[c * 4 + r] / s[c]);
  const det = mdet(b);
  const scale = det < 0 ? [-s[0], s[1], s[2]] : s;
  if (det < 0) for (let r = 0; r < 3; r++) b[r] = -b[r];
  return { translation: [a[12], a[13], a[14]], rotation: quatFromMat3(b), scale };
};

// ---- quaternions (x, y, z, w) -------------------------------------------------------------
export const qconj = (a: number[]): number[] => [-a[0], -a[1], -a[2], a[3]];
export const qmul = (a: number[], b: number[]): number[] => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] + a[1] * b[3] + a[2] * b[0] - a[0] * b[2],
  a[3] * b[2] + a[2] * b[3] + a[0] * b[1] - a[1] * b[0],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
];
export const qangle = (a: number[], b: number[]): number => 2 * Math.acos(vdot(a, b));
export const qfromAxisAngle = (axis: number[], ang: number): number[] => [...axis.map((x) => x * Math.sin(0.5 * ang)), Math.cos(0.5 * ang)];
export const qtoAxisAngle = (a: number[]): { axis: number[]; angle: number } => {
  // l.2095: |w| close to one -> angle 0 and an axis-aligned axis; any other w (also |w| > 1: the input is not unit, nothing normalizes it) goes through the formulas of step 2
  if (Math.abs(Math.abs(a[3]) - 1) < 1e-12) return { axis: [1, 0, 0], angle: 0 };
  const s = Math.sqrt(1 - a[3] * a[3]);
  return { axis: [a[0] / s, a[1] / s, a[2] / s], angle: 2 * Math.acos(a[3]) };
};
export const qfromDirections = (a: number[], b: number[]): number[] => {
  const c = vdot(a, b);
  const r = vnormalize(vcross(a, b)).value;
  const k = Math.sqrt(0.5 - 0.5 * c);
  return [r[0] * k, r[1] * k, r[2] * k, Math.sqrt(0.5 + 0.5 * c)];
};
export const qfromUpForward = (up: number[], fwd: number[]): number[] => {
  const s = vnormalize(vcross(up, fwd)).value;
  const t = vcross(fwd, s);
  // M = ((sx, tx, rx), (sy, ty, ry), (sz, tz, rz)): columns s, t, r
  return quatFromMat3([...s, ...t, ...fwd]);
};
/** Tait-Bryan intrinsic angles applied in `order` (default yxz): q = q_first * q_second * q_third. */
export const qfromAngles = (x: number, y: number, z: number, order: string): number[] => {
  const ax: Record<string, number[]> = { x: qfromAxisAngle([1, 0, 0], x), y: qfromAxisAngle([0, 1, 0], y), z: qfromAxisAngle([0, 0, 1], z) };
  return qmul(qmul(ax[order[0]], ax[order[1]]), ax[order[2]]);
};
export const qslerp = (a: number[], b0: number[], c: number): number[] => {
  let b = b0;
  let d = vdot(a, b);
  if (d < 0) {
    d = -d;
    b = b.map((x) => -x);
  }
  let ka: number, kb: number;
  if (d > 1 - 1e-12) {
    ka = 1 - c;
    kb = c;
  } else {
    const w = Math.acos(d);
    ka = Math.sin(w * (1 - c)) / Math.sin(w);
    kb = Math.sin(w * c) / Math.sin(w);
  }
  return a.map((x, i) => x * ka + b[i] * kb);
};
/** math/slerp for float2 (l.1684-1717): rotation of the unit vectors with a signed angle. */
export const vslerp2 = (a: number[], b: number[], c: number): number[] => {
  const la = vlength(a), lb = vlength(b);
  // l.1700-1703: a (nearly) zero-length operand -> plain linear interpolation (exactly zero is "close to zero" for every threshold)
  if (la === 0 || lb === 0) return a.map((x, i) => (1 - c) * x + c * b[i]);
  const ua = a.map((x) => x / la), ub = b.map((x) => x / lb);
  let th = Math.acos(vdot(ua, ub));
  if (ua[0] * ub[1] - ua[1] * ub[0] < 0) th = -th;
  const L = (1 - c) * la + c * lb;
  return [(ua[0] * Math.cos(c * th) - ua[1] * Math.sin(c * th)) * L, (ua[0] * Math.sin(c * th) + ua[1] * Math.cos(c * th)) * L];
};
/** math/slerp for float3 (l.1718-1747), generic case (neither near-parallel nor near-opposite). */
export const vslerp3 = (a: number[], b: number[], c: number): number[] => {
  const la = vlength(a), lb = vlength(b);
  if (la === 0 || lb === 0) return a.map((x, i) => (1 - c) * x + c * b[i]); // l.1731-1734
  const ua = a.map((x) => x / la), ub = b.map((x) => x / lb);
  const d = vdot(ua, ub);
  if (d === 1) return a.map((x, i) => (1 - c) * x + c * b[i]); // l.1736-1738 (only exactly parallel operands are used: the threshold is implementation-defined)
  const r = vnormalize(vcross(ua, ub)).value;
  const q = qfromAxisAngle(r, c * Math.acos(d));
  const L = (1 - c) * la + c * lb;
  return vrotate3D(ua, q).map((x) => x * L);
};

// ---- int32 (BigInt, exact wrap) ------------------------------------------------------------------
const W = (x: bigint): number => Number(BigInt.asIntN(32, x));
const B = (x: number): bigint => BigInt(x);
export const I = {
  abs: (a: number) => W(a < 0 ? -B(a) : B(a)),
  sign: (a: number) => (a < 0 ? -1 : a > 0 ? 1 : 0),
  neg: (a: number) => W(-B(a)),
  add: (a: number, b: number) => W(B(a) + B(b)),
  sub: (a: number, b: number) => W(B(a) - B(b)),
  mul: (a: number, b: number) => W(B(a) * B(b)),
  /** Truncating division; x / 0 = 0; INT_MIN / -1 wraps to INT_MIN. */
  div: (a: number, b: number) => (b === 0 ? 0 : W(B(a) / B(b))),
  rem: (a: number, b: number) => (b === 0 ? 0 : W(B(a) % B(b))),
  min: (a: number, b: number) => (a < b ? a : b),
  max: (a: number, b: number) => (a > b ? a : b),
  clamp: (a: number, b: number, c: number) => I.min(I.max(a, I.min(b, c)), I.max(b, c)),
  not: (a: number) => W(~B(a)),
  and: (a: number, b: number) => W(B(a) & B(b)),
  or: (a: number, b: number) => W(B(a) | B(b)),
  xor: (a: number, b: number) => W(B(a) ^ B(b)),
  /** Only the low 5 bits of the count are used (l.2829-2841). */
  asr: (a: number, b: number) => W(B(a) >> B(b & 31)),
  lsl: (a: number, b: number) => W(B(a) << B(b & 31)),
  clz: (a: number) => {
    const u = Number(BigInt.asUintN(32, B(a)));
    let n = 0;
    for (let bit = 31; bit >= 0 && !((u >>> bit) & 1); bit--) n++;
    return n;
  },
  ctz: (a: number) => {
    const u = Number(BigInt.asUintN(32, B(a)));
    let n = 0;
    for (let bit = 0; bit < 32 && !((u >>> bit) & 1); bit++) n++;
    return n;
  },
  popcnt: (a: number) => {
    const u = Number(BigInt.asUintN(32, B(a)));
    let n = 0;
    for (let bit = 0; bit < 32; bit++) n += (u >>> bit) & 1;
    return n;
  }
};

// ---- conversions (l.3123-3260) -------------------------------------------------------------------
export const C = {
  boolToInt: (a: boolean) => (a ? 1 : 0),
  boolToFloat: (a: boolean) => (a ? 1 : 0),
  intToBool: (a: number) => a !== 0,
  intToFloat: (a: number) => a,
  floatToBool: (a: number) => !(Number.isNaN(a) || a === 0),
  /** l.3236-3250: zero / infinite / NaN -> 0, else truncate and reduce modulo 2^32 into int32 (wrap, NOT saturate). */
  floatToInt: (a: number): number => {
    if (a === 0 || !Number.isFinite(a)) return 0;
    const t = a < 0 ? Math.ceil(a) : Math.floor(a);
    return Number(BigInt.asIntN(32, BigInt(t)));
  }
};

// ---- colour (l.2979-3095) -----------------------------------------------------------------------
export const rgbToOkLCh = (r: number, g: number, b: number): { l: number; c: number; h: number } => {
  const l_ = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m_ = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s_ = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
  const [cl, cm, cs] = [Math.cbrt(l_), Math.cbrt(m_), Math.cbrt(s_)];
  const L = 0.2104542553 * cl + 0.793617785 * cm - 0.0040720468 * cs;
  const a = 1.9779984951 * cl - 2.428592205 * cm + 0.4505937099 * cs;
  const bb = 0.0259040371 * cl + 0.7827717662 * cm - 0.808675766 * cs;
  return { l: L, c: Math.sqrt(a * a + bb * bb), h: Math.atan2(bb, a) }; // "atan2 with a and b input values swapped": atan2(b, a)
};
export const rgbFromOkLCh = (L: number, C_: number, h: number): { r: number; g: number; b: number } => {
  const a = C_ * Math.cos(h), b = C_ * Math.sin(h);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const [l3, m3, s3] = [l_ ** 3, m_ ** 3, s_ ** 3];
  return { r: 4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3, g: -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3, b: -0.0041960863 * l3 - 0.7034186147 * m3 + 1.7076147010 * s3 };
};
