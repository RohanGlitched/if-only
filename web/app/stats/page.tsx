import type { Metadata } from "next";
import { StatsPage } from "@/components/pages/stats/StatsPage";

export const metadata: Metadata = {
  title: "Stats and revenue",
  description: "Volume, fees by world, expected revenue and creator earnings.",
};

export default function Page() {
  return <StatsPage />;
}
