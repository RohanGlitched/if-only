"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { LandingSection } from "./Section";

/** Keyframes local to these diagrams. Played once as the row scrolls into view (in turn), then on hover or Replay. */
const CSS = `
@keyframes hw-split-up { from { transform: translate(-78px, 40px); opacity: 0 } 30% { opacity: 1 } to { transform: none; opacity: 1 } }
@keyframes hw-split-dn { from { transform: translate(-78px, -40px); opacity: 0 } 30% { opacity: 1 } to { transform: none; opacity: 1 } }
@keyframes hw-draw { from { stroke-dashoffset: 120 } to { stroke-dashoffset: 0 } }
@keyframes hw-pop { 0% { transform: scale(0.4); opacity: 0 } 60% { transform: scale(1.15); opacity: 1 } to { transform: scale(1); opacity: 1 } }
@keyframes hw-void { from { opacity: 1 } to { opacity: 0.16 } }
@keyframes hw-drift { from { transform: none; opacity: 0.9 } to { transform: translate(var(--dx), var(--dy)); opacity: 0 } }
@keyframes hw-land { from { stroke: var(--yes) } to { stroke: var(--ink) } }
@keyframes hw-fadein { from { opacity: 0 } to { opacity: 1 } }
.hw-play .hw-up { animation: hw-split-up 0.7s cubic-bezier(.2,.8,.2,1) both }
.hw-play .hw-dn { animation: hw-split-dn 0.7s cubic-bezier(.2,.8,.2,1) both }
.hw-play .hw-draw { stroke-dasharray: 120; animation: hw-draw 0.8s cubic-bezier(.2,.8,.2,1) both }
.hw-play .hw-pop { transform-box: fill-box; transform-origin: center; animation: hw-pop 0.5s 0.45s cubic-bezier(.2,.8,.2,1) both }
.hw-play .hw-void { animation: hw-void 0.6s 0.2s ease-out both }
.hw-play .hw-drift { animation: hw-drift 0.7s 0.2s ease-out both }
.hw-play .hw-land { animation: hw-land 0.6s 0.35s ease-out both }
.hw-play .hw-later { animation: hw-fadein 0.4s 0.7s ease-out both }
`;

function Diagram({ label, delay = 0, children }: { label: string; delay?: number; children: (play: boolean) => ReactNode }) {
  const [n, setN] = useState(0);
  const host = useRef<HTMLDivElement>(null);
  const replay = () => setN((x) => x + 1);
  useEffect(() => {
    const el = host.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let t = 0;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        io.disconnect();
        t = window.setTimeout(() => setN((x) => (x === 0 ? 1 : x)), delay);
      },
      { threshold: 0.6 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      window.clearTimeout(t);
    };
  }, [delay]);
  return (
    <div ref={host} className="group relative" onMouseEnter={replay}>
      <svg
        key={n}
        viewBox="0 0 280 140"
        role="img"
        aria-label={label}
        className={`block h-auto w-full ${n > 0 ? "hw-play" : ""}`}
        fill="none"
      >
        {children(n > 0)}
      </svg>
      <button
        type="button"
        onClick={replay}
        className="absolute right-0 bottom-0 rounded-[8px] px-2 py-1 text-xs text-ink-3 opacity-0 transition-opacity group-hover:opacity-100 hover:text-ink focus-visible:opacity-100"
      >
        Replay
      </button>
    </div>
  );
}

function Chip({ x, y, w, text, tone }: { x: number; y: number; w: number; text: string; tone: "ink" | "yes" | "no" }) {
  const stroke = tone === "ink" ? "var(--line-2)" : tone === "yes" ? "var(--yes)" : "var(--no)";
  const fill = tone === "ink" ? "var(--raised)" : tone === "yes" ? "var(--yes-tint-2)" : "var(--no-tint-2)";
  const col = tone === "ink" ? "var(--ink)" : tone === "yes" ? "var(--yes)" : "var(--no)";
  return (
    <g>
      <rect x={x} y={y} width={w} height={26} rx={13} fill={fill} stroke={stroke} strokeWidth={1} />
      <text x={x + w / 2} y={y + 17.5} textAnchor="middle" fontSize={12} fontWeight={600} fill={col} style={{ fontVariantNumeric: "tabular-nums" }}>
        {text}
      </text>
    </g>
  );
}

const STEM = "M18 70 H104";
const UP = "M104 70 C138 70 142 30 186 30";
const DN = "M104 70 C138 70 142 110 186 110";

function SplitDiagram() {
  return (
    <Diagram label="One dollar splits into one YES dollar and one NO dollar" delay={0}>
      {() => (
        <>
          <path d={STEM} stroke="var(--ink-3)" strokeWidth={1.5} strokeLinecap="round" />
          <path d={UP} stroke="var(--yes)" strokeWidth={1.5} strokeLinecap="round" className="hw-draw" />
          <path d={DN} stroke="var(--no)" strokeWidth={1.5} strokeLinecap="round" className="hw-draw" />
          <Chip x={18} y={57} w={48} text="$1" tone="ink" />
          <circle cx={104} cy={70} r={3.5} fill="var(--ink)" />
          <g className="hw-up">
            <Chip x={190} y={17} w={74} text="1 YES$" tone="yes" />
          </g>
          <g className="hw-dn">
            <Chip x={190} y={97} w={74} text="1 NO$" tone="no" />
          </g>
        </>
      )}
    </Diagram>
  );
}

function TradeDiagram() {
  return (
    <Diagram label="The same dollar backs a long in the YES world and a short in the NO world" delay={350}>
      {() => (
        <>
          <path d={STEM} stroke="var(--ink)" strokeWidth={1.75} strokeLinecap="round" />
          <path d="M104 70 C138 70 142 30 264 30" stroke="var(--yes)" strokeWidth={2.25} strokeLinecap="round" className="hw-draw" />
          <path d="M104 70 C138 70 142 110 264 110" stroke="var(--no)" strokeWidth={1.75} strokeLinecap="round" className="hw-draw" />
          <circle cx={104} cy={70} r={3.5} fill="var(--ink)" />
          <g className="hw-pop">
            <circle cx={200} cy={30} r={5} fill="var(--surface)" stroke="var(--yes)" strokeWidth={2} />
          </g>
          <g className="hw-pop">
            <circle cx={200} cy={110} r={5} fill="var(--surface)" stroke="var(--no)" strokeWidth={2} />
          </g>
          <g className="hw-later">
            <text x={200} y={16} textAnchor="middle" fontSize={11.5} fontWeight={600} fill="var(--yes)">
              Long 5x
            </text>
            <text x={200} y={132} textAnchor="middle" fontSize={11.5} fontWeight={600} fill="var(--no)">
              Short 3x
            </text>
          </g>
          <text x={18} y={58} fontSize={11.5} fill="var(--ink-2)">
            One dollar
          </text>
        </>
      )}
    </Diagram>
  );
}

const DOTS = [
  { x: 150, y: 96, dx: "6px", dy: "10px" },
  { x: 168, y: 104, dx: "-4px", dy: "14px" },
  { x: 186, y: 108, dx: "10px", dy: "8px" },
  { x: 204, y: 109, dx: "2px", dy: "16px" },
  { x: 222, y: 110, dx: "12px", dy: "6px" },
  { x: 240, y: 110, dx: "6px", dy: "14px" },
];

function LandDiagram() {
  return (
    <Diagram label="When YES happens, the NO world dissolves and the YES position lands in the real market" delay={700}>
      {(play) => (
        <>
          <path d="M18 70 H104" stroke="var(--ink)" strokeWidth={1.75} strokeLinecap="round" />
          <path
            d="M104 70 C138 70 142 30 186 30 H264"
            stroke={play ? "var(--yes)" : "var(--ink)"}
            strokeWidth={1.75}
            strokeLinecap="round"
            className="hw-land"
          />
          <path
            d={DN.replace("186 110", "264 110")}
            stroke="var(--no)"
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeDasharray="2 5"
            opacity={play ? 1 : 0.16}
            className="hw-void"
          />
          {play &&
            DOTS.map((d, i) => (
              <circle key={i} cx={d.x} cy={d.y} r={1.8} fill="var(--no)" className="hw-drift" style={{ ["--dx" as string]: d.dx, ["--dy" as string]: d.dy }} />
            ))}
          <circle cx={104} cy={70} r={3.5} fill="var(--ink)" />
          <circle cx={264} cy={30} r={4} fill="var(--ink)" className="hw-pop" />
          <text x={264} y={16} textAnchor="end" fontSize={11.5} fontWeight={600} fill="var(--ink)" className="hw-later">
            Lands in Reality
          </text>
          <text x={264} y={132} textAnchor="end" fontSize={11.5} fill="var(--ink-3)" className="hw-later">
            NO world void
          </text>
        </>
      )}
    </Diagram>
  );
}

const STEPS = [
  {
    title: "Split",
    body: "$1 becomes 1 YES$ and 1 NO$. Merge them back any time.",
    diagram: <SplitDiagram />,
  },
  {
    title: "Trade a world",
    body: "Long or short SOL, BTC or ETH inside either world, or both.",
    diagram: <TradeDiagram />,
  },
  {
    title: "Land",
    body: "The world that happens lands in the real market at entry price. The other is void.",
    diagram: <LandDiagram />,
  },
];

export function HowItWorks() {
  return (
    <LandingSection
      id="how"
      variant="center"
      rail="How it works"
      title="How it works"
      lede="An event splits the market into two worlds. Your trade lives in one."
    >
      <style>{CSS}</style>
      <ol className="grid gap-12 md:grid-cols-3 md:gap-0">
        {STEPS.map((s, i) => (
          <li key={s.title} className={`min-w-0 md:px-8 ${i === 0 ? "md:pl-0" : "md:border-l md:border-line"} ${i === 2 ? "md:pr-0" : ""}`}>
            <div className="max-w-[340px]">{s.diagram}</div>
            <div className="mt-8 flex items-center gap-3">
              <span className="num flex h-6 w-6 items-center justify-center rounded-full border border-line-2 text-xs font-medium text-ink-2" aria-hidden="true">
                {i + 1}
              </span>
              <h3 className="text-lg font-semibold text-ink">{s.title}</h3>
            </div>
            <p className="mt-2 max-w-[34ch] text-base text-pretty text-ink-2">{s.body}</p>
          </li>
        ))}
      </ol>
    </LandingSection>
  );
}
