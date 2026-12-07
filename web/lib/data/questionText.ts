/**
 * Display mapping for event questions written on chain before the standard format settled. The on-chain text cannot
 * change; every reader of decoded events sees the standard wording instead:
 *   "BTC ≥ $47,830 at 09:00 UTC?"                      → "Will BTC be at or above $47,830 at 09:00 UTC on Monday Dec 7?"
 *   "Will SOL be at or above $61.70 at 00:00 UTC on 08 Dec?" → "… at 00:00 UTC on Tuesday Dec 8?"
 * Anything else passes through unchanged.
 */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function dayLabel(resolveTs: number): string {
  const d = new Date(resolveTs * 1000);
  const wd = d.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  return `${wd} ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

export function displayQuestion(q: string, resolveTs: number): string {
  if (!q || !resolveTs) return q;
  // shorthand: "SYM ≥ $X at HH:MM UTC?" / "SYM < $X at HH:MM UTC?"
  const short = q.match(/^([A-Z]{2,6})\s*(≥|>=|<)\s*(\$[\d,.]+)\s+at\s+(\d{2}:\d{2})\s+UTC\?$/);
  if (short) {
    const [, sym, cmp, px, hm] = short;
    return `Will ${sym} be ${cmp === "<" ? "below" : "at or above"} ${px} at ${hm} UTC on ${dayLabel(resolveTs)}?`;
  }
  // old date tail: "… UTC on 08 Dec?"
  const tail = q.match(/^(.* UTC) on \d{1,2} [A-Z][a-z]{2}\?$/);
  if (tail) return `${tail[1]} on ${dayLabel(resolveTs)}?`;
  return q;
}
