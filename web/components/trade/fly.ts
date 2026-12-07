/**
 * The split moment: a dollar amount divides into an azure half and an amber half
 * that fly into each world's balance. Reduced motion: no flight, the balances just update.
 */
export function flySplit(from: HTMLElement | null, toYes: HTMLElement | null, toNo: HTMLElement | null, amount: string, merge = false) {
  if (!from || !toYes || !toNo) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const a = from.getBoundingClientRect();
  const targets: [HTMLElement, string, string][] = [
    [toYes, "var(--yes)", `${amount} YES$`],
    [toNo, "var(--no)", `${amount} NO$`],
  ];
  targets.forEach(([el, col, label], i) => {
    const b = el.getBoundingClientRect();
    const chip = document.createElement("div");
    chip.textContent = merge ? label.replace(/^/, "−") : `+${label}`;
    chip.setAttribute("aria-hidden", "true");
    Object.assign(chip.style, {
      position: "fixed",
      left: "0px",
      top: "0px",
      zIndex: "95",
      padding: "3px 9px",
      borderRadius: "999px",
      font: "600 12px var(--font-sans)",
      fontVariantNumeric: "tabular-nums",
      color: "var(--bg)",
      background: col,
      pointerEvents: "none",
      whiteSpace: "nowrap",
    } as CSSStyleDeclaration);
    document.body.appendChild(chip);
    const cw = chip.offsetWidth;
    const ch = chip.offsetHeight;
    const sx = a.left + a.width / 2 - cw / 2;
    const sy = a.top + a.height / 2 - ch / 2;
    const ex = b.left + b.width / 2 - cw / 2;
    const ey = b.top + b.height / 2 - ch / 2;
    const [x0, y0, x1, y1] = merge ? [ex, ey, sx, sy] : [sx, sy, ex, ey];
    const mx = (x0 + x1) / 2 + (i === 0 ? -24 : 24);
    const my = Math.min(y0, y1) - 36;
    const anim = chip.animate(
      [
        { transform: `translate(${x0}px, ${y0}px) scale(0.9)`, opacity: 0 },
        { transform: `translate(${x0 + (i === 0 ? -14 : 14)}px, ${y0 - 6}px) scale(1)`, opacity: 1, offset: 0.18 },
        { transform: `translate(${mx}px, ${my}px) scale(1)`, opacity: 1, offset: 0.55 },
        { transform: `translate(${x1}px, ${y1}px) scale(0.85)`, opacity: 0 },
      ],
      { duration: 720, easing: "cubic-bezier(0.3, 0.7, 0.2, 1)", delay: i * 40 },
    );
    anim.onfinish = () => {
      chip.remove();
      el.animate([{ backgroundColor: col.replace(")", "-tint-2)").replace("var(--yes-tint-2)", "var(--yes-tint-2)") }, { backgroundColor: "transparent" }], { duration: 600 });
    };
  });
}
