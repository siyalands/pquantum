"""Palette sheet, typography sheet, logo rules sheet and the overview board (sheet.png)."""
from lib import *
from x_assets import T

COLOURS = [('Ink', INK, 'ground, dark'), ('Carbon', CARBON, 'panels on Ink'), ('Rule', RULE, 'hairlines, idle cells'),
           ('Ash', ASH, 'secondary text on dark'), ('Paper', PAPER, 'text on dark; ground, light'), ('Mist', MIST, 'hairlines on Paper'),
           ('Slate', SLATE, 'secondary text on light'), ('Lock', LOCK, 'accent on dark: the lock point'), ('Lock Deep', LOCK_DEEP, 'accent on light')]
PAIRS = [('Paper', 'Ink'), ('Ash', 'Ink'), ('Lock', 'Ink'), ('Paper', 'Carbon'), ('Ash', 'Carbon'), ('Lock', 'Carbon'),
         ('Ink', 'Paper'), ('Slate', 'Paper'), ('Lock Deep', 'Paper'), ('Ink', 'Lock'), ('Lock', 'Paper')]
HEX = {n: h for n, h, _ in COLOURS}
def grade(r): return 'AAA' if r >= 7 else 'AA' if r >= 4.5 else 'AA large only' if r >= 3 else 'fail: not for text'

def swatches(x, y, w, h, cols, label=True, size=18):
    out = []; gap = 16; sw = (w - (cols - 1) * gap) / cols
    for i, (n, hx, role) in enumerate(COLOURS):
        cx = x + (i % cols) * (sw + gap); cy = y + (i // cols) * (h + (86 if label else 0) + gap)
        out.append('<rect x="%.1f" y="%.1f" width="%.1f" height="%d" fill="%s" stroke="%s" stroke-width="1.5"/>' % (cx, cy, sw, h, hx, RULE))
        if label:
            out.append(T('%.1f' % cx, cy + h + 30, n, size + 2, PAPER, 600))
            out.append(T('%.1f' % cx, cy + h + 54, hx, size, PAPER, 400))
            out.append(T('%.1f' % cx, cy + h + 76, role, size - 4, ASH, 400))
    return ''.join(out)

def head(w, title, right=''):
    return (mark(80, 58, 42, PAPER, LOCK) + T(136, 90, 'PQUANTUM', 24, PAPER, 600, ls='0.12em') + T(w - 80, 90, title, 22, ASH, 400, 'end', ls='0.12em')
            + '<rect x="80" y="124" width="%d" height="2" fill="%s"/>' % (w - 160, RULE))

def build_palette():
    W, H = 1600, 1180
    b = [head(W, 'COLOUR'), swatches(80, 170, W - 160, 150, 5)]
    y = 720
    b.append(T(80, y, 'TEXT PAIRS, WCAG 2 CONTRAST', 20, ASH, 400, ls='0.12em'))
    for i, (fg, bg) in enumerate(PAIRS):
        r = contrast(HEX[fg], HEX[bg]); col = i % 2; row = i // 2
        x = 80 + col * 736; yy = y + 30 + row * 64
        b.append('<rect x="%d" y="%d" width="150" height="48" fill="%s" stroke="%s"/>' % (x, yy, HEX[bg], RULE))
        b.append(T(x + 75, yy + 32, 'k·G = P', 22, HEX[fg], 500, 'middle'))
        b.append(T(x + 172, yy + 31, '%s on %s' % (fg, bg), 20, PAPER, 400))
        b.append(T(x + 470, yy + 31, '%.2f : 1' % r, 20, PAPER, 600))
        b.append(T(x + 600, yy + 31, grade(r), 16, ASH if r >= 4.5 else LOCK, 400))
    write('palette/palette.svg', svg(W, H, '\n  '.join(b), '../fonts/', INK)); render('palette/palette.svg', 'palette/palette.png', W, H)

def build_type():
    W, H = 1600, 1180
    b = [head(W, 'TYPE')]
    b.append(T(80, 300, 'IBM Plex Mono', 132, PAPER, 600, extra='letter-spacing="-0.02em" word-spacing="-0.18em"'))
    b.append(T(80, 356, 'One family for everything. SIL Open Font License 1.1. Source: Google Fonts (github.com/google/fonts, ofl/ibmplexmono).', 20, ASH))
    rows = [('Bold 700', 700, 'figures, the PQ of the wordmark'), ('SemiBold 600', 600, 'headlines'), ('Medium 500', 500, 'quotes, emphasis, links'),
            ('Regular 400', 400, 'body, labels, the uantum of the wordmark'), ('Light 300', 300, 'reserve; large sizes only')]
    for i, (n, w, use) in enumerate(rows):
        y = 440 + i * 62
        b.append(T(80, y, 'k·G = P  0123456789  54 bits', 34, PAPER, w))
        b.append(T(760, y, n, 20, PAPER, 500)); b.append(T(960, y, use, 20, ASH))
    b.append('<rect x="80" y="730" width="%d" height="2" fill="%s"/>' % (W - 160, RULE))
    scale = [('HEADLINE', 88, 600, 'Break the lock.', 'SemiBold 88-112 / tracking -0.01em / word -0.18em'),
             ('QUOTE', 56, 500, 'Two more bits is twice the work.', 'Medium 56-62 / line 1.35'),
             ('BODY', 32, 400, 'Each broken lock mints an NFT.', 'Regular 30-36 / line 1.5 / Ash or Paper'),
             ('LABEL', 22, 400, 'CURRENT LEVEL', 'Regular 20-26 / capitals / tracking 0.12em / Ash')]
    y = 840
    for n, s, w, txt, spec in scale:
        b.append(T(80, y, n, 18, ASH, 400, ls='0.12em'))
        ex = 'letter-spacing="-0.01em" word-spacing="-0.18em"' if s >= 56 else ('letter-spacing="0.12em"' if n == 'LABEL' else '')
        b.append(T(250, y, txt, s, PAPER if n != 'LABEL' else ASH, w, extra=ex))
        b.append(T(W - 80, y, spec, 16, ASH, 400, 'end'))
        y += {88: 96, 56: 76, 32: 60, 22: 0}[s]
    b.append(T(80, H - 60, "Fallback stack: 'IBM Plex Mono', ui-monospace, 'SF Mono', Menlo, Consolas, monospace.   Every glyph is 0.6 em wide.", 18, ASH))
    write('typography/typography.svg', svg(W, H, '\n  '.join(b), '../fonts/', INK)); render('typography/typography.svg', 'typography/typography.png', W, H)

def build_rules():
    W, H = 2000, 1400
    b = [head(W, 'LOGO: CONSTRUCTION, CLEAR SPACE, MINIMUM SIZE')]
    # construction: mark on its grid
    u = 44; x0, y0 = 120, 230
    b.append(T(80, 190, '1  CONSTRUCTION', 20, ASH, 400, ls='0.12em'))
    for i in range(8):
        b.append('<rect x="%d" y="%d" width="1.5" height="%d" fill="%s"/>' % (x0 + i * u, y0, 7 * u, RULE))
        b.append('<rect x="%d" y="%d" width="%d" height="1.5" fill="%s"/>' % (x0, y0 + i * u, 7 * u, RULE))
    b.append(mark(x0, y0, 7 * u, PAPER, LOCK, None, fill=1.0, field=True))
    for i in range(7):
        b.append(T(x0 + i * u + u / 2, y0 + 7 * u + 28, str(i), 16, ASH, 400, 'middle'))
        b.append(T(x0 - 14, y0 + i * u + u / 2 + 6, ('%+d' % (3 - i)) if i != 3 else '0', 16, ASH, 400, 'end'))
    b.append(T(x0 + 7 * u + 22, y0 + 7 * u + 28, 'x', 16, ASH)); b.append(T(x0 - 14, y0 - 12, 'y', 16, ASH, 400, 'end'))
    notes = ['The ten cells are every point of the curve', 'y² = x³ − 3x + 6 over the field of 7 elements,', 'the same curve family the contract uses (a = −3).',
             'With the point at infinity the curve has 11', 'points: a prime order, like every valid lock.', 'Row 0 is empty for that reason.',
             'One cell is drawn in Lock red: the lock point.', 'Column 0 is empty; the mark is cropped to', 'columns 1–6. One cell = 1u.']
    for i, n in enumerate(notes): b.append(T(520, 262 + i * 34, n, 21, PAPER if i in (0, 6) else ASH))
    # clear space: lockup
    b.append(T(1160, 190, '2  CLEAR SPACE = 2u ON EVERY SIDE', 20, ASH, 400, ls='0.12em'))
    h = 119; uu = h / 7.0; lk, lw = lockup(0, 0, h, PAPER, LOCK)
    lx, ly = 1160 + 2 * uu + 20, 250 + 2 * uu
    b.append('<rect x="%.1f" y="%.1f" width="%.1f" height="%.1f" fill="%s" fill-opacity="0.14" stroke="%s" stroke-dasharray="8 6"/>' % (lx - 2 * uu, ly - 2 * uu, lw + 4 * uu, h + 4 * uu, LOCK, LOCK))
    b.append('<rect x="%.1f" y="%.1f" width="%.1f" height="%.1f" fill="%s"/>' % (lx, ly, lw, h, INK))
    lk, lw = lockup(lx, ly, h, PAPER, LOCK); b.append(lk)
    b.append(T(lx - uu, ly + h / 2 + 6, '2u', 16, LOCK, 500, 'middle')); b.append(T(lx + lw / 2, ly - uu + 6, '2u', 16, LOCK, 500, 'middle'))
    for i, n in enumerate(['Mark height 7u. Wordmark cap height 4u, centred on the mark.', 'Gap between mark and wordmark 2u.', 'Wordmark: PQ in Plex Mono Bold, uantum in Regular, outlined.',
                           'Same 2u rule for the mark alone, the wordmark and the PQ glyph', '(u = 1/7 of the mark height, or 1/4 of the cap height).']):
        b.append(T(1160, 500 + i * 32, n, 20, ASH))
    b.append('<rect x="80" y="690" width="%d" height="2" fill="%s"/>' % (W - 160, RULE))
    # minimum sizes
    b.append(T(80, 750, '3  MINIMUM SIZE (shown at true pixel size)', 20, ASH, 400, ls='0.12em'))
    x = 80
    for sz in (96, 48, 32, 24, 20):
        b.append(mark(x, 800, sz, PAPER, LOCK)); b.append(T(x, 800 + 96 + 40, '%d px' % sz, 18, PAPER if sz != 20 else LOCK, 500)); x += sz + 70
    b.append(T(80, 980, 'Mark: 20 px high on screen, 5 mm in print.', 20, ASH))
    x = 760
    for sz in (48, 32, 24):
        lk, lw = lockup(x, 800 + (48 - sz), sz, PAPER, LOCK); b.append(lk); b.append(T(x, 800 + 96 + 40, '%d px' % sz, 18, PAPER if sz != 24 else LOCK, 500)); x += lw + 70
    b.append(T(760, 980, 'Lockup: mark 24 px high (cap height 14 px), 8 mm in print.', 20, ASH))
    x = 1520
    for sz in (96, 48, 32):
        b.append('<rect x="%d" y="%d" width="%d" height="%d" fill="%s"/>' % (x, 800 + 96 - sz, sz, sz, CARBON)); b.append(token(x, 800 + 96 - sz, sz, None, PAPER, LOCK))
        b.append(T(x, 800 + 96 + 40, '%d px' % sz, 18, PAPER if sz != 32 else LOCK, 500)); x += sz + 50
    b.append(T(1520, 980, 'PQ glyph: 32 px square.', 20, ASH))
    b.append('<rect x="80" y="1040" width="%d" height="2" fill="%s"/>' % (W - 160, RULE))
    b.append(T(80, 1100, '4  DO NOT', 20, ASH, 400, ls='0.12em'))
    donts = ['Recolour the lock point, or colour any other cell.', 'Use Lock red (#FF4F2B) on Paper: use Lock Deep (#C2330F).', 'Rotate, mirror, outline, round or add effects to the cells.',
             'Use the field mark (with idle dots) below 96 px.', 'Set the wordmark in another typeface or in one weight.', 'Place the logo on photographs, gradients or mid-greys.']
    for i, d in enumerate(donts):
        b.append('<rect x="%d" y="%d" width="12" height="12" fill="%s"/>' % (80 + (i // 3) * 940, 1140 + (i % 3) * 44, LOCK))
        b.append(T(108 + (i // 3) * 940, 1153 + (i % 3) * 44, d, 21, PAPER))
    write('logo/rules.svg', svg(W, H, '\n  '.join(b), '../fonts/', INK)); render('logo/rules.svg', 'logo/rules.png', W, H)

def build_sheet():
    W, H = 3000, 1920
    b = [mark(100, 78, 56, PAPER, LOCK), T(176, 120, 'PQUANTUM', 30, PAPER, 600, ls='0.12em'), T(W - 100, 120, 'BRAND SHEET / X @pquantumxyz', 26, ASH, 400, 'end', ls='0.12em'),
         '<rect x="100" y="160" width="%d" height="2" fill="%s"/>' % (W - 200, RULE)]
    def cap(x, y, t): return T(x, y, t, 20, ASH, 400, ls='0.12em')
    # row 1: logo
    b.append(cap(100, 220, 'LOCKUP'))
    lk, lw = lockup(100, 270, 154, PAPER, LOCK); b.append(lk)
    b.append('<rect x="100" y="480" width="820" height="200" fill="%s"/>' % PAPER)
    lk, lw = lockup(150, 480 + 51, 98, INK, LOCK_DEEP); b.append(lk)
    b.append(cap(1010, 220, 'MARK'))
    b.append(mark(1010, 262, 420, PAPER, LOCK, RULE, fill=0.86, field=True))
    b.append(cap(1520, 220, 'PQ TOKEN GLYPH'))
    b.append('<rect x="1520" y="262" width="200" height="200" fill="%s"/>' % CARBON); b.append(token(1520, 262, 200, None, PAPER, LOCK))
    b.append('<rect x="1520" y="482" width="200" height="200" fill="%s"/>' % PAPER); b.append(token(1520, 482, 200, None, INK, LOCK_DEEP))
    b.append(cap(1810, 220, 'PROFILE PICTURE 400 × 400'))
    b.append('<defs><clipPath id="av"><circle cx="2020" cy="472" r="210"/></clipPath></defs>')
    b.append('<image href="x/avatar-400.png" x="1810" y="262" width="420" height="420" clip-path="url(#av)"/><circle cx="2020" cy="472" r="210" fill="none" stroke="%s" stroke-width="2"/>' % RULE)
    b.append(cap(2320, 220, 'SMALL SIZES'))
    yy = 262
    for sz in (96, 48, 32, 24):
        b.append(mark(2320, yy, sz, PAPER, LOCK)); b.append(T(2320 + 120, yy + sz / 2 + 7, '%d px' % sz, 20, ASH)); yy += sz + 36
    lk, lw = lockup(2560, 262, 56, PAPER, LOCK); b.append(lk)
    lk, lw = lockup(2560, 360, 32, PAPER, LOCK); b.append(lk)
    wm, ww = wordmark(2560, 480, 40, PAPER); b.append(wm)
    # row 2: colour + type
    b.append('<rect x="100" y="740" width="%d" height="2" fill="%s"/>' % (W - 200, RULE))
    b.append(cap(100, 800, 'COLOUR'))
    gap = 14; sw = (1340 - 8 * gap) / 9.0
    for i, (n, hx, role) in enumerate(COLOURS):
        cx = 100 + i * (sw + gap)
        b.append('<rect x="%.1f" y="836" width="%.1f" height="170" fill="%s" stroke="%s" stroke-width="1.5"/>' % (cx, sw, hx, RULE))
        b.append(T('%.1f' % cx, 1040, n, 19, PAPER, 600)); b.append(T('%.1f' % cx, 1068, hx, 18, ASH))
    b.append(T(100, 1130, 'Paper on Ink %.1f : 1   Ash on Ink %.1f : 1   Lock on Ink %.1f : 1   Ink on Paper %.1f : 1   Slate on Paper %.1f : 1   Lock Deep on Paper %.1f : 1' % (
        contrast(PAPER, INK), contrast(ASH, INK), contrast(LOCK, INK), contrast(INK, PAPER), contrast(SLATE, PAPER), contrast(LOCK_DEEP, PAPER)), 17, ASH))
    b.append(cap(1540, 800, 'TYPE: IBM PLEX MONO (SIL OFL 1.1)'))
    b.append(T(1540, 920, 'Break the lock.', 92, PAPER, 600, extra='letter-spacing="-0.01em" word-spacing="-0.18em"'))
    b.append(T(1540, 990, 'Two more bits is twice the work.', 40, PAPER, 500, extra='word-spacing="-0.12em"'))
    b.append(T(1540, 1044, 'Each broken lock mints an NFT. k·G = P  0123456789', 28, ASH, 400))
    b.append(T(1540, 1130, 'Bold 700   SemiBold 600   Medium 500   Regular 400   Light 300', 20, ASH))
    # row 3: header
    b.append('<rect x="100" y="1180" width="%d" height="2" fill="%s"/>' % (W - 200, RULE))
    b.append(cap(100, 1240, 'HEADER 1500 × 500')); b.append('<image href="x/header-1500x500.png" x="100" y="1270" width="1340" height="446.7"/>')
    b.append('<rect x="100" y="1270" width="1340" height="446.7" fill="none" stroke="%s" stroke-width="2"/>' % RULE)
    b.append(cap(1540, 1240, 'POST TEMPLATES 1600 × 900'))
    for i, f in enumerate(('post-stat-1600x900', 'post-announcement-1600x900')):
        x = 1540 + i * 690
        b.append('<image href="x/%s.png" x="%d" y="1270" width="670" height="376.9"/>' % (f, x))
        b.append('<rect x="%d" y="1270" width="670" height="376.9" fill="none" stroke="%s" stroke-width="2"/>' % (x, RULE))
    b.append(T(1540, 1700, 'Also: explainer, thread opener, 1080 × 1080 announcement. See x/.', 20, ASH))
    b.append('<rect x="100" y="%d" width="%d" height="2" fill="%s"/>' % (H - 190, W - 200, RULE))
    b.append(T(100, H - 130, 'The mark is every point of y² = x³ − 3x + 6 over F₇: a real prime-order curve of the kind the contract accepts. One cell is red: the lock point.', 24, PAPER))
    b.append(T(100, H - 90, 'pquantum.xyz', 24, ASH)); b.append(T(W - 100, H - 90, 'brand/README.txt lists every file', 24, ASH, 400, 'end'))
    write('sheet.svg', svg(W, H, '\n  '.join(b), 'fonts/', INK)); render('sheet.svg', 'sheet.png', W, H)

if __name__ == '__main__':
    build_palette(); build_type(); build_rules(); build_sheet(); print('sheets done')
