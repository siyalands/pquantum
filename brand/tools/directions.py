"""Three (plus one) logo directions as small sketches -> directions.svg / directions.png."""
from lib import *

W, H = 2400, 1500
PW = W // 4

def label(x, y, t, size=22, fill=ASH, weight=400, anchor='start'):
    return '<text x="%d" y="%d" font-size="%d" fill="%s" font-weight="%d" text-anchor="%s">%s</text>' % (x, y, size, fill, weight, anchor, t)

def wm(x, y, size, fill):
    d1, w1 = outline('PQ', 'Bold', size, x, y)
    d2, w2 = outline('uantum', 'Regular', size, x + w1, y)
    return '<path d="%s" fill="%s"/><path d="%s" fill="%s"/>' % (d1, fill, d2, fill), w1 + w2

# --- direction marks, each drawn in a box (x, y, s) -------------------------
def mark_a(x, y, s, fg, acc, idle):
    if idle: return mark(x, y, s, fg, acc, idle, fill=0.86, field=True)
    return mark(x + s / 14, y, s, fg, acc)

def mark_b(x, y, s, fg, acc, idle):
    # "P" + a block cursor with a tail: the cursor is the Q
    d, w = outline('P', 'Bold', s * 0.98, x - s * 0.03, y + s * 0.84)
    bx, by, bs = x + s * 0.56, y + s * 0.165, s * 0.44
    return ('<path d="%s" fill="%s"/>' % (d, fg) +
            '<rect x="%.1f" y="%.1f" width="%.1f" height="%.1f" fill="%s"/>' % (bx, by, bs, s * 0.675, acc) +
            '<rect x="%.1f" y="%.1f" width="%.1f" height="%.1f" fill="%s"/>' % (bx + bs * 0.55, y + s * 0.84, bs * 0.45, s * 0.12, acc))

def mark_c(x, y, s, fg, acc, idle):
    # bracketed gauge: each bar is twice the work of the one before (+2 bits)
    t = s * 0.085
    out = []
    for bx, sgn in ((x, 1), (x + s - t, -1)):
        out.append('<rect x="%.1f" y="%.1f" width="%.1f" height="%.1f" fill="%s"/>' % (bx, y, t, s, fg))
        for by in (y, y + s - t):
            out.append('<rect x="%.1f" y="%.1f" width="%.1f" height="%.1f" fill="%s"/>' % (bx if sgn == 1 else bx - t * 1.4, by, t * 2.4, t, fg))
    hs = (0.09, 0.18, 0.36, 0.72)
    bw = s * 0.115; gap = s * 0.06; x0 = x + (s - 4 * bw - 3 * gap) / 2
    for i, hh in enumerate(hs):
        out.append('<rect x="%.1f" y="%.1f" width="%.1f" height="%.1f" fill="%s"/>' % (x0 + i * (bw + gap), y + s * 0.86 - s * hh, bw, s * hh, acc if i == 3 else fg))
    return ''.join(out)

def mark_d(x, y, s, fg, acc, idle):
    # the real curve y^2 = x^3 - 3x + 1 as a monoline, with one point on it
    import math
    b = 1.0
    f = lambda t: t ** 3 - 3 * t + b
    # roots
    xs = [i / 2000.0 * 5 - 2.5 for i in range(2001)]
    segs = []; cur = []
    for t in xs:
        v = f(t)
        if v >= 0: cur.append((t, math.sqrt(v)))
        else:
            if cur: segs.append(cur); cur = []
    if cur: segs.append(cur)
    sc = s / 5.0; cx = x + s * 0.47; cy = y + s / 2
    def P(t, v): return '%.1f,%.1f' % (cx + t * sc, cy - v * sc)
    out = []
    for i, sg in enumerate(segs):
        up = [P(t, v) for t, v in sg]; dn = [P(t, -v) for t, v in reversed(sg)]
        if i == 0: pts = up + dn; out.append('<polygon points="%s" fill="none" stroke="%s" stroke-width="%.1f" stroke-linejoin="round"/>' % (' '.join(pts), fg, s * 0.07))
        else:
            sg2 = [q for q in sg if abs(q[1]) * sc < s * 0.5]
            pts = [P(t, -v) for t, v in reversed(sg2)] + [P(t, v) for t, v in sg2]
            out.append('<polyline points="%s" fill="none" stroke="%s" stroke-width="%.1f" stroke-linejoin="round" stroke-linecap="butt"/>' % (' '.join(pts), fg, s * 0.07))
    t0 = 2.0; v0 = math.sqrt(f(t0))
    out.append('<rect x="%.1f" y="%.1f" width="%.1f" height="%.1f" fill="%s"/>' % (cx + t0 * sc - s * 0.07, cy - v0 * sc - s * 0.07, s * 0.14, s * 0.14, acc))
    return ''.join(out)

DIRS = [
    ('A', 'FIELD', mark_a, ['Every point of a real curve,', 'y² = x³ − 3x + 6 over F₇.', 'It happens to read as a prompt.', 'One cell in red: the lock point.']),
    ('B', 'CURSOR', mark_b, ['Monogram: a P and a block', 'cursor with a tail, the Q.', 'Pure terminal. Says nothing', 'about curves or locks.']),
    ('C', 'GAUGE', mark_c, ['Bracketed level meter. Each', 'bar is double the last one:', '+2 bits doubles the work.', 'Reads as a generic chart.']),
    ('D', 'CURVE', mark_d, ['The textbook picture of', 'y² = x³ − 3x + b, monoline.', 'True, but every curve library', 'draws it. Weak at 48 px.']),
]

body = [label(80, 96, 'PQUANTUM / LOGO DIRECTIONS', 26, PAPER, 600), label(W - 80, 96, 'sketches, not final artwork', 22, ASH, 400, 'end')]
body.append('<rect x="80" y="124" width="%d" height="2" fill="%s"/>' % (W - 160, RULE))
for i, (k, name, fn, notes) in enumerate(DIRS):
    x = i * PW
    if i: body.append('<rect x="%d" y="170" width="2" height="%d" fill="%s"/>' % (x, H - 310, RULE))
    body.append(label(x + 80, 210, '%s  %s' % (k, name), 30, PAPER, 600))
    body.append(fn(x + 150, 270, 300, PAPER, LOCK, RULE))
    # 48 px test, on dark
    body.append(label(x + 80, 680, '48 px', 18))
    body.append(fn(x + 80, 700, 48, PAPER, LOCK, None))
    body.append(label(x + 170, 680, '24 px', 18))
    body.append(fn(x + 170, 712, 24, PAPER, LOCK, None))
    # lockup sketch dark
    body.append(fn(x + 80, 800, 72, PAPER, LOCK, None))
    p, w = wm(x + 80 + 72 + 28, 800 + 54, 52, PAPER); body.append(p)
    # lockup sketch light
    body.append('<rect x="%d" y="910" width="%d" height="200" fill="%s"/>' % (x + 60, PW - 120, PAPER))
    body.append(fn(x + 100, 974, 72, INK, LOCK_DEEP, None))
    p, w = wm(x + 100 + 72 + 28, 974 + 54, 52, INK); body.append(p)
    for j, n in enumerate(notes):
        body.append(label(x + 80, 1190 + j * 36, n, 22, ASH))
body.append('<rect x="80" y="%d" width="%d" height="2" fill="%s"/>' % (H - 110, W - 160, RULE))
body.append(label(80, H - 56, 'Chosen: A, FIELD. It is the only one that is the project itself: a real prime-order curve, drawn point by point, with the lock point marked.', 22, PAPER))
write('directions.svg', svg(W, H, '\n  '.join(body), 'fonts/', INK))
render('directions.svg', 'directions.png', W, H)
