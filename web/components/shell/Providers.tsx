"use client";

import { DataProvider } from "@/components/data/DataProvider";
import { WalletProviders } from "@/components/wallet/WalletProviders";
import { ToastProvider } from "@/components/ui/Toast";
import { CommandPalette } from "./CommandPalette";
import type { DataMode } from "@/lib/data/source";

export function Providers({ mode, children }: { mode: DataMode; children: React.ReactNode }) {
  return (
    <DataProvider mode={mode}>
      <WalletProviders>
        <ToastProvider>
          {children}
          <CommandPalette />
        </ToastProvider>
      </WalletProviders>
    </DataProvider>
  );
}
