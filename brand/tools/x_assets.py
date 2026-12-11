"""X (Twitter) assets for @pquantumxyz: avatar, header, post templates, previews."""
from lib import *

def T(x, y, s, size, fill=PAPER, weight=400, anchor='start', ls=0, id=None, extra=''):
    return '<text %sx="%s" y="%s" font-size="%s" font-weight="%d" fill="%s"%s%s%s>%s</text>' % (
        'id="%s" ' % id if id else '', x, y, size, weight, fill,
        ' text-anchor="%s"' % anchor if anchor != 'start' else '',
        ' letter-spacing="%s"' % ls if ls else '', ' ' + extra if extra else '', s)

def ruler(x, y, w, level=None, major=28, minor=14, label_size=20, tick=2, marker_label=True, unit=True):
    """Lock-size scale, 40..256 bits, one tick per bit. level = bits to mark (None = no marker)."""
    out = ['<g id="ruler">']
    step = w / 216.0
    for b in range(40, 257):
        tx = x + (b - 40) * step
        big = b % 8 == 0
        hh = major if big else minor
        if level is not None and b <= level: col, op = PAPER, 1
        else: col, op = (ASH, 0.9) if big else (ASH, 0.42)
        out.append('<rect x="%.2f" y="%.2f" width="%s" height="%s" fill="%s" opacity="%s"/>' % (tx - tick / 2, y - hh, tick, hh, col, op))
    for b in (40, 64, 128, 192, 256):
        tx = x + (b - 40) * step
        anchor = 'start' if b == 40 else ('end' if b == 256 else 'middle')
        out.append(T('%.1f' % (tx + (-1 if b == 40 else 1 if b == 256 else 0)), y + label_size * 1.5, str(b) + (' bits' if (b == 256 and unit) else ''), label_size, ASH, 400, anchor))
    if level is not None:
        tx = x + (level - 40) * step; c = major * 0.5
        out.append('<rect id="level-marker" x="%.2f" y="%.2f" width="%.2f" height="%.2f" fill="%s"/>' % (tx - c / 2, y - major - c * 1.7, c, c, LOCK))
        if marker_label:
            out.append(T('%.1f' % (tx + c), y - major - c * 0.8, '%d bits' % level, label_size, LOCK, 500, id='level-marker-label'))
    out.append('</g>')
    return '\n  '.join(out)

HEAD = '''<!--
    PQuantum / %s / %d x %d
    HOW TO EDIT: change the text inside the <text id="..."> elements listed below. Nothing else needs to move.
    Font: IBM Plex Mono (SIL OFL 1.1), loaded from ../fonts/. Every character is 0.6 em wide,
    so a line of N characters at font-size S is N * S * 0.6 px wide. Keep lines inside the margins:
%s
    Export: brand/tools/render.sh <file.svg> <width> <height>
  -->'''

def post(kind, w, h, body, notes, m=96):
    """Common frame of every post template: top bar (mark + name + kind), bottom bar (site + handle)."""
    top = m + 6
    out = [HEAD % (kind, w, h, '\n'.join('      ' + n for n in notes))]
    out.append('<g id="frame">')
    out.append(mark(m, top - 34, 42, PAPER, LOCK))
    out.append(T(m + 56, top - 4, 'PQUANTUM', 24, PAPER, 600, ls='0.12em'))
    out.append(T(w - m, top - 4, kind.upper(), 22, ASH, 400, 'end', ls='0.12em', id='kind'))
    out.append('<rect x="%d" y="%d" width="%d" height="2" fill="%s"/>' % (m, top + 30, w - 2 * m, RULE))
    out.append('<rect x="%d" y="%d" width="%d" height="2" fill="%s"/>' % (m, h - m - 42, w - 2 * m, RULE))
    out.append(T(m, h - m + 2, 'pquantum.xyz', 24, PAPER, 500))
    out.append(T(w - m, h - m + 2, '@pquantumxyz', 24, ASH, 400, 'end'))
    out.append('</g>')
    out.append(body)
    return svg(w, h, '\n  '.join(out), '../fonts/', INK)

def emit(name, w, h, text):
    write('x/%s.svg' % name, text); render('x/%s.svg' % name, 'x/%s.png' % name, w, h)

# ---------------------------------------------------------------- avatar ----
u = 38
av = ('<!-- PQuantum / X profile picture / 400 x 400. The mark sits inside the central circle X crops to. -->\n  '
      + mark((400 - 6 * u) / 2, (400 - 7 * u) / 2, 7 * u, PAPER, LOCK))
emit('avatar-400', 400, 400, svg(400, 400, av, None, INK))

# circle-crop preview
pv = ['<defs><clipPath id="c" clipPathUnits="objectBoundingBox"><circle cx="0.5" cy="0.5" r="0.5"/></clipPath></defs>']
pv.append('<rect width="800" height="620" fill="#000000"/><rect x="800" width="800" height="620" fill="#FFFFFF"/>')
for i, (ox, fg, ring) in enumerate(((0, '#E7E9EA', '#2F3336'), (800, '#0F1419', '#CFD9DE'))):
    pv.append(T(ox + 60, 70, 'X %s theme' % ('dark' if i == 0 else 'light'), 22, fg, 500))
    pv.append('<rect x="%d" y="110" width="400" height="400" fill="none" stroke="%s" stroke-dasharray="6 6"/>' % (ox + 60, ring))
    pv.append('<image href="avatar-400.png" x="%d" y="110" width="400" height="400" clip-path="url(#c)"/>' % (ox + 60))
    pv.append('<circle cx="%d" cy="310" r="200" fill="none" stroke="%s" stroke-width="1.5"/>' % (ox + 260, ring))
    pv.append(T(ox + 60, 548, '400 px, circle crop (dashed: uploaded square)', 18, fg))
    for sz, yy in ((134, 110), (96, 270), (48, 392), (32, 466)):
        pv.append('<image href="avatar-400.png" x="%d" y="%d" width="%d" height="%d" clip-path="url(#c)"/>' % (ox + 540, yy, sz, sz))
        pv.append('<circle cx="%s" cy="%s" r="%s" fill="none" stroke="%s" stroke-width="1"/>' % (ox + 540 + sz / 2, yy + sz / 2, sz / 2, ring))
        pv.append(T(ox + 540 + sz + 16, yy + sz / 2 + 6, '%d px' % sz, 18, fg))
emit('avatar-circle-preview', 1600, 620, svg(1600, 620, '\n  '.join(pv), '../fonts/'))

# ---------------------------------------------------------------- header ----
hd = ['''<!--
    PQuantum / X header / 1500 x 500
    Everything that must be read sits right of x = 500 and between y = 70 and y = 430:
    the profile picture covers the bottom-left corner and phones trim or cover the top and bottom edges.
    Editable text: #tagline, #subline. The scale is the range of lock sizes the contract accepts, 40 to 256 bits.
  -->''']
# quiet field of idle cells over the whole ground (may be covered or cropped anywhere)
cell = 50; dots = []
for gx in range(0, 30):
    for gy in range(0, 10):
        dots.append('<rect x="%d" y="%d" width="6" height="6" fill="%s"/>' % (gx * cell + 22, gy * cell + 22, RULE))
hd.append('<g id="idle-field" opacity="0.75">%s</g>' % ''.join(dots))
hd.append('<rect x="490" y="60" width="960" height="380" fill="%s"/>' % INK)
lk, lw = lockup(520, 96, 84, PAPER, LOCK)
hd.append('<g id="lockup">%s</g>' % lk)
hd.append(T(520, 262, 'Proof of work that breaks elliptic-curve locks.', 32, PAPER, 500, id='tagline'))
hd.append(T(520, 306, 'Mined in the browser. Each broken lock mints an NFT.', 24, ASH, 400, id='subline'))
hd.append(ruler(520, 386, 880, None, major=24, minor=12, label_size=18))
emit('header-1500x500', 1500, 500, svg(1500, 500, '\n  '.join(hd), '../fonts/', INK))

# safe-area overlay preview
z = 'fill="#FF4F2B" fill-opacity="0.28" stroke="#FF4F2B" stroke-width="2"'
so = ['<image href="header-1500x500.png" x="50" y="90" width="1500" height="500"/>',
      '<g transform="translate(50,90)">',
      '<defs><clipPath id="hc"><rect width="1500" height="500"/></clipPath><clipPath id="ac"><circle cx="207" cy="500" r="167"/></clipPath></defs>',
      '<rect x="0" y="0" width="1500" height="60" %s/>' % z, '<rect x="0" y="440" width="1500" height="60" %s/>' % z,
      '<rect x="0" y="60" width="60" height="380" %s/>' % z, '<rect x="1440" y="60" width="60" height="380" %s/>' % z,
      '<rect x="60" y="270" width="420" height="170" %s/>' % z,
      '<circle cx="110" cy="110" r="52" %s/>' % z, '<circle cx="1390" cy="110" r="52" %s/>' % z, '<circle cx="1260" cy="110" r="52" %s/>' % z,
      '<circle cx="207" cy="500" r="177" fill="#000"/>',
      '<image href="avatar-400.png" x="40" y="333" width="334" height="334" clip-path="url(#ac)"/>',
      '<rect x="500" y="70" width="930" height="360" fill="none" stroke="%s" stroke-width="2" stroke-dasharray="10 8"/>' % PAPER,
      T(1424, 92, 'SAFE: x 500–1430, y 70–430', 16, PAPER, 500, 'end'),
      '</g>',
      T(50, 56, 'X header 1500 × 500, safe-area overlay', 24, PAPER, 600),
      T(1550, 56, 'red = may be covered or trimmed', 20, LOCK, 400, 'end'),
      T(50, 800, 'Top and bottom 60 px: trimmed on some screens.   Bottom-left: profile picture (desktop size shown; it hangs half below the header).', 18, ASH),
      T(50, 832, 'Circles at the top: back, search and menu buttons on phones.   Dashed box: everything that must be read stays inside it.', 18, ASH)]
emit('header-safe-area-preview', 1600, 870, svg(1600, 870, '\n  '.join(so), '../fonts/', '#000000'))

# ---------------------------------------------------- post: announcement ----
TIGHT = 'letter-spacing="-0.01em" word-spacing="-0.18em"'
def announcement(w, h, name):
    m = 96; sq = (w == h)
    hs = 112 if not sq else 88
    y0 = 372 if not sq else 420
    lines = ['The contracts have', 'no owner.'] if not sq else ['The contracts', 'have no owner.']
    b = [T(m, y0 - hs * 1.32, '2026-12-11', 28, LOCK, 500, ls='0.08em', id='dateline')]
    for i, l in enumerate(lines):
        b.append(T(m, y0 + i * hs * 1.16, l, hs, PAPER, 600, id='headline-%d' % (i + 1), extra=TIGHT))
    bs = 36
    by = y0 + (len(lines) - 1) * hs * 1.16 + (118 if not sq else 150)
    body = (['No admin keys, no upgrade path, no parameter setter.', 'Every address and number is fixed at deployment.'] if not sq else
            ['No admin keys, no upgrade path,', 'no parameter setter. Every address', 'and number is fixed at deployment.'])
    for i, l in enumerate(body):
        b.append(T(m, by + i * bs * 1.5, l, bs, ASH, 400, id='body-%d' % (i + 1)))
    cap = (w - 2 * m)
    notes = ['#dateline              date or short label, accent colour',
             '#headline-1, -2        %d px SemiBold, max %d characters per line (line pitch %d)' % (hs, int(cap / (hs * 0.6 * 0.96)), int(hs * 1.16)),
             '#body-1, -2 (-3)       %d px Regular, max %d characters per line (line pitch %d)' % (bs, int(cap / (bs * 0.6)), int(bs * 1.5))]
    emit(name, w, h, post('Announcement', w, h, '\n  '.join(b), notes))
announcement(1600, 900, 'post-announcement-1600x900')
announcement(1080, 1080, 'post-announcement-1080x1080')

# ------------------------------------------------------------ post: stat ----
m = 96
b = [T(m, 236, 'CURRENT LEVEL', 26, ASH, 400, ls='0.12em', id='stat-label'),
     T(m - 14, 520, '68', 330, PAPER, 700, id='stat-value', extra='letter-spacing="-0.02em"'),
     T(m + 400, 520, 'bits', 72, ASH, 400, id='stat-unit')]
for i, (k, v, unit) in enumerate((('LOCKS BROKEN', '1,016', ''), ('EPOCH', '7', ''), ('EPOCH FLOOR', '68', ' bits'))):
    yy = 262 + i * 112
    b.append('<rect x="1010" y="%d" width="2" height="78" fill="%s"/>' % (yy - 26, RULE))
    b.append(T(1040, yy, k, 20, ASH, 400, ls='0.12em', id='metric-%d-label' % (i + 1)))
    b.append('<text id="metric-%d-value" x="1040" y="%d" font-size="52" font-weight="500" fill="%s">%s<tspan font-size="30" font-weight="400" fill="%s">%s</tspan></text>' % (i + 1, yy + 52, PAPER, v, ASH, unit))
b.append(ruler(m, 690, 1600 - 2 * m, 68, major=30, minor=15, label_size=20))
notes = ['#stat-label, #stat-value, #stat-unit   the headline number (330 px Bold; up to 3 digits fit before the unit, move #stat-unit x by 198 per digit)',
         '#metric-1..3-label / -value           three supporting numbers',
         '#ruler                                generated scale, 40 to 256 bits; to move the marker set level in tools/x_assets.py',
         '                                      or shift #level-marker and #level-marker-label by 6.519 px per bit',
         'THE NUMBERS IN THIS FILE ARE SAMPLE DATA (consistent with each other: token 1,017 is in epoch 7, floor 54 + 2*7 = 68 bits).',
         'Remove " / sample data" from #kind when real numbers are in.']
emit('post-stat-1600x900', 1600, 900, post('Stat / sample data', 1600, 900, '\n  '.join(b), notes))

# ------------------------------------------------------- post: explainer ----
b = [T(m, 250, 'How mining works', 68, PAPER, 600, id='title', extra=TIGHT)]
steps = [('01', 'DERIVE', ['A small elliptic curve and a lock', 'point are derived from your address.']),
         ('02', 'BREAK', ['Your browser searches for the number', 'k with k\u00b7G = P, on CPU and GPU.']),
         ('03', 'MINT', ['Send k with the mint price. The', 'contract checks it and mints an NFT.']),
         ('04', 'BURN', ['Burn an NFT and the token contract', 'mints PQ to you.'])]
cw = (1600 - 2 * m - 56) / 2.0
for i, (n, t, ls) in enumerate(steps):
    x = m + (i % 2) * (cw + 56); y = 312 + (i // 2) * 200
    b.append('<rect x="%.1f" y="%d" width="%.1f" height="2" fill="%s"/>' % (x, y, cw, RULE))
    b.append('<rect x="%.1f" y="%d" width="56" height="2" fill="%s"/>' % (x, y, LOCK if i == 3 else PAPER))
    b.append(T('%.1f' % x, y + 62, n, 40, LOCK if i == 3 else ASH, 400, id='step-%d-number' % (i + 1)))
    b.append(T('%.1f' % (x + 84), y + 62, t, 40, PAPER, 600, id='step-%d-title' % (i + 1), extra='letter-spacing="0.04em"'))
    for j, l in enumerate(ls):
        b.append(T('%.1f' % x, y + 112 + j * 42, l, 30, ASH, 400, id='step-%d-line-%d' % (i + 1, j + 1)))
b.append(T(m, 730, 'Lock size is counted in bits. Two more bits is twice the work.', 28, PAPER, 400, id='footnote'))
notes = ['#title                 68 px SemiBold, max 34 characters',
         '#step-N-number/-title  heads of the four cells (40 px)',
         '#step-N-line-1, -2     30 px Regular, max 37 characters per line, two lines per cell',
         '#footnote              28 px, max 83 characters']
emit('post-explainer-1600x900', 1600, 900, post('Explainer', 1600, 900, '\n  '.join(b), notes))

# ----------------------------------------------------------- post: quote ----
ql = ['A quantum computer would break', 'the curve mathematics that guards', 'wallet keys. We scaled that problem', 'down until a browser can solve it,', 'and made it proof of work.']
b = ['<rect id="quote-mark" x="%d" y="226" width="30" height="30" fill="%s"/>' % (m, LOCK)]
for i, l in enumerate(ql):
    b.append(T(m, 356 + i * 84, l, 62, PAPER, 500, id='quote-%d' % (i + 1), extra='letter-spacing="-0.01em" word-spacing="-0.12em"'))
b.append(T(1600 - m, 252, '1/6', 30, ASH, 400, 'end', id='thread-counter'))
notes = ['#quote-1..5        62 px Medium, max 38 characters per line, up to 5 lines (line pitch 84)',
         '#thread-counter    "1/6" for a thread opener; delete for a stand-alone quote']
emit('post-quote-1600x900', 1600, 900, post('Thread', 1600, 900, '\n  '.join(b), notes))
print('x assets done')
