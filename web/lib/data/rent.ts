/**
 * Rent for a new world account. Program v1's open_account makes the owner pay it, so a wallet with no devnet SOL
 * cannot open its first account in an event. Once the IDL has open_account_v2 (the relayer pays), RELAYER_PAYS_RENT is true.
 */
import idl from "@/lib/idl/if_only.json";

type T = string | { array?: [T, number]; defined?: { name: string } | string; option?: T };
const IDL = idl as { instructions: { name: string }[]; types: { name: string; type: { kind: string; fields?: { type: T }[] } }[] };

/** True once the program has an open_account the relayer pays rent for. */
export const RELAYER_PAYS_RENT = IDL.instructions.some((i) => i.name === "open_account_v2");

function worldAccountSpace(): number {
  const types = new Map(IDL.types.map((t) => [t.name, t]));
  const prim: Record<string, number> = { u8: 1, i8: 1, bool: 1, u16: 2, i16: 2, u32: 4, i32: 4, u64: 8, i64: 8, f64: 8, u128: 16, i128: 16, pubkey: 32 };
  const size = (t: T): number => {
    if (typeof t === "string") return prim[t] ?? NaN;
    if (t.array) return size(t.array[0]) * t.array[1];
    const name = typeof t.defined === "string" ? t.defined : t.defined?.name;
    const d = name ? types.get(name) : undefined;
    return d?.type.kind === "struct" ? (d.type.fields ?? []).reduce((a, f) => a + size(f.type), 0) : NaN;
  };
  const n = 8 + size({ defined: { name: "WorldAccount" } });
  return Number.isFinite(n) ? n : 259;
}

/** Rent-exempt minimum for one world account, plus the signature fee in case the owner pays it. */
export const WORLD_ACCOUNT_RENT_LAMPORTS = (128 + worldAccountSpace()) * 6960 + 5000;
