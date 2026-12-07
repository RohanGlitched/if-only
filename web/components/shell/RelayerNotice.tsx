"use client";

import { useEffect, useState } from "react";

/**
 * A calm one-line notice under the top bar when our devnet fee helper (the relayer) has less than a few hours of SOL
 * left at its measured burn, or is paused. Reads /api/runway (cached a minute) on load and every 5 minutes.
 */
export function RelayerNotice() {
  const [low, setLow] = useState(false);
  useEffect(() => {
    let alive = true;
    const check = () =>
      fetch("/api/runway")
        .then((r) => (r.ok ? r.json() : null))
        .then((j: { relayerLow?: boolean } | null) => alive && setLow(!!j?.relayerLow))
        .catch(() => {});
    check();
    const t = setInterval(check, 5 * 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  if (!low) return null;
  return (
    <div role="status" aria-live="polite" className="border-b border-line bg-raised">
      <p className="mx-auto max-w-[1520px] px-4 py-2 text-xs text-ink-2 md:px-6">
        Our devnet fee helper is running low on SOL, so sponsored transactions may pause for a short while. Nothing in your wallet is affected.
      </p>
    </div>
  );
}
