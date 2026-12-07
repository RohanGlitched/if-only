import type { Metadata } from "next";
import { VaultPage } from "@/components/pages/vault/VaultPage";

export const metadata: Metadata = {
  title: "World Vault",
  description: "The World Vault takes the other side of every branch perp in both worlds and earns 70% of fees.",
};

export default function Page() {
  return <VaultPage />;
}
