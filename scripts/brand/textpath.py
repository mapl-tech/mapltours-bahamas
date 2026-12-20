"""Turns a line of capitals into one SVG path in Montserrat (upright, slanted by a skew), with the font's own kerning.

Usage: python3 textpath.py '<json>'  where json = {text, weight, cap, x, baseline, scaleX, skewDeg, tracking, align}
  cap: cap height in logo units; tracking: extra space between letters in logo units; align: left|right (x is that edge).
Prints JSON {d, width, left, right}.
"""
import json, math, sys
import os
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen

# Montserrat, the family's lettering (SIL Open Font License): the variable font, installed on this machine.
SRC = os.path.expanduser('~/Library/Fonts/Montserrat-VariableFont_wght.ttf')
_cache = {}


def font(weight):
    if weight not in _cache:
        _cache[weight] = instantiateVariableFont(TTFont(SRC), {'wght': weight})
    return _cache[weight]


def kerning(f):
    """Pair adjustments (x advance of the first glyph) from GPOS 'kern', formats 1 and 2."""
    pairs, classes = {}, []
    gpos = f['GPOS'].table
    idx = [fr.Feature.LookupListIndex for fr in gpos.FeatureList.FeatureRecord if fr.FeatureTag == 'kern']
    for li in sorted({i for l in idx for i in l}):
        lk = gpos.LookupList.Lookup[li]
        if lk.LookupType == 9:
            subs = [x.ExtSubTable for x in lk.SubTable if x.ExtensionLookupType == 2]
        elif lk.LookupType == 2:
            subs = lk.SubTable
        else:
            continue
        for st in subs:
            if st.Format == 1:
                for g1, ps in zip(st.Coverage.glyphs, st.PairSet):
                    for pv in ps.PairValueRecord:
                        v = getattr(pv.Value1, 'XAdvance', 0) if pv.Value1 else 0
                        pairs.setdefault((g1, pv.SecondGlyph), v)
            elif st.Format == 2:
                classes.append(st)
    return pairs, classes


def pair_value(pairs, classes, a, b):
    if (a, b) in pairs:
        return pairs[(a, b)]
    for st in classes:
        if a not in st.Coverage.glyphs:
            continue
        c1 = st.ClassDef1.classDefs.get(a, 0)
        c2 = st.ClassDef2.classDefs.get(b, 0)
        rec = st.Class1Record[c1].Class2Record[c2]
        v = getattr(rec.Value1, 'XAdvance', 0) if rec.Value1 else 0
        if v:
            return v
    return 0


def build(o):
    f = font(o.get('weight', 700))
    gs, cmap = f.getGlyphSet(), f.getBestCmap()
    capH = f['OS/2'].sCapHeight
    s = o['cap'] / capH
    sx = s * o.get('scaleX', 1.0)
    t = math.tan(math.radians(o.get('skewDeg', 0)))
    pairs, classes = kerning(f)
    names = [cmap[ord(c)] for c in o['text']]
    # x positions in font units (before scaling), with kerning
    pos, x = [], 0.0
    for i, g in enumerate(names):
        pos.append(x)
        x += f['hmtx'][g][0]
        if i + 1 < len(names):
            x += pair_value(pairs, classes, g, names[i + 1])
            x += o.get('tracking', 0) / sx
    # ink bounds of the slanted line
    pen = SVGPathPen(None)
    bounds = BoundsPen(gs)
    lefts, rights = [], []
    for g, px in zip(names, pos):
        if g == 'space':
            continue
        bp = BoundsPen(gs)
        tp = TransformPen(bp, (1, 0, t, 1, px, 0))
        gs[g].draw(tp)
        if bp.bounds:
            lefts.append(bp.bounds[0]); rights.append(bp.bounds[2])
    inkL, inkR = min(lefts), max(rights)
    width = (inkR - inkL) * sx
    if o.get('align', 'left') == 'right':
        ox = o['x'] - inkR * sx
    else:
        ox = o['x'] - inkL * sx
    by = o['baseline']
    out = []
    for g, px in zip(names, pos):
        if g == 'space':
            continue
        sp = SVGPathPen(gs, ntos=lambda v: ('%.2f' % v).rstrip('0').rstrip('.'))
        # font (y up) -> logo (y down): x' = ox + sx*(x + t*y), y' = by - s*y
        tp = TransformPen(sp, (sx, 0, sx * t, -s, ox + sx * px, by))
        gs[g].draw(tp)
        out.append(sp.getCommands())
    return {'d': ' '.join(out), 'width': width, 'left': ox + inkL * sx, 'right': ox + inkR * sx}


if __name__ == '__main__':
    o = json.loads(sys.argv[1])
    if isinstance(o, list):
        print(json.dumps([build(x) for x in o]))
    else:
        print(json.dumps(build(o)))
