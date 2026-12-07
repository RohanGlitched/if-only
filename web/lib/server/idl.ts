/**
 * The program IDL. Order: IFONLY_IDL_PATH, the program builder's ../sdk/idl/if_only.json (fresh in dev),
 * then the copy bundled at lib/idl/if_only.json (refresh it with `node scripts/sync-idl.mjs`).
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Idl } from "@coral-xyz/anchor";
import bundled from "@/lib/idl/if_only.json";

let cached: { idl: Idl; at: number } | null = null;

export async function loadIdl(): Promise<Idl | null> {
  if (cached && Date.now() - cached.at < 60_000) return cached.idl;
  const candidates = [process.env.IFONLY_IDL_PATH, join(process.cwd(), "..", "sdk", "idl", "if_only.json")].filter(Boolean) as string[];
  for (const p of candidates) {
    try {
      const idl = JSON.parse(await readFile(p, "utf8")) as Idl;
      if (idl && Array.isArray(idl.accounts)) {
        cached = { idl, at: Date.now() };
        return idl;
      }
    } catch {
      // try the next source
    }
  }
  const b = bundled as unknown as Idl;
  if (b && Array.isArray(b.accounts)) {
    cached = { idl: b, at: Date.now() };
    return b;
  }
  return null;
}
