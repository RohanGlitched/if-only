"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useData } from "@/components/data/DataProvider";

/** A link to the terminal on the current flagship event (falls back to the events list). */
export function TerminalLink({ children, className = "" }: { children: ReactNode; className?: string }) {
  const { snapshot } = useData();
  const href = snapshot?.flagship?.length ? `/trade/${snapshot.flagship[0]}` : "/events";
  return (
    <Link href={href} className={className}>
      {children}
    </Link>
  );
}
