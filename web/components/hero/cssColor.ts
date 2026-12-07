/**
 * Read a CSS custom property as an [r, g, b] triple (0–255), whatever form the stylesheet left it in.
 * The production CSS minifier shortens `#ffffff` to `#fff`, and a theme may use rgb(), hsl() or oklch(); a hand parser
 * gets those wrong. The browser already knows how to paint any colour, so paint it once on a 1×1 canvas and read
 * the pixel back.
 */
let probe: CanvasRenderingContext2D | null | undefined;

function probeCtx(): CanvasRenderingContext2D | null {
  if (probe !== undefined) return probe;
  const cv = document.createElement("canvas");
  cv.width = 1;
  cv.height = 1;
  probe = cv.getContext("2d", { willReadFrequently: true });
  return probe;
}

function expandHex(v: string): [number, number, number] | null {
  const m = v.match(/^#([0-9a-f]{3,8})$/i);
  if (!m) return null;
  let h = m[1];
  if (h.length === 3 || h.length === 4) h = [...h.slice(0, 3)].map((c) => c + c).join("");
  else if (h.length === 8) h = h.slice(0, 6);
  if (h.length !== 6) return null;
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function cssColor(value: string, fallback: [number, number, number] = [0, 0, 0]): [number, number, number] {
  const v = value.trim();
  if (!v) return fallback;
  const hex = expandHex(v);
  if (hex) return hex;
  const ctx = probeCtx();
  if (!ctx) return fallback;
  // a sentinel first, so an unparseable value is caught rather than painting the previous colour
  ctx.fillStyle = "#010203";
  ctx.fillStyle = v;
  if (ctx.fillStyle === "#010203" && v.toLowerCase() !== "#010203") return fallback;
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillRect(0, 0, 1, 1);
  const d = ctx.getImageData(0, 0, 1, 1).data;
  return [d[0], d[1], d[2]];
}

/** A custom property on :root (or `el`), as 0–255 RGB. */
export function cssVarRgb(name: string, fallback: [number, number, number] = [0, 0, 0], el?: Element): [number, number, number] {
  const v = getComputedStyle(el ?? document.documentElement).getPropertyValue(name);
  return cssColor(v, fallback);
}
