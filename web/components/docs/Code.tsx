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
  return (
    <div className={`group relative min-w-0 overflow-hidden rounded-[10px] border border-line bg-surface ${className}`}>
      <div className="flex h-10 items-center justify-between border-b border-line px-4">
        <span className="text-xs text-ink-2">{title ?? (lang === "ts" ? "TypeScript" : lang === "json" ? "JSON" : lang === "bash" ? "Shell" : "Text")}</span>
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            } catch {}
          }}
          className="rounded-[6px] px-2 py-1 text-xs text-ink-2 transition-colors hover:bg-raised hover:text-ink"
          aria-label={copied ? "Copied" : "Copy code"}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="code scroll-quiet overflow-x-auto px-4 py-3.5 text-ink">
        <code>{highlight(text, lang)}</code>
      </pre>
    </div>
  );
}

/** Inline code: mono, quiet chip. */
export function C({ children }: { children: ReactNode }) {
  return <code className="rounded-[5px] border border-line bg-raised px-1.5 py-[1px] font-mono text-[0.86em] text-ink">{children}</code>;
}
