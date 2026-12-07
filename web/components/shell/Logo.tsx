export function LogoMark({ size = 22, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size * 1.4} height={size} viewBox="0 0 28 20" fill="none" aria-hidden="true" className={className}>
      <path d="M2 10H10.5" stroke="var(--ink)" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M10.5 10C16 10 16.5 3 25.5 3" stroke="var(--yes)" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M10.5 10C16 10 16.5 17 25.5 17" stroke="var(--no)" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="10.5" cy="10" r="2.2" fill="var(--ink)" />
    </svg>
  );
}

export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <LogoMark />
      <span className="display text-[17px] leading-none tracking-[-0.01em] whitespace-nowrap">If Only</span>
    </span>
  );
}
