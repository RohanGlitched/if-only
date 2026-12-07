"use client";

/**
 * The indexer's lifetime summary (iff_stats/summary, written by the keeper): distinct wallets counted once, the house
 * market makers' share, and, once the keeper labels them, outside traders apart from the team's own test wallets.
 * One fetch shared by every caller, so the landing strip, /stats and /vault read the same numbers at the same time.
 */
import { useEffect, useState } from "react";
import { houseShareFromSummary, type HouseShare } from "@/lib/houseShare";

export interface PeopleSplit {
  /** wallets that are neither labelled bots nor the team's own test wallets */
  outside: number;
  /** the team's own test and demo wallets */
  team: number | null;
  /** labelled house market makers */
  bots: number | null;
  /** outside wallets' lifetime volume, dollars, when reported */
  outsideVolume: number | null;
}

export interface StatsSummary {
  uniqueWallets: number;
  uniqueBots: number;
  /** wallets other than the labelled bots (outside traders plus the team's test wallets) */
  uniqueOther: number;
  activeOther24h: number | null;
  houseShare: HouseShare | null;
  people: PeopleSplit | null;
  /** lifetime volume and trade count, for the average trade size */
  lifetime: { volume: number; trades: number } | null;
}

const n = (v: unknown): number | null => {
  const x = Number(v);
  return v !== null && v !== undefined && v !== "" && Number.isFinite(x) && x >= 0 ? x : null;
};

/** Reads `people` in the shapes the keeper may write: { outside, team, bots } or longer names. */
export function peopleFrom(x: unknown): PeopleSplit | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  const outside = n(o.outside ?? o.outsideWallets ?? o.wallets ?? o.people ?? o.real ?? o.external);
  if (outside === null) return null;
  return {
    outside,
    team: n(o.team ?? o.teamTest ?? o.teamTestWallets ?? o.test ?? o.teamWallets),
    bots: n(o.bots ?? o.botWallets ?? o.house),
    outsideVolume: n(o.outsideVolume ?? o.outsideVolumeUsd ?? o.volumeUsd ?? o.volume),
  };
}

/**
 * The keeper writes people as { wallets, volumeUsd, … } and the team count beside it (teamWallets). Every wallet that
 * is not a bot is either a person or a team test wallet, so the team count follows from the totals when it is absent.
 */
function withTeam(p: PeopleSplit | null, teamWallets: number | null, nonBot: number, bots: number): PeopleSplit | null {
  if (!p) return null;
  return { ...p, team: p.team ?? teamWallets ?? Math.max(0, nonBot - p.outside), bots: p.bots ?? bots };
}

export function parseSummary(j: unknown): StatsSummary | null {
  if (!j || typeof j !== "object") return null;
  const o = j as Record<string, unknown>;
  const total = n(o.uniqueWallets);
  const bots = n(o.uniqueBots);
  if (total === null || bots === null) return null;
  const pts = Array.isArray(o.points) ? (o.points as { volume?: number; trades?: number }[]) : [];
  const volume = pts.reduce((s, p) => s + (Number(p.volume) || 0), 0);
  const trades = pts.reduce((s, p) => s + (Number(p.trades) || 0), 0);
  return {
    uniqueWallets: total,
    uniqueBots: bots,
    uniqueOther: n(o.uniqueNonBot ?? o.uniquePeople) ?? Math.max(0, total - bots),
    activeOther24h: n(o.activeNonBot24h ?? o.activePeople24h),
    houseShare: houseShareFromSummary(o.houseShare),
    people: withTeam(peopleFrom(o.people), n(o.teamWallets), n(o.uniqueNonBot ?? o.uniquePeople) ?? Math.max(0, total - bots), bots),
    lifetime: trades > 0 ? { volume, trades } : null,
  };
}

let cache: { at: number; p: Promise<StatsSummary | null> } | null = null;
const TTL = 60_000;

function load(): Promise<StatsSummary | null> {
  const now = Date.now();
  if (cache && now - cache.at < TTL) return cache.p;
  // the daily series over all time carries the lifetime summary alongside it
  const p = fetch(`/api/indexer/stats?bucket=1d&from=${Math.floor(now / 1000) - 399 * 86400}`, { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then(parseSummary)
    .catch(() => null);
  cache = { at: now, p };
  return p;
}

/** The lifetime summary, re-read every minute. undefined while loading, null when the indexer has none. */
export function useStatsSummary(enabled = true): StatsSummary | null | undefined {
  const [s, setS] = useState<StatsSummary | null | undefined>(undefined);
  useEffect(() => {
    if (!enabled) return;
    let stop = false;
    const tick = () =>
      load().then((x) => {
        if (!stop) setS(x);
      });
    tick();
    const t = setInterval(tick, TTL);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [enabled]);
  return enabled ? s : null;
}
