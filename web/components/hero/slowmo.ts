/**
 * Capture aid: `?slowmo=N` (2–50) slows the landing entrance N times so headless software rendering can record its
 * frames (scripts/frames-v2.mjs). It changes nothing else, and without the parameter it is 1.
 */
export function slowmo(): number {
  if (typeof window === "undefined") return 1;
  const v = Number(new URLSearchParams(window.location.search).get("slowmo"));
  return v >= 2 && v <= 50 ? v : 1;
}
