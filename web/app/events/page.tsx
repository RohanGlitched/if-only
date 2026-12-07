import type { Metadata } from "next";
import { EventsPage } from "@/components/pages/events/EventsPage";

export const metadata: Metadata = {
  title: "Events",
  description: "Every event splits a market into a YES world and a NO world. Browse open events, compare odds two ways, or list your own.",
};

export default function Page() {
  return <EventsPage />;
}
