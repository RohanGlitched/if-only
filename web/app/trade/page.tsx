import { redirect } from "next/navigation";
import { listing } from "@/lib/server/listing";

export const dynamic = "force-dynamic";

/** /trade opens the terminal on the flagship event (Reality when none is set). */
export default function Page() {
  redirect(`/trade/${listing().flagship[0] ?? 0}`);
}
