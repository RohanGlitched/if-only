# If Only: inspiration and signature concepts

Builds on ART-DIRECTION-V2.md: Azure YES world on the left, Amber NO world on the right, and a seam at p.

## 1. Twelve techniques to transform

| # | Technique | What it is | Transform for two worlds and a seam | Cost / perf risk |
|---|---|---|---|---|
| 1 | [SDF smooth-min](https://iquilezles.org/articles/smin) | Blends two distance fields into one liquid surface. | The seam becomes a **meniscus** where two fluids of light meet. It bulges toward the world that is gaining, and k (softness) follows volatility. | S / low |
| 2 | [Radiance cascades, 2D GI](https://jason.today/rc) | Real-time, noiseless 2D global illumination in the browser. | Each world is a real light source and the seam an occluder. Open positions become tiny emitters, so the world with more open interest is literally brighter. | L / high (hero only, 1/4 res) |
| 3 | [Flowing WebGL gradient](https://alexharri.com/blog/webgl-gradients) | Layered noise waves with blur computed analytically in one pass. | Each world's ambient light drifts at a speed set by that world's realized volatility. A calm world is still; a nervous one shimmers. | S / low |
| 4 | [Bayer dithering](https://tympanus.net/codrops/2025/07/30/interactive-webgl-backgrounds-a-quick-guide-to-bayer-dithering/) ([Paper Shaders](https://shaders.paper.design/dithering)) | Ordered-threshold quantization of tone. | On resolution, the losing world **loses bit depth**: 256 tones, then 16, then 2, then dark. It is a new and exact way to show that a world stops existing. | S / low |
| 5 | [Composite rendering](https://tympanus.net/codrops/2026/02/23/composite-rendering-the-brilliance-behind-inspiring-webgl-transitions/) | Render to texture, then composite with masks. | Render YES and NO as two full-frame layers and composite them through the seam mask. This enables the lens (concept B) and the fold of the collapse. | M / medium |
| 6 | [WebGL fluid simulation](https://github.com/PavelDoGreat/WebGL-Fluid-Simulation) | GPU Navier-Stokes with dye splats. | A trade injects an impulse at the seam, sized by notional and pushing toward the side traded. Impact becomes visible. | M / high (run at 128² and only in the terminal) |
| 7 | [SVG displacement "liquid glass"](https://blog.logrocket.com/how-create-liquid-glass-effects-css-and-svg/) | feDisplacementMap refraction through backdrop-filter. | The seam refracts: numerals that slide across it bend, as if light passed between worlds. | M / medium (Chromium-only; fall back to a plain hairline) |
| 8 | [Linear's SDF specular](https://linear.app/now/linear-liquid-glass) | A shader specular rim masked to a shape's SDF. | The ticket's rim is lit from the selected world's edge. Switching worlds swings the highlight across in 300 ms. | S / low |
| 9 | [Mona Sans width axis](https://github.com/github/mona-sans) ([Exat microsite](https://tympanus.net/codrops/2026/04/10/the-exat-microsite-pushing-a-typography-showcase-to-new-creative-extremes/)) | wdth 75–125 on one variable family. | **Type width is probability.** The favoured world's name sets wide and the other narrow, so the headline breathes as odds move. | S / low (reserve the box to avoid reflow) |
| 10 | [Same-document View Transitions](https://developer.chrome.com/docs/web-platform/view-transitions/same-document) | Native shared-element morphs. | The hero world you tap morphs into the terminal: its price flies into the ticket, and the seam becomes the two-world strip. | S / low |
| 11 | [CSS scroll-driven animations](https://developer.chrome.com/docs/css-ui/scroll-driven-animations) | animation-timeline: view() runs off the main thread. | **Scroll is time.** Scrolling the event page advances to expiry and plays a recorded past resolution. | S / low |
| 12 | [Family's fluid interface](https://benji.org/family-values) | Every surface stays spatially continuous. | Nothing pops in. Positions flow out of their world and settle into Reality, so the user always knows where money went. | M / low |

Also worth borrowing: [liquidity-aware price history](https://humaninvariant.substack.com/p/novel-interface-designs-for-prediction). Let the seam's thickness at each moment of history show the depth available then.

## 2. Three "nobody has seen this" concepts

### A. The Meniscus (techniques 1, 3, 4, 9, 12)
Two fluids of light meet at a living liquid surface. The seam is not a line; it is an interface with tension.
- **0.0 s:** Night. One white hairline sits at 50%: Reality, the spot price.
- **0.4 s:** The hairline glides to p (say 49%) and swells into a meniscus that bulges toward the world gaining momentum.
- **0.8 s:** Azure light floods from the left edge and Amber from the right, each with a reach proportional to its probability.
- **1.2 s:** Prices count up from spot to their world values. "YES" widens toward wdth 125 if favoured.
- **2–3 s:** Idle. The surface breathes with funding and volatility, and the latest fill lands as a droplet on its side.
- **Interaction:** Hover pulls the meniscus toward you on a spring (to 62%). Dragging it previews the trade's hypothetical impact.
- **Data:** Seam x = p. Bulge = 1-hour drift of p. Ripple = trade size. Light reach = probability. Wave speed = each world's volatility. On resolution, the loser dithers to 1-bit and drains into the seam.

### B. The If-Only Lens (techniques 5, 7, 2)
Your cursor carries a small refractive lens that shows the *other* world at that exact spot. It fits the product's name.
- **0.0 s:** The terminal opens in the YES world, Azure-lit.
- **0.6 s:** A soft lens forms under the cursor on the chart.
- **1.2 s:** Inside the lens the chart re-renders in Amber: the NO branch, the NO price, and your P&L if NO happens.
- **2–3 s:** The lens edge refracts the gridlines. Holding Shift locks it into a split you can drag.
- **Interaction:** Hover to peek, click to swap worlds. On touch, long-press opens the lens and a release dismisses it.
- **Data:** The counterfactual price and P&L at the crosshair time. Lens size scales with the world's probability.

### C. Lightfall (techniques 2, 4, 11)
The interface is lit by the market itself. Every open position is a point of light in its world; type and hairlines catch that light and cast soft shadows across the seam.
- **0.0 s:** Black.
- **0.5 s:** Emitters ignite one by one: real positions, sized by notional.
- **1.0 s:** The worlds glow from within; the seam occluder throws shadow.
- **2–3 s:** New fills spark. Liquidations flicker out.
- **Interaction:** Scroll scrubs the event's timeline, so you watch open interest grow.
- **Data:** Brightness = open interest per world. On resolution, the loser's emitters go out largest-first, then the seam opens and the winner's light floods Reality.

## 3. Recommendation: build A, The Meniscus

It is the strongest because it is one cheap full-screen pass, it reads in under a second, and every pixel encodes data. Use B's lens later, inside the terminal.

**Canvas**
- One WebGL2 fragment shader on a full-bleed quad, at DPR capped at 1.5 on desktop and 1.0 on mobile.
- Real DOM numbers sit on top, server-rendered. The canvas is aria-hidden.

**Uniforms**
- `u_p`: spring-smoothed probability.
- `u_drift`: the 1-hour change in p, which drives the bulge.
- `u_volYes` and `u_volNo`: wave speed and smin k (k = 0.015 + 0.04 × vol).
- `u_lightYes` and `u_lightNo`: light reach = 0.25 + 0.75 × p (or 1 − p for NO).
- `u_hover` (−1 to 1).
- `u_impacts[8]`: a vec4 ring buffer of x, y, amplitude and t0, with each ripple decaying as exp(−3t).
- `u_collapse` (0 to 1) and `u_winner` (±1).
- `u_theme`.
- `u_levels`: dither levels = mix(256, 2, collapse).

**Seam shape**
- seamX(y) = p + bulge + Σ ripples.
- The two half-plane fields are blended with polynomial smin.
- The rim glow is exp(−|d| / 0.004).

**Variable width**
- In Mona Sans, set world labels to `font-stretch: calc(75% + 50% × p)`, with a CSS transition of 500 ms ease-out on a fixed-width box.
- Numerals stay in the tabular clean-zero font, at a stable width.

**Springs**
| Motion | Stiffness | Damping | Mass |
|---|---|---|---|
| Seam following p | 120 | 22 | 1 (no visible overshoot) |
| Hover widen | 260 | 26 | 1 |
| Ticket | 400 | 34 | 1 |

The collapse is a fixed 1.1 s sequence: dither down over 0.45 s, drain over 0.35 s, then flood over 0.3 s. During it, positions take a View Transition into Reality.

**Fallbacks**
- **No WebGL2, or under 50 fps for 2 s:** two CSS radial gradients plus a 2 px seam div, driven by the same springs.
- **Reduced motion:** no breathing or ripples, and a crossfade for the collapse.
- **Pausing:** IntersectionObserver and visibilitychange pause the canvas.
- **Light theme:** ink on daylight, with the world light drawn as fine Bayer dither rather than washes.

## 4. Avoid
1. Neon glow on black, purple-to-teal blob gradients and frosted glass cards: the default Solana landing page.
2. 3D coins, orbs or "network node" particle fields.
3. Token ticker marquees, giant count-up volume stats and logo walls, with red and green spread everywhere like a casino.
