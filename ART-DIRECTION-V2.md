# If Only UI v2: art direction

The owner's verdict on v1: "too simple, not mind-blowing, doesn't look like a real product. Rewrite from scratch if needed." v1 is a light, flat SaaS layout of white cards, a thin chart and a form. It could belong to any app. v2 must make the product's one idea visible in the first second: **the market splits into two worlds, and you trade inside the one you believe in.**

## The concept: the screen itself is split
Every important surface is literally two worlds, separated by a living **seam**.
- **The seam's position is the probability:** at 49% it sits at 49% of the width, and it glides when odds move.
- **The left world is YES (Azure); the right world is NO (Amber).** Each world has its own ambient light, a soft directional glow from its own side. That light encodes the data: brightness and size follow the probability.
- **Reality (the neutral world)** is the ink in the middle: the spot price and the history line.
- **When an event resolves,** the losing world collapses into the seam and goes dark, and the winning world expands to fill the screen. This is the product's signature transition: it shows "landing" in one gesture.

## Signature surfaces
1. **Split hero** (`/`, first viewport, full-bleed, no card).
   - Two worlds side by side across the whole viewport, split by the luminous seam.
   - Each world shows, in very large tabular numerals (80–120px desktop), the branch asset's price in that world: "SOL $70.29" on the YES side, "$55.81" on the NO side. Under each sits a plain condition line: "if ETH ends at or above $1,496 on Dec 14" / "if it doesn't". Each also shows what that world implies for the condition asset (e.g. "ETH averages $1,690 in this world").
   - The live fork chart runs along the bottom third: history from the left, splitting at "now" into two glowing branches that run into their worlds.
   - **Hover or tap a world:** it widens on a spring (to about 62%), its light brightens, the other dims, and a single CTA appears: "Trade the YES world" / "Trade the NO world". It deep-links to the terminal with that world selected.
   - **Headline:** one quiet line above, e.g. "Trade the world you believe in." Sub-line: "Perps that only exist if it happens."
   - **Mobile:** the worlds stack, YES on top and NO below, with a horizontal seam at p. Tapping a world expands it.
   - **First paint is server-rendered** with real numbers; never a skeleton. One orchestrated entrance of about 1.2 s:
     - the seam draws down;
     - the worlds fill with light;
     - the numbers count up from spot to their world values.
2. **Terminal** (`/trade/[id]`) is a pro trading instrument (Hyperliquid/Linear calibre), dark-first.
   - The whole terminal takes on the ambient light of the selected world. Switching worlds re-tints the screen in about 300 ms, so you always know which world you are in.
   - **Layout:**
     - top: the event bar;
     - centre: the fork chart, large and luminous with a crosshair;
     - below it: the two-world strip, split at the seam;
     - right: the ticket;
     - bottom: positions per world.
   - Dense but calm: a precise 4px grid, hairlines instead of boxes, and numbers that tick.
3. **Resolution moment.** Event pages, and a live "just resolved" ribbon on the landing (flash events resolve every ~20 min), play the collapse: the losing world folds into the seam, and positions visibly drop into Reality.
4. **Event list** (`/events`): each event is a thin horizontal split bar (its seam at p), with each side showing that world's price. Scanning the list reads like a field of forks.

## Visual system (start here; refine with taste)
- **Colour.** Dark-first, with light as a true second theme ("daylight").
  - Night base #0A0F22 (deep blue night, not neutral black), raised #10172E, hairline #1E2747.
  - Ink #EAF0FF, secondary #8E9AC2.
  - Azure world #6E8BFF, with glow rgba(110,139,255,.18); Amber world #F5B544, with glow rgba(245,181,68,.16).
  - Up #3DDC97 / down #FF5C6C for P&L only.
  - Light theme: base #F5F7FC, ink #0D1430, azure #2F55E4, amber #B07A00.
- **Light, not decoration.** The only gradients allowed are each world's ambient light (radial, from its own edge, sized by p) and the seam's glow. No other gradient washes, glass blobs or generic SaaS card grids.
- **Type.** Mona Sans as one family with real width use:
  - Display: Mona Sans Expanded, 600–700, tight tracking, for headlines and world prices.
  - UI: normal width, 400–500.
  - All numbers in tabular figures, using the custom clean-zero font already in `web/app/fonts`.
  - Mono (JetBrains Mono) only for addresses and code.
  - Scale: 12/14/16/20/25/31/39/49/64/80/104.
- **Shape.** Hairlines and space create structure, not boxes. Radii 12 (panels), 8 (inputs), 999 (chips).
- **Motion:**
  - one orchestrated hero entrance;
  - spring physics on world expansion and the ticket;
  - number tickers;
  - the resolution collapse;
  - everything respects reduced motion (crossfade only);
  - 60 fps; canvas drawing pauses off-screen.
- **Banned:**
  - ALL-CAPS eyebrows, middle-dot meta strings, "→" glued to buttons;
  - identical card grids, 3D scenes, anything slow;
  - mock numbers: every figure is live or labelled as an example.

## What carries over unchanged
- `web/lib/**`: data, maths, tx builders, server helpers and rules or copy.
- `web/app/api/**`, `web/scripts/**` and the SDK.
- All copy facts and disclosures: house market makers, devnet, the resolution rules, risks and keys. Port the exact current wording from v1 components, plus any fixes other agents land on main.
