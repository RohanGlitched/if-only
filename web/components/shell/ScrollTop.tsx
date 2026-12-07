"use client";

import { useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { scrollToTarget, useScroll } from "./scrollState";

const R = 19;
const C = 2 * Math.PI * R;

/**
 * Back to the top. Appears after about one screen of scrolling; its ring fills as you read, azure into amber, the
 * same two worlds as everywhere else. Bottom right, above the phone trade bar on the terminal.
 */
export function ScrollTop() {
  const path = usePathname() ?? "/";
  const [shown, setShown] = useState(false);
  const ring = useRef<SVGCircleElement>(null);
  const shownRef = useRef(false);

  useScroll((y, max, vh) => {
    const on = y > vh * 0.9 && max > vh * 0.6;
    if (on !== shownRef.current) {
      shownRef.current = on;
      setShown(on);
    }
    if (ring.current) ring.current.style.strokeDashoffset = String(C * (1 - Math.min(1, y / max)));
  });

  const terminal = path.startsWith("/trade") || path.startsWith("/terminal");
  return (
    <button
      type="button"
      aria-label="Scroll to top"
      title="Back to top"
      tabIndex={shown ? 0 : -1}
      aria-hidden={!shown}
      onClick={() => {
        scrollToTarget(null);
        document.getElementById("main")?.focus({ preventScroll: true });
      }}
      className={`group fixed right-4 z-[65] flex h-11 w-11 cursor-pointer items-center justify-center rounded-full bg-[var(--glass)] shadow-[var(--popover-shadow)] backdrop-blur-xl transition-[opacity,transform] duration-200 ease-[var(--ease-out-quart)] hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--ink)] md:right-6 ${
        terminal ? "bottom-[calc(92px+env(safe-area-inset-bottom))] lg:bottom-14" : "bottom-[max(16px,env(safe-area-inset-bottom))] md:bottom-6"
      } ${shown ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-2 opacity-0"}`}
    >
      <svg viewBox="0 0 44 44" className="absolute inset-0 h-full w-full -rotate-90" aria-hidden="true">
        <defs>
          <linearGradient id="st-ring" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="var(--yes)" />
            <stop offset="100%" stopColor="var(--no)" />
          </linearGradient>
        </defs>
        <circle cx="22" cy="22" r={R} fill="none" stroke="var(--line-2)" strokeWidth="1.5" />
        <circle ref={ring} cx="22" cy="22" r={R} fill="none" stroke="url(#st-ring)" strokeWidth="1.75" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C} />
      </svg>
      {/* the fork mark, turned upward: the two worlds meet again at the top */}
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" className="relative transition-transform duration-200 ease-[var(--ease-out-quart)] group-hover:-translate-y-px">
        <path d="M8 14.5V7" stroke="var(--ink)" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M8 7C8 4.5 5.5 3.6 3 3.4" stroke="var(--yes)" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M8 7C8 4.5 10.5 3.6 13 3.4" stroke="var(--no)" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    </button>
  );
}
