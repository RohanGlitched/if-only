export interface SpotPoint {
  /** unix seconds */
  t: number;
  /** price */
  p: number;
}

export interface BranchPoint {
  t: number;
  cYes: number;
  cNo: number;
}

export type ForkStatus = { kind: "open" } | { kind: "resolved"; winner: 0 | 1 };

export interface ForkChartProps {
  /** spot price history, ascending by t */
  history: SpotPoint[];
  /** branch marks over time (C_yes, C_no), ascending by t */
  branches?: BranchPoint[];
  /** unix seconds: where the line forks */
  now: number;
  /** unix seconds: where the branches end */
  resolveTs: number;
  /** YES-world mark now */
  cYes: number;
  /** NO-world mark now */
  cNo: number;
  /** pm-AMM probability of YES */
  pAmm: number;
  status: ForkStatus;
  /** asset symbol for readouts, e.g. "SOL" */
  symbol?: string;
  /** optional condition line for oracle events */
  threshold?: number;
  thresholdLabel?: string;
  /** smaller type and fewer labels, for embeds */
  compact?: boolean;
  /** fraction of the plot used by history (default 0.6) */
  splitAt?: number;
  /** accessible summary for screen readers */
  ariaLabel?: string;
  className?: string;
  /** lighter chrome for embeds like the landing hero: no in-canvas captions, softer grid */
  quiet?: boolean;
  /** draw the faint branch-mark history before "now" (off by default: one clean spot line) */
  showWorldHistory?: boolean;
  /** the viewer's position in the headline market per world, for P&L in the hover readout */
  myPosition?: { yes?: { size: number; entry: number }; no?: { size: number; entry: number } };
  /** short names for the two worlds, drawn at the branch ends instead of "YES 50%" (e.g. "Fed hikes") */
  worldLabels?: { yes: string; no: string };
  /** plain-words caption over the impact figure (e.g. "If the Fed hikes, SOL is priced lower by") */
  impactCaption?: string;
  /** duration of the first-paint draw-in, ms (default 900) */
  revealMs?: number;
  /** label under the fork point (default "Now"); e.g. "Resolved 07:15" for a resolved event */
  nowLabel?: string;
  /** label at the right end of the time axis (default: the resolution date and time) */
  endLabel?: string;
  /** a short note on the clock used by the axis, drawn with the spot label (e.g. "local time") */
  timeNote?: string;
  /** top-right label once resolved (default "Resolved YES" / "Resolved NO"); the hero's example run says "If NO happens" */
  resolvedLabel?: (winner: 0 | 1) => string;
  /** v2 look: the terminal instrument, the hero band (no axes, transparent) or a small card */
  variant?: "terminal" | "hero" | "card";
  /** the world the viewer is in: its branch is emphasised, and the lens shows the other one */
  world?: 0 | 1;
  /** the If-Only Lens over the future part of the chart */
  lens?: boolean;
  /** a click inside the lens switches to the world it shows */
  onLensSwitch?: (w: 0 | 1) => void;
  /** start the draw-in later (the hero waits for its entrance) */
  heroRevealDelayMs?: number;
  /** top-right status (default "Resolves in …"), e.g. "Resolving 0:42" after the deadline */
  statusLabel?: string;
  /** what the lens says about the other world: your balances there and the open ticket */
  whatIf?: { balances?: [number, number]; ticket?: { world: 0 | 1; size: number; entry: number } | null };
  /** called when the resolve animation finishes */
  onResolved?: (winner: 0 | 1) => void;
}

export interface ForkChartHandle {
  /** play the resolution: the loser dissolves and the winner lands */
  resolve(winner: 0 | 1): void;
  /** back to the open fork (lab only) */
  reset(): void;
}
