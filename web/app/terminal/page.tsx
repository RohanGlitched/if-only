import { redirect } from "next/navigation";
import { listing } from "@/lib/server/listing";

export const dynamic = "force-dynamic";

/** /terminal is an alias of /trade: it opens the terminal on the flagship event. */
export default function Page() {
  redirect(`/trade/${listing().flagship[0] ?? 0}`);
}
