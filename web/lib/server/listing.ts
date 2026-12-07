/**
 * Which events the site lists. The keeper writes `flagship` and `delisted` into deployments/devnet.json;
 * env overrides (IFONLY_FLAGSHIP="4,5", IFONLY_DELISTED="2,3") win. A bundled copy (lib/idl/devnet.json,
 * refreshed by scripts/sync-idl.mjs) keeps deploys of web/ alone working.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import bundled from "@/lib/idl/devnet.json";

export interface Listing {
  flagship: number[];
  delisted: number[];
}

let cache: { at: number; mtime: number; file: string; value: Listing } | null = null;

/** Where the current listing came from: a file path, "bundled" (the copy compiled into the build) or "env". */
export function listingSource(): string {
  listing();
  return cache?.file || "none";
}

/** Accepts [8, 9] or [{ id: 8, ... }, { id: 9, ... }]. */
const ids = (v: unknown): number[] =>
  Array.isArray(v)
    ? v
        .map((x) => Number(x && typeof x === "object" && "id" in x ? (x as { id: unknown }).id : x))
        .filter((x) => Number.isInteger(x) && x >= 0)
    : [];

const envIds = (v: string | undefined): number[] | null =>
  v === undefined || v.trim() === "" ? null : v.split(",").map((x) => Number(x.trim())).filter((x) => Number.isInteger(x) && x >= 0);

function candidates(): string[] {
  const cwd = process.cwd();
  return [
    process.env.IFONLY_DEPLOYMENT_PATH,
    path.join(cwd, "..", "deployments", "devnet.json"),
    path.join(cwd, "lib", "idl", "devnet.json"),
  ].filter((x): x is string => !!x);
}

export function listing(): Listing {
  const now = Date.now();
  if (cache && now - cache.at < 15_000) return cache.value;
  let value: Listing = { flagship: [], delisted: [] };
  let file = "";
  let mtime = 0;
  for (const f of candidates()) {
    try {
      if (!existsSync(f)) continue;
      mtime = statSync(f).mtimeMs;
      if (cache && cache.file === f && cache.mtime === mtime) {
        value = cache.value;
      } else {
        const j = JSON.parse(readFileSync(f, "utf8")) as { flagship?: unknown; delisted?: unknown };
        value = { flagship: ids(j.flagship), delisted: ids(j.delisted) };
      }
      file = f;
      break;
    } catch {
      // try the next location
    }
  }
  if (!file) {
    // The serverless bundle may not trace the JSON files above; the copy compiled into the build always exists.
    const j = bundled as { flagship?: unknown; delisted?: unknown };
    value = { flagship: ids(j.flagship), delisted: ids(j.delisted) };
    file = "bundled";
  }
  const ef = envIds(process.env.IFONLY_FLAGSHIP);
  const ed = envIds(process.env.IFONLY_DELISTED);
  if (ef) value = { ...value, flagship: ef };
  if (ed) value = { ...value, delisted: ed };
  cache = { at: now, mtime, file, value };
  return value;
}
