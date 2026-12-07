"use client";

import Link from "next/link";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

type Variant = "primary" | "secondary" | "ghost" | "yes" | "no" | "danger";
type Size = "sm" | "md" | "lg";

const variantCls: Record<Variant, string> = {
  primary: "bg-ink text-bg hover:bg-[color:color-mix(in_srgb,var(--ink)_88%,var(--bg))]",
  secondary: "bg-[color:color-mix(in_srgb,var(--raised)_80%,transparent)] text-ink shadow-[inset_0_0_0_1px_var(--line-2)] hover:shadow-[inset_0_0_0_1px_var(--ink-3)]",
  ghost: "text-ink-2 hover:text-ink hover:bg-raised",
  yes: "bg-yes text-[color:var(--on-yes)] hover:opacity-90",
  no: "bg-no text-[color:var(--on-no)] hover:opacity-90",
  danger: "bg-down text-white hover:opacity-90",
};
const sizeCls: Record<Size, string> = {
  sm: "h-8 px-3 text-[13px] rounded-[8px]",
  md: "h-10 px-4 text-sm rounded-[8px]",
  lg: "h-12 px-6 text-[15px] rounded-full",
};

export function buttonClass(variant: Variant = "primary", size: Size = "md", extra = "") {
  return `inline-flex items-center justify-center gap-2 font-semibold whitespace-nowrap transition-[opacity,background-color,box-shadow,color,transform] duration-150 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-45 ${variantCls[variant]} ${sizeCls[size]} ${extra}`;
}

export function Button({
  variant = "primary",
  size = "md",
  className = "",
  loading,
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; loading?: boolean }) {
  return (
    <button {...rest} disabled={rest.disabled || loading} className={buttonClass(variant, size, className)}>
      {loading && <Spinner />}
      {children}
    </button>
  );
}

export function ButtonLink({
  href,
  variant = "primary",
  size = "md",
  className = "",
  children,
  ...rest
}: { href: string; variant?: Variant; size?: Size; className?: string; children: ReactNode } & Omit<
  React.AnchorHTMLAttributes<HTMLAnchorElement>,
  "href"
>) {
  const external = href.startsWith("http");
  if (external)
    return (
      <a href={href} target="_blank" rel="noreferrer" className={buttonClass(variant, size, className)} {...rest}>
        {children}
      </a>
    );
  return (
    <Link href={href} className={buttonClass(variant, size, className)} {...rest}>
      {children}
    </Link>
  );
}

export function Spinner({ className = "" }: { className?: string }) {
  return (
    <svg className={`h-4 w-4 animate-spin ${className}`} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
      <path d="M14 8a6 6 0 0 0-6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/** A term with a plain-words explanation on hover and focus. */
export function Term({ children, tip, className = "" }: { children: ReactNode; tip: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const ref = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  const touch = useRef(false);
  const [below, setBelow] = useState(false);
  const [shift, setShift] = useState(0);
  const place = () => {
    const r = ref.current?.getBoundingClientRect();
    setBelow(!!r && r.top < 140);
    setShift(0);
  };
  // keep the tooltip inside the viewport (8 px margin)
  useLayoutEffect(() => {
    if (!open || !tipRef.current) return;
    const r = tipRef.current.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const dx = r.left < 8 ? 8 - r.left : r.right > vw - 8 ? vw - 8 - r.right : 0;
    if (Math.abs(dx) > 0.5) setShift((s) => s + dx);
  }, [open, below]);
  // a tap elsewhere closes a tooltip opened by touch
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", off);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", off);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <span
      ref={ref}
      className={`relative inline-flex ${className}`}
      onPointerEnter={(e) => {
        if (e.pointerType !== "mouse") return;
        place();
        setOpen(true);
      }}
      onPointerLeave={(e) => e.pointerType === "mouse" && setOpen(false)}
    >
      <button
        type="button"
        aria-describedby={open ? id : undefined}
        aria-expanded={open}
        onPointerDown={(e) => {
          touch.current = e.pointerType !== "mouse";
        }}
        onFocus={() => {
          if (touch.current) return;
          place();
          setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        onClick={() => {
          if (!touch.current) return;
          place();
          setOpen((o) => !o);
        }}
        className="cursor-help text-left underline decoration-dotted decoration-[color:var(--line-2)] underline-offset-[3px] hover:decoration-[color:var(--ink-3)]"
      >
        {children}
      </button>
      {open && (
        <span
          ref={tipRef}
          role="tooltip"
          id={id}
          style={{ transform: `translateX(calc(-50% + ${shift}px))` }}
          className={`pop-enter pointer-events-none absolute left-1/2 z-50 w-max max-w-[min(300px,calc(100vw-16px))] rounded-[8px] border border-line-2 bg-surface px-3 py-2 text-left text-xs font-normal leading-[18px] text-ink-2 shadow-[var(--popover-shadow)] ${below ? "top-full mt-2" : "bottom-full mb-2"}`}
        >
          {tip}
        </span>
      )}
    </span>
  );
}

/** A number that flashes up/down when it changes. Tabular digits. */
export function Num({
  value,
  format,
  className = "",
  flash = true,
}: {
  value: number | null | undefined;
  format: (v: number) => string;
  className?: string;
  flash?: boolean;
}) {
  const prev = useRef<number | null | undefined>(value);
  const [cls, setCls] = useState("");
  const [k, setK] = useState(0);
  useEffect(() => {
    if (!flash) return;
    const p = prev.current;
    prev.current = value;
    if (p == null || value == null || p === value) return;
    const a = format(p);
    const b = format(value);
    if (a === b) return;
    setCls(value > p ? "tick-up" : "tick-down");
    setK((x) => x + 1);
  }, [value, format, flash]);
  return (
    <span key={k} className={`num ${cls} ${className}`}>
      {value == null || !Number.isFinite(value) ? "—" : format(value)}
    </span>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <span aria-hidden="true" className={`skeleton block ${className}`} />;
}

export function Panel({ className = "", children, as = "div", ...rest }: { className?: string; children: ReactNode; as?: "div" | "section" | "aside" } & React.HTMLAttributes<HTMLElement>) {
  const C = as;
  return (
    <C {...rest} className={`rounded-[12px] border border-line bg-[color:color-mix(in_srgb,var(--surface)_72%,transparent)] ${className}`}>
      {children}
    </C>
  );
}

/** Odds bar: YES width = p. */
export function OddsBar({ p, className = "", thin }: { p: number | null; className?: string; thin?: boolean }) {
  const v = p == null ? 0.5 : Math.min(1, Math.max(0, p));
  return (
    <span className={`relative flex w-full items-center ${thin ? "h-1" : "h-1.5"} ${className}`} aria-hidden="true">
      <span className="h-full rounded-l-full bg-yes transition-[width] duration-700 ease-out" style={{ width: `${v * 100}%` }} />
      <span className="relative z-[1] h-[calc(100%+6px)] w-[2px] shrink-0 rounded-full bg-ink shadow-[0_0_6px_color-mix(in_srgb,var(--ink)_60%,transparent)]" />
      <span className="h-full flex-1 rounded-r-full bg-no" />
    </span>
  );
}

export function WorldDot({ world, className = "" }: { world: 0 | 1; className?: string }) {
  return <span aria-hidden="true" className={`inline-block h-2 w-2 shrink-0 rounded-full ${world === 0 ? "bg-yes" : "bg-no"} ${className}`} />;
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-[5px] border border-line bg-raised px-1 font-sans text-[11px] font-medium text-ink-2">
      {children}
    </kbd>
  );
}

export function Segmented<T extends string | number>({
  value,
  onChange,
  options,
  className = "",
  size = "md",
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode; tone?: "yes" | "no" | "up" | "down" }[];
  className?: string;
  size?: "sm" | "md";
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={`grid auto-cols-fr grid-flow-col gap-0.5 rounded-[10px] border border-line bg-[color:color-mix(in_srgb,var(--raised)_70%,transparent)] p-0.5 ${className}`}>
      {options.map((o) => {
        const on = o.value === value;
        const tone =
          o.tone === "yes"
            ? "bg-yes text-[color:var(--on-yes)]"
            : o.tone === "no"
              ? "bg-no text-[color:var(--on-no)]"
              : o.tone === "up"
                ? "bg-up text-[color:var(--on-yes)]" /* --on-yes is dark ink in dark mode and white in light, which passes on both greens */
                : o.tone === "down"
                  ? "bg-down text-[color:var(--on-yes)]"
                  : "bg-surface text-ink shadow-[0_0_0_1px_var(--line-2),0_1px_2px_rgb(0_0_0/0.2)]";
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={`${size === "sm" ? "h-7 text-xs" : "h-8 text-sm"} rounded-[8px] px-3 font-medium transition-colors ${on ? tone : "text-ink-2 hover:text-ink"}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function SectionHeading({ title, lede, className = "", id }: { title: ReactNode; lede?: ReactNode; className?: string; id?: string }) {
  return (
    <div className={`max-w-[680px] ${className}`}>
      <h2 id={id} className="display text-[25px] text-balance text-ink md:text-[39px]">
        {title}
      </h2>
      {lede && <p className="mt-3 text-base text-ink-2 md:text-lg md:leading-[30px]">{lede}</p>}
    </div>
  );
}

export function Stat({ label, value, sub, className = "" }: { label: ReactNode; value: ReactNode; sub?: ReactNode; className?: string }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <div className="text-xs text-ink-2">{label}</div>
      <div className="num mt-1 truncate text-lg font-semibold text-ink">{value}</div>
      {sub && <div className="num mt-0.5 text-xs text-ink-3">{sub}</div>}
    </div>
  );
}

export function EmptyState({ title, body, action }: { title: string; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      <svg width="40" height="28" viewBox="0 0 28 20" fill="none" aria-hidden="true" className="mb-1 opacity-60">
        <path d="M2 10H10.5" stroke="var(--ink-3)" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M10.5 10C16 10 16.5 3 25.5 3" stroke="var(--yes)" strokeWidth="1.6" strokeLinecap="round" strokeDasharray="2 3" />
        <path d="M10.5 10C16 10 16.5 17 25.5 17" stroke="var(--no)" strokeWidth="1.6" strokeLinecap="round" strokeDasharray="2 3" />
      </svg>
      <div className="text-sm font-medium text-ink">{title}</div>
      {body && <div className="max-w-[360px] text-sm text-ink-2">{body}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
