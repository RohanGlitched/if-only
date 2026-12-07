"""
Builds app/fonts/MonaSans-IfOnly.woff2 from the OFL Mona Sans variable font (wdth 75-125, wght 200-900).

Why: Mona Sans draws its tabular zero (zero.tf, used by `font-variant-numeric: tabular-nums`) with a slash,
which makes prices read like code. This copies the plain zero outline (and its variations) into the
tabular zero slot, centred in the tabular advance, so prices keep fixed-width digits with a clean zero.
Mona Sans has no Reserved Font Name, so the family name is kept; only the tabular zero changes.


usage: python scripts/build-font.py <path to MonaSans[wdth,wght].ttf>
"""
import copy
import sys
from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools import subset

src = Path(sys.argv[1])
out = Path(__file__).resolve().parent.parent / "app" / "fonts" / "MonaSans-IfOnly.woff2"
out.parent.mkdir(parents=True, exist_ok=True)

font = TTFont(src)
glyf = font["glyf"]
hmtx = font["hmtx"]
gvar = font["gvar"]

plain = glyf["zero"]
tab_adv = hmtx["zero.tf"][0]
plain_adv = hmtx["zero"][0]
dx = round((tab_adv - plain_adv) / 2)

new = copy.deepcopy(plain)
if new.isComposite():
    raise SystemExit("zero is composite; expected a simple glyph")
new.coordinates.translate((dx, 0))
new.recalcBounds(glyf)
glyf["zero.tf"] = new
hmtx["zero.tf"] = (tab_adv, new.xMin)
gvar.variations["zero.tf"] = copy.deepcopy(gvar.variations["zero"])

opts = subset.Options()
opts.flavor = "woff2"
opts.layout_features = ["*"]
opts.name_IDs = ["*"]
opts.name_languages = ["*"]
opts.notdef_outline = True
opts.glyph_names = False
opts.hinting = False
unicodes = list(range(0x20, 0x7F)) + list(range(0xA0, 0x100)) + [
    0x2010, 0x2011, 0x2012, 0x2013, 0x2014, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2026, 0x2032, 0x2033,
    0x2039, 0x203A, 0x20AC, 0x2122, 0x2190, 0x2191, 0x2192, 0x2193, 0x2212, 0x2215, 0x2248, 0x2260, 0x2264,
    0x2265, 0x221A, 0x2211, 0x03A6, 0x03C6, 0x03C0, 0x00D7, 0x00F7, 0x2318, 0x00B7,
]
sub = subset.Subsetter(opts)
sub.populate(unicodes=unicodes)
sub.subset(font)
font.flavor = "woff2"
font.save(out)
print("wrote", out, out.stat().st_size, "bytes; zero.tf shifted by", dx)
