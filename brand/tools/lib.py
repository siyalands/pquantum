"""Shared helpers for the PQuantum brand build. Needs: fonttools (outlines only), Google Chrome (PNG export)."""
import os, subprocess, math
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

# ---- palette -------------------------------------------------------------
INK = '#0C0D0F'      # ground, dark
CARBON = '#16181B'   # panels on ink
RULE = '#2C2F34'     # hairlines, idle grid cells on dark
ASH = '#8D9196'      # secondary text on dark
PAPER = '#EDE9DF'    # ground, light / primary text on dark
MIST = '#D5D0C3'     # hairlines, idle grid cells on light
SLATE = '#5B5E63'    # secondary text on light
LOCK = '#FF4F2B'     # accent: the lock point (on dark)
LOCK_DEEP = '#C2330F'  # accent for text on light

FONT = "'IBM Plex Mono', ui-monospace, 'SF Mono', Menlo, Consolas, monospace"

def fontface(prefix):
    """@font-face block; prefix = relative path from the SVG to brand/fonts/."""
    out = []
    for w, n in ((300, 'Light'), (400, 'Regular'), (500, 'Medium'), (600, 'SemiBold'), (700, 'Bold')):
        out.append("@font-face{font-family:'IBM Plex Mono';font-weight:%d;src:url('%sIBMPlexMono-%s.ttf') format('truetype');}" % (w, prefix, n))
    return '\n    '.join(out)

_fonts = {}
def _font(weight):
    if weight not in _fonts:
        _fonts[weight] = TTFont(os.path.join(ROOT, 'fonts', 'IBMPlexMono-%s.ttf' % weight))
    return _fonts[weight]

def outline(text, weight, size, x, y, tracking=0):
    """Text as an SVG path 'd' (baseline at y, left edge at x). tracking in 1/1000 em. Returns (d, width)."""
    f = _font(weight); gs = f.getGlyphSet(); cmap = f.getBestCmap()
    upm = f['head'].unitsPerEm; s = size / upm
    pen = SVGPathPen(gs, ntos=lambda v: ('%.2f' % v).rstrip('0').rstrip('.'))
    cx = x
    for ch in text:
        g = gs[cmap[ord(ch)]]
        g.draw(TransformPen(pen, (s, 0, 0, -s, cx, y)))
        cx += (g.width + tracking) * s
    return pen.getCommands(), cx - x - tracking * s

# ---- the mark --------------------------------------------------------------
# All affine points of the curve y^2 = x^3 - 3x + 6 over F_7, y drawn as -3..3.
# The curve has 11 points with the point at infinity: a prime order, like every valid lock.
P_FIELD = 7
def curve_points(p=7, b=6):
    h = (p - 1) // 2
    pts = []
    for x in range(p):
        for y in range(-h, h + 1):
            if (y * y - (x ** 3 - 3 * x + b)) % p == 0:
                pts.append((x, y))
    return pts
MARK_PTS = curve_points()
LOCK_PT = (6, 1)   # the one cell drawn in the accent colour

def mark(x, y, h, fg, accent, idle=None, fill=1.0, field=False, idle_ratio=0.2):
    """The mark, h tall, top-left at (x, y).
    Default (compact): the ten points only, 6 cells wide x 7 tall, cells touching at the corners.
    field=True: the whole 7 x 7 field, empty cells drawn as small dots in the colour `idle`."""
    c = h / 7.0; s = c * fill; o = (c - s) / 2
    dx = 0 if field else -1
    out = []
    if field and idle:
        d = c * idle_ratio; od = (c - d) / 2
        for gx in range(7):
            for gy in range(-3, 4):
                if (gx, gy) not in MARK_PTS:
                    out.append('<rect x="%.3f" y="%.3f" width="%.3f" height="%.3f" fill="%s"/>' % (x + gx * c + od, y + (3 - gy) * c + od, d, d, idle))
    for (gx, gy) in MARK_PTS:
        col = accent if (gx, gy) == LOCK_PT else fg
        out.append('<rect x="%.3f" y="%.3f" width="%.3f" height="%.3f" fill="%s"/>' % (x + (gx + dx) * c + o, y + (3 - gy) * c + o, s, s, col))
    return '<g>' + ''.join(out) + '</g>'

CAP = 0.698  # cap height of IBM Plex Mono, in em

def wordmark(x, y, cap, fill):
    """'PQuantum' as outlines: PQ in Bold, uantum in Regular. Baseline y, cap height `cap`. Returns (svg, width)."""
    size = cap / CAP
    d1, w1 = outline('PQ', 'Bold', size, x - 0.076 * size, y)       # 0.076 em = left side bearing of the P
    d2, w2 = outline('uantum', 'Regular', size, x - 0.076 * size + w1, y)
    width = w1 + w2 - 0.076 * size - 0.054 * size                    # to the right edge of the m
    return '<path d="%s%s" fill="%s"/>' % (d1, d2, fill), width

def lockup(x, y, h, fg, accent):
    """Horizontal lockup. Mark h tall (7 cells) at (x, y); wordmark cap height 4 cells, centred; gap 2 cells. Returns (svg, width)."""
    u = h / 7.0
    wm, ww = wordmark(x + 8 * u, y + 5.5 * u, 4 * u, fg)
    return mark(x, y, h, fg, accent) + wm, 8 * u + ww

def token(x, y, s, bg, fg, accent):
    """The PQ token glyph in an s x s square: PQ in Bold with the lock point as a raised cell."""
    cap = s * 0.30; size = cap / CAP
    tw = 1.2 * size - (0.076 + 0.027) * size      # visible width of 'PQ'
    c = cap / 4.0                                  # one cell
    total = tw + 0.6 * c + c
    x0 = x + (s - total) / 2
    d, _ = outline('PQ', 'Bold', size, x0 - 0.076 * size, y + s / 2 + cap / 2)
    out = '<rect x="%.2f" y="%.2f" width="%.2f" height="%.2f" fill="%s"/>' % (x, y, s, s, bg) if bg else ''
    out += '<path d="%s" fill="%s"/>' % (d, fg)
    out += '<rect x="%.2f" y="%.2f" width="%.2f" height="%.2f" fill="%s"/>' % (x0 + tw + 0.6 * c, y + s / 2 - cap / 2, c, c, accent)
    return out

def svg(w, h, body, fontprefix=None, bg=None, extra_style=''):
    style = ''
    if fontprefix is not None or extra_style:
        style = '<style>\n    %s\n    text{font-family:%s;}\n    %s\n  </style>\n  ' % (fontface(fontprefix) if fontprefix is not None else '', FONT, extra_style)
    bgrect = '<rect width="%d" height="%d" fill="%s"/>\n  ' % (w, h, bg) if bg else ''
    return '<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 %d %d">\n  %s%s%s\n</svg>\n' % (w, h, w, h, style, bgrect, body)

def write(rel, text):
    path = os.path.join(ROOT, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w') as f: f.write(text)
    return path

def render(rel_svg, rel_png, w, h, scale=1):
    """SVG -> PNG with headless Chrome. The SVG is opened as the document itself, so its relative
    fonts and images load; a missing background stays transparent."""
    src = os.path.join(ROOT, rel_svg); dst = os.path.join(ROOT, rel_png)
    subprocess.run([CHROME, '--headless=new', '--disable-gpu', '--hide-scrollbars', '--default-background-color=00000000',
                    '--force-device-scale-factor=%s' % scale, '--window-size=%d,%d' % (w, h), '--virtual-time-budget=3000',
                    '--allow-file-access-from-files', '--screenshot=' + dst, 'file://' + src], check=True, capture_output=True, timeout=120)
    return dst

def lum(hexc):
    r, g, b = [int(hexc[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    f = lambda v: v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
def contrast(a, b):
    la, lb = sorted((lum(a), lum(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)
