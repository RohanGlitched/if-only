import { ImageResponse } from "next/og";

export const alt = "If Only: trade the world you believe in. Perps that only exist if it happens.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const BG = "#0C1124";
const INK = "#E9ECF7";
const INK2 = "#9AA3C4";
const LINE = "#28304F";
const YES = "#6B8CFF";
const NO = "#F4B740";

/** Shared by opengraph-image and twitter-image. */
export function renderShareImage() {
  // A calm price line that forks at "now" into an azure YES world and an amber NO world.
  const hist =
    "M -10 478 C 30 470, 60 490, 100 480 S 170 456, 210 468 S 280 492, 320 474 S 390 450, 430 462 S 500 484, 550 470 S 590 462, 610 466";
  const yes = "M 610 466 C 760 466, 790 384, 1060 380";
  const no = "M 610 466 C 760 466, 790 552, 1060 556";
  const lens = `${yes} L 1060 556 C 790 552, 760 466, 610 466 Z`;

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", position: "relative", background: BG, fontFamily: "sans-serif" }}>
        <svg width="1200" height="630" viewBox="0 0 1200 630" style={{ position: "absolute", left: 0, top: 0 }}>
          <defs>
            <linearGradient id="lens" x1="0" y1="380" x2="0" y2="556" gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor={YES} stopOpacity="0.24" />
              <stop offset="0.5" stopColor={INK2} stopOpacity="0.05" />
              <stop offset="1" stopColor={NO} stopOpacity="0.24" />
            </linearGradient>
          </defs>
          <rect x="610" y="340" width="450" height="250" fill="#1B2242" fillOpacity="0.5" />
          <line x1="610" y1="340" x2="610" y2="590" stroke={LINE} strokeWidth="2" strokeDasharray="4 8" />
          <line x1="1060" y1="340" x2="1060" y2="590" stroke={LINE} strokeWidth="2" />
          <path d={lens} fill="url(#lens)" />
          <path d={hist} stroke={INK} strokeWidth="5" fill="none" strokeLinecap="round" />
          <path d={no} stroke={NO} strokeWidth="5" fill="none" strokeLinecap="round" strokeOpacity="0.85" />
          <path d={yes} stroke={YES} strokeWidth="8" fill="none" strokeLinecap="round" />
          <circle cx="1060" cy="380" r="8" fill={YES} />
          <circle cx="1060" cy="556" r="7" fill={NO} />
          <circle cx="610" cy="466" r="11" fill={INK} />
          <circle cx="610" cy="466" r="20" fill="none" stroke={INK} strokeOpacity="0.25" strokeWidth="2" />
        </svg>

        <div style={{ position: "absolute", left: 72, top: 60, display: "flex", alignItems: "center" }}>
          <svg width="62" height="44" viewBox="0 0 28 20" fill="none">
            <path d="M2 10H10.5" stroke={INK} strokeWidth="2.4" strokeLinecap="round" />
            <path d="M10.5 10C16 10 16.5 3 25.5 3" stroke={YES} strokeWidth="2.4" strokeLinecap="round" />
            <path d="M10.5 10C16 10 16.5 17 25.5 17" stroke={NO} strokeWidth="2.4" strokeLinecap="round" />
            <circle cx="10.5" cy="10" r="2.2" fill={INK} />
          </svg>
          <div style={{ marginLeft: 18, fontSize: 40, color: INK, letterSpacing: -1 }}>If Only</div>
        </div>

        <div style={{ position: "absolute", left: 72, top: 150, display: "flex", fontSize: 62, color: INK, letterSpacing: -1.5 }}>
          Trade the world you believe in.
        </div>
        <div style={{ position: "absolute", left: 72, top: 238, display: "flex", fontSize: 30, color: INK2 }}>Perps that only exist if it happens.</div>

        <div style={{ position: "absolute", left: 1078, top: 362, display: "flex", fontSize: 26, color: YES }}>If YES</div>
        <div style={{ position: "absolute", left: 1078, top: 538, display: "flex", fontSize: 26, color: NO }}>If NO</div>
      </div>
    ),
    size,
  );
}

export default function Image() {
  return renderShareImage();
}
