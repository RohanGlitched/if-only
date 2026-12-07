import idl from "@/lib/idl/if_only.json";

const PROGRAM_ERRORS = new Map<number, string>(
  ((idl as { errors?: { code: number; msg?: string; name: string }[] }).errors ?? []).map((e) => [e.code, e.msg ?? e.name]),
);

function sentence(s: string): string {
  const t = s.trim().replace(/\s+/g, " ");
  if (!t) return t;
  const c = t[0].toUpperCase() + t.slice(1);
  return /[.!?]$/.test(c) ? c : `${c}.`;
}

/** One plain sentence for any error thrown while building, signing or relaying a transaction. */
export function explainError(e: unknown): string {
  const raw = e instanceof Error ? e.message : typeof e === "string" ? e : JSON.stringify(e ?? "");
  const text = raw ?? "";

  const hex = text.match(/custom program error: 0x([0-9a-f]+)/i);
  const dec = text.match(/Error Number: (\d+)/) ?? text.match(/"Custom":\s*(\d+)/);
  const code = hex ? parseInt(hex[1], 16) : dec ? Number(dec[1]) : null;
  if (code !== null) {
    const msg = PROGRAM_ERRORS.get(code);
    if (msg) return sentence(msg);
    if (code === 1) return "Your wallet does not have enough practice USDC for this. Get some from the faucet.";
    if (code === 3012 || code === 3007) return "An account this action needs is missing on devnet. Refresh and try again.";
    if (code === 2006 || code === 2003) return "An account did not match what the program expected. Refresh and try again.";
  }
  if (/insufficient lamports|insufficient funds for rent|Attempt to debit an account but found no record of a prior credit/i.test(text))
    return "This wallet needs a little devnet SOL to open its account for this event.";
  if (/User rejected|rejected the request|declined/i.test(text)) return "The wallet did not sign. Nothing was sent.";
  if (/Blockhash not found|block height exceeded|expired/i.test(text)) return "The transaction expired before it landed. Try again.";
  if (/Failed to fetch|NetworkError|fetch failed/i.test(text)) return "Could not reach the network. Check your connection and try again.";
  if (/Account does not exist|could not find account/i.test(text)) return "An account this action needs does not exist on devnet yet.";
  // Messages we wrote ourselves are already one sentence.
  if (text && text.length < 220 && !/[{}[\]]/.test(text)) return sentence(text);
  return "The program rejected this transaction. Check the amounts and try again.";
}
