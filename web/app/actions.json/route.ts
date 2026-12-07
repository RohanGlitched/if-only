/**
 * Solana Actions rules: tells Blink clients (dial.to, wallets, X unfurlers) which site URLs map to which
 * Action API. https://solana.com/docs/advanced/actions#actionsjson
 */
import { ACTIONS_HEADERS } from "@/lib/server/blink";

export const dynamic = "force-static";

export function GET() {
  const body = {
    rules: [
      { pathPattern: "/trade/*", apiPath: "/api/actions/trade?event=*" },
      { pathPattern: "/api/actions/**", apiPath: "/api/actions/**" },
    ],
  };
  return new Response(JSON.stringify(body), { headers: ACTIONS_HEADERS });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: ACTIONS_HEADERS });
}
