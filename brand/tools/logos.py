"""Logo system: mark, field mark, wordmark, lockup, stacked lockup, PQ token glyph; both colourways; rules sheet."""
from lib import *

SCHEMES = {'on-dark': (INK, PAPER, LOCK, RULE), 'on-light': (PAPER, INK, LOCK_DEEP, MIST)}

def doc(w, h, bg, body, note):
    return ('<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 %d %d">\n'
            '  <!-- PQuantum %s. Artwork is outlined: no font needed. Delete #background for a transparent logo. -->\n'
            '  <rect id="background" width="%d" height="%d" fill="%s"/>\n  <g id="artwork">%s</g>\n</svg>\n') % (w, h, w, h, note, w, h, bg, body)

def emit(name, w, h, bg, body, note):
    write('logo/%s.svg' % name, doc(w, h, bg, body, note))
    render('logo/%s.svg' % name, 'logo/%s.png' % name, w, h)
    # transparent export
    write('logo/_tmp.svg', doc(w, h, bg, body, note).replace('<rect id="background" width="%d" height="%d" fill="%s"/>' % (w, h, bg), ''))
    render('logo/_tmp.svg', 'logo/%s-transparent.png' % name, w, h)
    os.remove(os.path.join(ROOT, 'logo/_tmp.svg'))

for key, (bg, fg, acc, idle) in SCHEMES.items():
    u = 40
    # mark: 6u x 7u, centred in 512 x 512
    emit('mark-' + key, 512, 512, bg, mark((512 - 6 * u) / 2, (512 - 7 * u) / 2, 7 * u, fg, acc), 'mark, ' + key)
    # field mark: whole 7 x 7 field with idle cells (large sizes only)
    emit('mark-field-' + key, 512, 512, bg, mark((512 - 7 * u) / 2, (512 - 7 * u) / 2, 7 * u, fg, acc, idle, fill=0.86, field=True), 'field mark (use at 96 px and larger), ' + key)
    # wordmark
    cap = 120; wm, ww = wordmark(0, 0, cap, fg)
    W = int(ww + 2 * 120); H = 360
    wm, ww = wordmark((W - ww) / 2, H / 2 + cap / 2, cap, fg)
    emit('wordmark-' + key, W, H, bg, wm, 'wordmark, ' + key)
    # horizontal lockup
    h = 210; u2 = h / 7.0
    lk, lw = lockup(0, 0, h, fg, acc)
    W = int(lw + 4 * u2 + 0.5) + int(4 * u2); H = int(h + 8 * u2)
    lk, lw = lockup((W - lw) / 2, (H - h) / 2, h, fg, acc)
    emit('lockup-' + key, W, H, bg, lk, 'horizontal lockup, ' + key)
    # stacked lockup
    h = 280; u3 = h / 7.0
    wm, ww = wordmark(0, 0, 3 * u3, fg)
    W = int(ww + 8 * u3); H = int(h + 2 * u3 + 3 * u3 + 8 * u3)
    y0 = (H - (h + 2 * u3 + 3 * u3)) / 2
    wm, ww = wordmark((W - ww) / 2, y0 + h + 5 * u3, 3 * u3, fg)
    emit('lockup-stacked-' + key, W, H, bg, mark((W - 6 * u3) / 2, y0, h, fg, acc) + wm, 'stacked lockup, ' + key)
    # token glyph
    emit('token-pq-' + key, 512, 512, bg, token(0, 0, 512, None, fg, acc), 'PQ token glyph, ' + key)
print('logos done')
