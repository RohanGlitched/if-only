"use client";

import { useState, type ReactNode } from "react";

export type Lang = "ts" | "json" | "bash" | "text";

const TS_KEYWORDS = new Set([
  "import", "from", "export", "const", "let", "var", "await", "async", "new", "return", "function",
  "if", "else", "type", "interface", "true", "false", "null", "undefined", "for", "of", "in", "as",
]);

/** Small, dependency-free highlighter: comments, strings, numbers, keywords. */
function highlight(src: string, lang: Lang): ReactNode[] {
  if (lang === "text") return [src];
  const out: ReactNode[] = [];
  const re =
    lang === "bash"
      ? /(#[^\n]*)|("(?:[^"\\]|\\.)*"|'[^']*')|(\b-{1,2}[a-zA-Z-]+)|(\b\d[\d_.]*\b)/g
      : /(\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\b[A-Za-z_]\w*\b)|(\b\d[\d_.]*n?\b)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(src))) {
    if (m.index > last) out.push(src.slice(last, m.index));
    const [tok, com, str, word, num] = m;
    if (com) out.push(<span key={k++} className="tok-c">{tok}</span>);
    else if (str) {
      const isKey = lang === "json" && /^\s*:/.test(src.slice(m.index + tok.length));
      out.push(<span key={k++} className={isKey ? "text-ink" : "tok-s"}>{tok}</span>);
    } else if (word) {
      if (lang === "bash") out.push(<span key={k++} className="tok-k">{tok}</span>);
      else if (TS_KEYWORDS.has(tok)) out.push(<span key={k++} className="tok-k">{tok}</span>);
      else out.push(tok);
    } else if (num) out.push(<span key={k++} className="tok-n">{tok}</span>);
    else out.push(tok);
    last = m.index + tok.length;
  }
  if (last < src.length) out.push(src.slice(last));
  return out;
}

export function CodeBlock({ code, lang = "ts", title, className = "" }: { code: string; lang?: Lang; title?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const text = code.replace(/^\n+|\s+$/g, "");
  const lines = text.split("\n").length;
  const label = title ?? (lang === "ts" ? "TypeScript" : lang === "json" ? "JSON" : lang === "bash" ? "Shell" : "Text");
  return (
    <div
      className={`group relative my-5 min-w-0 overflow-hidden rounded-[12px] border border-line bg-[color:color-mix(in_srgb,var(--bg)_55%,var(--surface))] shadow-[inset_0_1px_0_color-mix(in_srgb,var(--ink)_5%,transparent)] ${className}`}
    >
      <div className="flex h-10 items-center justify-between gap-3 border-b border-line pr-2 pl-4">
        <span className="flex min-w-0 items-center gap-2.5 text-xs text-ink-2">
          <svg aria-hidden="true" viewBox="0 0 12 10" className="h-[10px] w-[12px] shrink-0" fill="none">
            <path d="M0.5 5H4" stroke="var(--ink-3)" strokeWidth="1.2" strokeLinecap="round" />
            <path d="M4 5C6.5 5 7 1.5 11.5 1.5" stroke="var(--yes)" strokeWidth="1.2" strokeLinecap="round" />
            <path d="M4 5C6.5 5 7 8.5 11.5 8.5" stroke="var(--no)" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
          <span className="truncate">{label}</span>
        </span>
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            } catch {}
          }}
          className="inline-flex h-7 items-center rounded-[8px] px-2.5 text-xs text-ink-2 transition-colors hover:bg-raised hover:text-ink"
          aria-label={copied ? "Copied" : "Copy code"}
        >
          <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <div className="scroll-quiet flex overflow-x-auto">
        {lines > 3 && (
          <div aria-hidden="true" className="code sticky left-0 shrink-0 bg-[color:color-mix(in_srgb,var(--bg)_55%,var(--surface))] py-3.5 pr-3 pl-4 text-right text-ink-3/60 select-none">
            {Array.from({ length: lines }, (_, i) => (
              <div key={i}>{i + 1}</div>
            ))}
          </div>
        )}
        <pre className={`code min-w-0 flex-1 py-3.5 pr-5 text-ink ${lines > 3 ? "pl-1" : "pl-4"}`}>
          <code>{highlight(text, lang)}</code>
        </pre>
      </div>
    </div>
  );
}

/** Inline code: mono, quiet chip. */
export function C({ children }: { children: ReactNode }) {
  return <code className="rounded-[6px] border border-line bg-[color:color-mix(in_srgb,var(--raised)_70%,transparent)] px-1.5 py-[1px] font-mono text-[0.84em] text-ink">{children}</code>;
}
