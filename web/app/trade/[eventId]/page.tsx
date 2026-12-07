import type { Metadata } from "next";
import { Suspense } from "react";
import { Terminal } from "@/components/trade/Terminal";

export const metadata: Metadata = { title: "Terminal" };

export default async function Page({ params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params;
  const id = Number.parseInt(eventId, 10);
  return (
    <Suspense>
      <Terminal eventId={Number.isFinite(id) && id >= 0 ? id : -1} />
    </Suspense>
  );
}
