"use client";

import { useSyncExternalStore } from "react";
import { SITE_URL } from "@/lib/site";

const noop = () => () => {};

/** The page's own origin for code samples, so copy-paste works on whichever host serves the site. */
export function useOrigin(): string {
  return useSyncExternalStore(noop, () => window.location.origin, () => SITE_URL);
}
