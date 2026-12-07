export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.trim().replace("#", "");
  if (h.startsWith("rgb")) return [0, 0, 0];
  const full = h.length === 3 ? h.split("").map((x) => x + x).join("") : h.slice(0, 6);
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function parseColor(col: string): [number, number, number, number] {
  const s = col.trim();
  if (s.startsWith("#")) {
    const [r, g, b] = hexToRgb(s);
    return [r, g, b, 1];
  }
  const m = s.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1];
  }
  return [0, 0, 0, 1];
}

export function rgba(col: string, a: number): string {
  const [r, g, b, a0] = parseColor(col);
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, a * a0)).toFixed(3)})`;
}

export function lerpColor(from: string, to: string, k: number): string {
  const A = parseColor(from);
  const B = parseColor(to);
  const t = Math.max(0, Math.min(1, k));
  const v = A.map((x, i) => x + (B[i] - x) * t);
  return `rgba(${Math.round(v[0])},${Math.round(v[1])},${Math.round(v[2])},${v[3].toFixed(3)})`;
}

export function bezier(c: [number, number][], u: number): [number, number] {
  const m = 1 - u;
  const a = m * m * m;
  const b = 3 * m * m * u;
  const cc = 3 * m * u * u;
  const d = u * u * u;
  return [a * c[0][0] + b * c[1][0] + cc * c[2][0] + d * c[3][0], a * c[0][1] + b * c[1][1] + cc * c[2][1] + d * c[3][1]];
}

/** Parameter u at which the curve reaches x (x is monotonic in u for our curves). */
export function solveBezierX(c: [number, number][], x: number): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (bezier(c, mid)[0] < x) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export function niceTicks(lo: number, hi: number, count: number): number[] {
  const span = hi - lo;
  if (!(span > 0)) return [lo];
  const raw = span / Math.max(1, count);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

export const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
