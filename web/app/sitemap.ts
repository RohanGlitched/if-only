import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";
import { serverSnapshot } from "@/lib/server/data";

export const revalidate = 300;

/** Pages plus one terminal per listed event (delisted events are left out by serverSnapshot). */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const pages = ["", "/trade/0", "/events", "/portfolio", "/vault", "/stats", "/docs", "/android"].map((p) => ({
    url: `${SITE_URL}${p}`,
    changeFrequency: "daily" as const,
    priority: p === "" ? 1 : 0.7,
  }));
  let events: MetadataRoute.Sitemap = [];
  try {
    const snap = await serverSnapshot();
    events = snap.events
      .filter((e) => e.id !== 0)
      .map((e) => ({ url: `${SITE_URL}/trade/${e.id}`, changeFrequency: "hourly" as const, priority: e.status === "open" ? 0.8 : 0.4 }));
  } catch {
    // the page list alone is still a valid sitemap
  }
  return [...pages, ...events];
}
