import type { Metadata } from "next";
import { ForkLab } from "./ForkLab";

export const metadata: Metadata = { title: "Fork chart lab", robots: { index: false } };

export default function Page() {
  return <ForkLab />;
}
