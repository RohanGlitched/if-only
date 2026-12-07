import type { Metadata } from "next";
import { CollapseLab } from "./CollapseLab";

export const metadata: Metadata = { title: "Collapse lab", robots: { index: false } };

export default function Page() {
  return <CollapseLab />;
}
