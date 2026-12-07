import type { Metadata } from "next";
import { PortfolioPage } from "@/components/pages/portfolio/PortfolioPage";

export const metadata: Metadata = {
  title: "Portfolio",
  description: "Your dollars and positions in every world, and what has landed in Reality.",
};

export default function Page() {
  return <PortfolioPage />;
}
