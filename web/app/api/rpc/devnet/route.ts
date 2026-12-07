/**
 * The same JSON-RPC proxy under a path that names the cluster, so wallet adapters infer devnet from the endpoint
 * (Mobile Wallet Adapter and Solflare preview against devnet instead of mainnet). /api/rpc keeps working.
 */
export { GET, POST } from "../route";

export const dynamic = "force-dynamic";
