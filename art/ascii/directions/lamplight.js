// Direction B: Lamplight
// Shaded ASCII. The head, hair and shoulders are simple solids (ellipses,
// superellipses, rectangles) lit by one lamp; the light level of every cell
// picks a glyph from a density ramp. Features are glyph overlays.
//
// Grid 40 x 34 cells, cell 6 x 8 px -> 240 x 272 px.
// All geometry is in pixel units of that canvas; trait options store small
// integers (1 byte each in a contract).
ASCII.register('lamplight', (() => {
  const COLS = 40, ROWS = 34, CW = 6, CH = 8;
  const W = COLS * CW, H = ROWS * CH;

  // 5x7 glyphs, designed so the ramp ' .:-+=*#%@' has strictly increasing
  // ink coverage (2, 4, 5, 9, 10, 11, 16, 17, 22 px).
  const glyphs = {
    '.': '.....|.....|.....|.....|.....|.##..|.....',
    ':': '.....|.##..|.....|.....|.....|.##..|.....',
    '-': '.....|.....|.....|#####|.....|.....|.....',
    '+': '.....|..#..|..#..|#####|..#..|..#..|.....',
    '=': '.....|.....|#####|.....|#####|.....|.....',
    '*': '.....|#.#.#|.###.|#####|.###.|#.#.#|.....',
    '#': '.#.#.|#####|.#.#.|.#.#.|#####|.#.#.|.#.#.',
    '%': '##..#|##.#.|..#..|.#...|#..##|...##|..#..',
    '@': '.###.|#...#|#.###|#.#.#|#.###|#....|.####',
    // hair and texture
    ',': '.....|.....|.....|.....|..#..|..#..|.#...',
    "'": '..#..|..#..|.#...|.....|.....|.....|.....',
    ';': '.....|..#..|.....|.....|..#..|..#..|.#...',
    '~': '.....|.....|.#...|#.#.#|...#.|.....|.....',
    '/': '....#|...#.|...#.|..#..|.#...|.#...|#....',
    '\\': '#....|.#...|.#...|..#..|...#.|...#.|....#',
    '|': '..#..|..#..|..#..|..#..|..#..|..#..|..#..',
    '(': '...#.|..#..|.#...|.#...|.#...|..#..|...#.',
    ')': '.#...|..#..|...#.|...#.|...#.|..#..|.#...',
    '&': '.##..|#..#.|#.#..|.#...|#.#.#|#..#.|.##.#',
    '8': '.###.|#...#|#...#|.###.|#...#|#...#|.###.',
    // features
    'o': '.....|.....|.###.|#...#|#...#|#...#|.###.',
    'O': '.###.|#...#|#...#|#...#|#...#|#...#|.###.',
    '0': '.###.|#####|#####|#####|#####|#####|.###.',
    '<': '...#.|..#..|.#...|#....|.#...|..#..|...#.',
    '>': '.#...|..#..|...#.|....#|...#.|..#..|.#...',
    '^': '..#..|.#.#.|#...#|.....|.....|.....|.....',
    'v': '.....|.....|#...#|#...#|.#.#.|.#.#.|..#..',
    '_': '.....|.....|.....|.....|.....|.....|#####',
    'w': '.....|.....|#...#|#...#|#.#.#|#.#.#|.#.#.',
    '[': '.###.|.#...|.#...|.#...|.#...|.#...|.###.',
    ']': '.###.|...#.|...#.|...#.|...#.|...#.|.###.',
    'x': '.....|.....|#...#|.#.#.|..#..|.#.#.|#...#',
    'u': '.....|.....|#...#|#...#|#...#|#...#|.###.',
  };
  const RAMP = ' .:-+=*#%@';

  // ---------- geometry helpers ----------
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  // superellipse: 0 inside centre, 1 on the edge; exponent n
  const se = (x, y, cx, cy, a, b, n) => Math.pow(Math.abs((x - cx) / a), n) + Math.pow(Math.abs((y - cy) / b), n);
  const ell = (x, y, cx, cy, a, b) => ((x - cx) / a) ** 2 + ((y - cy) / b) ** 2;

  const slots = [
    {
      id: 'light', label: 'Lamp',
      options: [
        { n: 'Left', w: 22, L: [-6, -4, 6] },
        { n: 'Right', w: 22, L: [6, -4, 6] },
        { n: 'Above', w: 14, L: [0, -8, 5] },
        { n: 'Below', w: 8, L: [0, 7, 5] },
        { n: 'Front', w: 12, L: [0, -1, 9] },
        { n: 'Rim left', w: 8, L: [-9, -2, -2] },
        { n: 'Rim right', w: 8, L: [9, -2, -2] },
      ],
    },
    {
      id: 'scheme', label: 'Room',
      // paper, background ink, accent ink
      options: [
        { n: 'Lamp', w: 20, pal: ['#16110c', '#5a3f22', '#ffcf5a'] },
        { n: 'Neon', w: 14, pal: ['#0d0b17', '#3a2a6e', '#ff4fa3'] },
        { n: 'Moonlight', w: 14, pal: ['#0b1220', '#22385c', '#9fe3ff'] },
        { n: 'Phosphor', w: 12, pal: ['#07120b', '#174a2a', '#7dff9b'] },
        { n: 'Ember', w: 12, pal: ['#150909', '#5e1d14', '#ff7a3a'] },
        { n: 'Newsprint', w: 10, pal: ['#efe9dc', '#c9bfa8', '#d23b2a'], inv: 1 },
        { n: 'Blue hour', w: 8, pal: ['#101828', '#384a74', '#ffb36b'] },
      ],
    },
    {
      id: 'skin', label: 'Skin ink',
      options: [
        { n: 'Porcelain', w: 14, pal: ['#f6e4d6'] },
        { n: 'Sand', w: 16, pal: ['#f0cfa4'] },
        { n: 'Honey', w: 16, pal: ['#e0a96d'] },
        { n: 'Umber', w: 14, pal: ['#b77a4e'] },
        { n: 'Cocoa', w: 14, pal: ['#8d5a3b'] },
        { n: 'Ash', w: 8, pal: ['#c9cdd6'] },
        { n: 'Mint', w: 4, pal: ['#a9f0c8'] },
      ],
    },
    {
      id: 'face', label: 'Face',
      // a, b half axes (px), jaw exponent x10, cheek width bias
      options: [
        { n: 'Oval', w: 20, f: [50, 66, 20] },
        { n: 'Round', w: 14, f: [56, 62, 20] },
        { n: 'Square', w: 14, f: [52, 64, 34] },
        { n: 'Long', w: 12, f: [46, 72, 22] },
        { n: 'Heart', w: 12, f: [54, 66, 15] },
        { n: 'Broad', w: 10, f: [60, 64, 28] },
        { n: 'Narrow', w: 8, f: [44, 68, 18] },
      ],
    },
    {
      id: 'eyes', label: 'Eyes',
      // left glyph run for one eye (mirrored for the other), ink 2 = accent
      options: [
        { n: 'Open', w: 18, e: '(o)' },
        { n: 'Bright', w: 14, e: '(0)' },
        { n: 'Wide', w: 10, e: '(O)' },
        { n: 'Almond', w: 14, e: '<o>' },
        { n: 'Narrow', w: 12, e: '-o-' },
        { n: 'Closed', w: 10, e: '___' },
        { n: 'Glee', w: 8, e: '.^.' },
        { n: 'Side-eye', w: 8, e: '( 0', s: 1 },
        { n: 'Wink', w: 6, e: '(o)', wink: 1 },
      ],
    },
    {
      id: 'brows', label: 'Brows',
      options: [
        { n: 'Soft', w: 18, b: '~~~', dy: 0 },
        { n: 'Straight', w: 16, b: '---', dy: 0 },
        { n: 'Heavy', w: 14, b: '###', dy: 0 },
        { n: 'Arched', w: 12, b: '/~\\', dy: -1 },
        { n: 'Angry', w: 10, b: '\\__', dy: 0 },
        { n: 'Worried', w: 10, b: '__/', dy: 0 },
        { n: 'Thin', w: 8, b: ',-.', dy: -1 },
        { n: 'None', w: 4, b: '' },
      ],
    },
    {
      id: 'nose', label: 'Nose',
      // length (px), width (px), tip glyphs
      options: [
        { n: 'Straight', w: 18, s: [22, 5], t: '_' },
        { n: 'Button', w: 16, s: [16, 6], t: 'u' },
        { n: 'Long', w: 12, s: [30, 5], t: '_' },
        { n: 'Broad', w: 12, s: [22, 10], t: 'o_o' },
        { n: 'Hooked', w: 10, s: [26, 4], t: ')' },
        { n: 'Snub', w: 10, s: [14, 7], t: '^' },
      ],
    },
    {
      id: 'mouth', label: 'Mouth',
      options: [
        { n: 'Calm', w: 18, m: '-===-' },
        { n: 'Smile', w: 16, m: '\\___/' },
        { n: 'Grin', w: 10, m: '\\###/' },
        { n: 'Pout', w: 12, m: '(=)' },
        { n: 'Open', w: 10, m: '(0)' },
        { n: 'Smirk', w: 12, m: '-__/' },
        { n: 'Frown', w: 8, m: '/---\\' },
        { n: 'Whistle', w: 6, m: 'o' },
        { n: 'Fangs', w: 4, m: '\\v_v/' },
      ],
    },
    {
      id: 'hair', label: 'Hair',
      // shape code + texture ramp
      options: [
        { n: 'Bald', w: 8, h: 0 },
        { n: 'Crop', w: 16, h: 1, r: ' .:;+=*#%@' },
        { n: 'Swept', w: 14, h: 2, r: ' .,/;//%%@' },
        { n: 'Long', w: 14, h: 3, r: ' .:|||)%%@' },
        { n: 'Afro', w: 10, h: 4, r: ' .:o&8&%@@' },
        { n: 'Bun', w: 8, h: 5, r: ' .:;+=*#%@' },
        { n: 'Mohawk', w: 6, h: 6, r: ' .:|||#%@@' },
        { n: 'Waves', w: 10, h: 7, r: ' .~~~=~%%@' },
        { n: 'Buzz', w: 8, h: 8, r: ' .:::;;;;;' },
      ],
    },
    {
      id: 'hairc', label: 'Hair ink',
      options: [
        { n: 'Black', w: 18, pal: ['#4a4652'] },
        { n: 'Brown', w: 18, pal: ['#8b5a34'] },
        { n: 'Auburn', w: 12, pal: ['#c4532b'] },
        { n: 'Blond', w: 12, pal: ['#f2d36b'] },
        { n: 'Silver', w: 10, pal: ['#d9dde6'] },
        { n: 'Blue', w: 6, pal: ['#4f8cff'] },
        { n: 'Pink', w: 6, pal: ['#ff7fc8'] },
      ],
    },
    {
      id: 'beard', label: 'Facial hair',
      options: [
        { n: 'None', w: 50 },
        { n: 'Stubble', w: 12, fh: 1 },
        { n: 'Moustache', w: 10, fh: 2 },
        { n: 'Goatee', w: 8, fh: 3 },
        { n: 'Full beard', w: 10, fh: 4 },
        { n: 'Chops', w: 6, fh: 5 },
      ],
    },
    {
      id: 'glasses', label: 'Glasses',
      options: [
        { n: 'None', w: 76 },
        { n: 'Round', w: 12, g: '(   )' },
        { n: 'Square', w: 12, g: '[   ]' },
        { n: 'Shades', w: 10, g: '[@@@]' },
        { n: 'Visor', w: 6, g: '=====' },
        { n: 'Monocle', w: 6, g: '(   )', one: 1 },
      ],
    },
    {
      id: 'hat', label: 'Headwear',
      options: [
        { n: 'None', w: 54 },
        { n: 'Beanie', w: 10, hw: 1 },
        { n: 'Cap', w: 8, hw: 2 },
        { n: 'Wide brim', w: 6, hw: 3 },
        { n: 'Headband', w: 8, hw: 4 },
        { n: 'Hood', w: 8, hw: 5 },
        { n: 'Halo', w: 4, hw: 6 },
      ],
    },
    {
      id: 'jewel', label: 'Earrings & neck',
      options: [
        { n: 'None', w: 44 },
        { n: 'Studs', w: 14, j: 1 },
        { n: 'Hoops', w: 12, j: 2 },
        { n: 'Drops', w: 10, j: 3 },
        { n: 'Chain', w: 10, j: 4 },
        { n: 'Pendant', w: 10, j: 5 },
      ],
    },
    {
      id: 'top', label: 'Clothing',
      // collar code, cloth ink, texture ramp
      options: [
        { n: 'Crew', w: 16, k: 1, pal: ['#7f9bd1'], r: ' .:-+=*#%@' },
        { n: 'V-neck', w: 14, k: 2, pal: ['#d26a5a'], r: ' .:-+=*#%@' },
        { n: 'Turtleneck', w: 12, k: 3, pal: ['#d9c38c'], r: ' .:=====%@' },
        { n: 'Shirt & collar', w: 12, k: 4, pal: ['#e9ecef'], r: ' .:-+=*#%@' },
        { n: 'Hoodie', w: 12, k: 5, pal: ['#8a8f99'], r: ' .:-+=*#%@' },
        { n: 'Jacket', w: 10, k: 6, pal: ['#5f7a5a'], r: ' .:-+=*#%@' },
        { n: 'Stripes', w: 10, k: 7, pal: ['#f0f0f0'], r: ' .:-+=*#%@' },
        { n: 'Knit', w: 8, k: 8, pal: ['#c98a4b'], r: ' .:xxx*#%@' },
      ],
    },
    {
      id: 'bg', label: 'Background',
      options: [
        { n: 'Dark', w: 16, bg: 0 },
        { n: 'Glow', w: 18, bg: 1 },
        { n: 'Rays', w: 10, bg: 2 },
        { n: 'Scanlines', w: 10, bg: 3 },
        { n: 'Rain', w: 10, bg: 4 },
        { n: 'Stars', w: 8, bg: 5 },
        { n: 'Bulb', w: 10, bg: 6 },
        { n: 'Floor fade', w: 8, bg: 7 },
      ],
    },
  ];

  const clashes = [
    { if: ['hat', ['Hood', 'Beanie', 'Wide brim', 'Cap']], set: ['hair', 'Crop'], from: ['Afro', 'Bun', 'Mohawk'] },
    { if: ['hat', ['Hood']], set: ['top', 'Hoodie'], from: ['Turtleneck', 'Shirt & collar', 'Jacket', 'Stripes', 'Knit'] },
    { if: ['top', ['Turtleneck', 'Hoodie']], set: ['jewel', 'Studs'], from: ['Chain', 'Pendant'] },
    { if: ['glasses', ['Shades', 'Visor']], set: ['eyes', 'Open'], from: ['Wink', 'Side-eye'] },
    { if: ['beard', ['Full beard']], set: ['mouth', 'Calm'], from: ['Fangs', 'Grin', 'Open'] },
  ];

  // ---------- composition ----------
  function compose(t, hex, { makeGrid, words }) {
    const G = makeGrid(COLS, ROWS);
    const inv = !!t.scheme.inv;
    // ink indices: 0 paper, 1 background, 2 accent, 3 skin, 4 hair, 5 cloth
    const pal = [t.scheme.pal[0], t.scheme.pal[1], t.scheme.pal[2], t.skin.pal[0], t.hairc.pal[0], t.top.pal[0]];
    if (inv) {
      // newsprint: inks become dark versions so density still reads as shadow
      pal[3] = '#3a2a22'; pal[4] = '#1d1a1a'; pal[5] = '#2b3a55';
    }
    const [a, b, nn] = t.face.f;
    const n = nn / 10;
    const cx = 120, cy = 110;
    let [lx, ly, lz] = t.light.L;
    const ll = Math.hypot(lx, ly, lz);
    lx /= ll; ly /= ll; lz /= ll;
    const rim = lz < 0;
    const lit = (nx, ny, nz) => {
      if (rim) {
        // back light: bright on the silhouette edge facing the lamp
        const edge = 1 - nz;
        return 0.06 + 1.4 * Math.max(0, nx * lx + ny * ly) * Math.sqrt(edge) * edge + 0.18 * nz;
      }
      return 0.03 + 1.0 * Math.max(0, nx * lx + ny * ly + nz * lz);
    };
    const hairS = t.hair.h;
    const hw = t.hat.hw || 0;
    const eyeY = cy - 6;
    const eyeDX = Math.round(a * 0.44);
    const mouthY = cy + Math.round(b * 0.55);
    const noseLen = t.nose.s[0];
    const chinY = cy + b;
    const sideOfShadow = lx > 0.2 ? -1 : lx < -0.2 ? 1 : 1;

    // per-cell layer evaluation: returns [ink, level, ramp]
    const tone = new Float32Array(COLS * ROWS);
    const inkA = new Uint8Array(COLS * ROWS);
    const rampA = new Array(COLS * ROWS).fill(RAMP);
    const set = (i, ink, v, ramp) => { tone[i] = v; inkA[i] = ink; rampA[i] = ramp || RAMP; };

    const headIn = (x, y) => {
      if (y < cy) return ell(x, y, cx, cy, a, b);
      return se(x, y, cx, cy, a, b, n);
    };
    const headN = (x, y) => {
      const dx = (x - cx) / a, dy = (y - cy) / b;
      const r = Math.min(1, dx * dx + dy * dy);
      return [dx, dy, Math.sqrt(1 - r)];
    };
    const sphereLit = (x, y, ox, oy, ra, rb) => {
      const dx = (x - ox) / ra, dy = (y - oy) / rb;
      const r = Math.min(1, dx * dx + dy * dy);
      return lit(dx, dy, Math.sqrt(1 - r));
    };

    // hair regions
    const capIn = (x, y) => {
      // a cap hugging the skull, a bit larger than the head, above the hairline
      const hl = cy - b * (hairS === 8 ? 0.5 : 0.42);
      if (y > hl + (hairS === 2 ? (x - cx) * -0.35 + 4 : 0)) return false;
      return ell(x, y, cx, cy - 4, a * 1.1, b * 1.06) <= 1;
    };
    const backHairIn = (x, y) => {
      if (hairS === 3) {
        // long: curtains to the shoulders
        return y > cy - b * 0.6 && y < cy + b * 1.25 && Math.abs(x - cx) < a * 1.22 && ell(x, y, cx, cy - 6, a * 1.25, b * 1.6) <= 1;
      }
      if (hairS === 4) return ell(x, y, cx, cy - b * 0.25, a * 1.75, b * 1.3) <= 1;
      if (hairS === 5) return ell(x, y, cx, cy - b * 1.12, a * 0.42, b * 0.3) <= 1;
      if (hairS === 6) return Math.abs(x - cx) < a * 0.2 && y > cy - b * 1.45 && y < cy - b * 0.4;
      if (hairS === 7) return y > cy - b * 0.6 && y < cy + b * 0.75 && ell(x, y, cx, cy - 2, a * 1.3, b * 1.2) <= 1;
      return false;
    };
    const frontHairIn = (x, y) => hairS > 0 && hairS !== 4 && capIn(x, y);

    // body
    const neckIn = (x, y) => Math.abs(x - cx) < a * 0.42 && y > cy + b * 0.5 && y < 232;
    const bodyTop = Math.min(cy + b + 18, 214);
    const bodyIn = (x, y) => y > bodyTop - 30 && se(x, y, cx, H + 34, 112, H + 34 - bodyTop, 2.6) <= 1;

    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const x = c * CW + 3, y = r * CH + 4;
        const i = r * COLS + c;
        // background
        let v = 0;
        const bg = t.bg.bg;
        if (bg === 1) v = 0.5 * Math.max(0, 1 - Math.hypot(x - cx, (y - cy) * 0.9) / 150);
        if (bg === 2) { const ang = Math.atan2(y - cy, x - cx); v = Math.sin(ang * 12) > 0.6 ? 0.28 : 0.04; }
        if (bg === 3) v = r % 2 ? 0.22 : 0;
        if (bg === 4) v = (c * 3 + r * 5) % 11 === 0 ? 0.4 : 0;
        if (bg === 5) v = ((c * 73856093) ^ (r * 19349663)) % 37 === 0 ? 0.55 : 0;
        if (bg === 6) { const bx = cx + lx * 150, by = cy + ly * 120; v = 0.9 * Math.max(0, 1 - Math.hypot(x - bx, y - by) / 70) ** 1.5; }
        if (bg === 7) v = 0.45 * clamp((y - 150) / 122, 0, 1);
        set(i, 1, v);

        // hood / halo behind
        if (hw === 5 && ell(x, y, cx, cy - 4, a * 1.45, b * 1.35) <= 1 && y < bodyTop + 10) set(i, 5, sphereLit(x, y, cx, cy - 4, a * 1.45, b * 1.35) * 0.8);
        if (hw === 6) { const d = ell(x, y, cx, cy - b * 1.05, a * 0.9, b * 0.22); if (d <= 1 && d >= 0.45) set(i, 2, 0.95); }
        // back hair
        if (backHairIn(x, y)) {
          const v2 = hairS === 4 ? sphereLit(x, y, cx, cy - b * 0.25, a * 1.75, b * 1.3) : sphereLit(x, y, cx, cy - 6, a * 1.25, b * 1.3);
          set(i, 4, v2, t.hair.r);
        }
        // body + clothing
        if (bodyIn(x, y)) {
          const dx = (x - cx) / 112, dy = (y - (H + 34)) / (H + 34 - bodyTop);
          let v2 = lit(dx, dy * 0.6, Math.sqrt(Math.max(0, 1 - dx * dx - dy * dy * 0.36)));
          let ink = 5;
          const k = t.top.k;
          const ax = Math.abs(x - cx);
          if (k === 2 && y - bodyTop < 52 - ax * 1.6 && ax < a * 0.55) { ink = 3; v2 *= 0.75; }
          if (k === 4) { if (ax < 30 && y - bodyTop < 18 - Math.abs(ax - 15)) v2 = 0.95; if (ax < 3) v2 = 0.2; }
          if (k === 6) { if (Math.abs(ax - (34 - (y - bodyTop) * 0.35)) < 5) v2 *= 0.35; if (ax < 10 && y - bodyTop < 50) { ink = 3; v2 *= 0.6; } }
          if (k === 7) v2 = Math.floor((y - bodyTop) / 16) % 2 ? v2 * 0.35 : v2;
          if (k === 5 && ax < a * 0.9 && y < bodyTop + 14) v2 = 0.25;
          set(i, ink, v2 * 0.55, t.top.r);
        }
        // neck (shadowed under the jaw)
        if (neckIn(x, y) && !(t.top.k === 3 && y > cy + b - 4)) {
          const sh = clamp((y - chinY) / 30, 0, 1);
          set(i, 3, (0.2 + 0.5 * sh) * sphereLit(x, y, cx, y, a * 0.42, 40));
        }
        if (t.top.k === 3 && neckIn(x, y) && y > cy + b - 4) set(i, 5, sphereLit(x, y, cx, y, a * 0.45, 40), t.top.r);
        // ears
        const earY = eyeY + 10;
        for (const s of [-1, 1]) {
          if (ell(x, y, cx + s * a, earY, 7, 13) <= 1) set(i, 3, sphereLit(x, y, cx + s * a, earY, 7, 13) * 0.9);
        }
        // head
        if (headIn(x, y) <= 1) {
          const [nx, ny, nz] = headN(x, y);
          let v2 = lit(nx, ny * 0.8, nz);
          // eye sockets
          for (const s of [-1, 1]) if (ell(x, y, cx + s * eyeDX, eyeY - 1, 15, 8) <= 1) v2 *= 0.3;
          // nose: shadow on the side away from the lamp, bright ridge
          const ndx = x - cx;
          if (y > eyeY + 2 && y < eyeY + noseLen + 4) {
            if (ndx * sideOfShadow > 1 && ndx * sideOfShadow < 7 + t.nose.s[1] * 0.4) v2 *= 0.45;
            else if (Math.abs(ndx) <= 3) v2 = Math.min(1, v2 * 1.25 + 0.08);
          }
          // under-nose and lower-lip shadow
          if (Math.abs(ndx) < 14 && y > eyeY + noseLen + 4 && y < eyeY + noseLen + 10) v2 *= 0.7;
          if (Math.abs(ndx) < 16 && y > mouthY + 6 && y < mouthY + 13) v2 *= 0.6;
          set(i, 3, v2);
          // facial hair
          const fh = t.beard.fh || 0;
          const lowFace = y > cy + b * 0.18;
          if (fh === 1 && lowFace && (c + r) % 2 === 0 && !(Math.abs(ndx) < 16 && Math.abs(y - mouthY) < 6)) set(i, 4, 0.35, ' .,,,,::::');
          if (fh === 2 && Math.abs(ndx) < 20 && y > mouthY - 12 && y < mouthY - 1) set(i, 4, sphereLit(x, y, cx, cy, a, b), t.hair.r);
          if (fh === 3 && Math.abs(ndx) < 13 && y > mouthY + 6) set(i, 4, sphereLit(x, y, cx, cy, a, b), t.hair.r);
          if (fh === 4 && y > eyeY + 18 && !(Math.abs(ndx) < 14 && y > mouthY - 4 && y < mouthY + 6)) set(i, 4, sphereLit(x, y, cx, cy, a, b), t.hair.r);
          if (fh === 5 && Math.abs(ndx) > a * 0.62 && y > eyeY + 4) set(i, 4, sphereLit(x, y, cx, cy, a, b), t.hair.r);
        }
        if ((t.beard.fh === 4) && y > chinY - 4 && y < chinY + 14 && Math.abs(x - cx) < a * 0.7 - (y - chinY)) set(i, 4, sphereLit(x, y, cx, cy, a, b) * 0.8, t.hair.r);
        // front hair
        if (frontHairIn(x, y)) {
          if (!(hairS === 6 && Math.abs(x - cx) > a * 0.22)) set(i, 4, sphereLit(x, y, cx, cy - 4, a * 1.1, b * 1.06), t.hair.r);
          else set(i, 4, 0.16, ' .:::::::');
        }
        if (hairS === 6 && backHairIn(x, y)) set(i, 4, sphereLit(x, y, cx, cy - b, a * 0.3, b * 0.6), t.hair.r);
        if (hairS === 5 && backHairIn(x, y)) set(i, 4, sphereLit(x, y, cx, cy - b * 1.12, a * 0.42, b * 0.3), t.hair.r);
        // headwear
        if (hw === 1 && ell(x, y, cx, cy - 6, a * 1.12, b * 1.1) <= 1 && y < cy - b * 0.4) {
          const band = y > cy - b * 0.62;
          set(i, 5, sphereLit(x, y, cx, cy - 6, a * 1.12, b * 1.1) * (band ? 0.8 : 1), band ? ' .:||||||#' : t.top.r);
        }
        if (hw === 1 && ell(x, y, cx, cy - b * 1.16, 9, 7) <= 1) set(i, 2, 0.8);
        if (hw === 2) {
          if (ell(x, y, cx, cy - 8, a * 1.1, b * 1.02) <= 1 && y < cy - b * 0.45) set(i, 2, sphereLit(x, y, cx, cy - 8, a * 1.1, b * 1.02));
          const bx = sideOfShadow > 0 ? -1 : 1;
          if (y > cy - b * 0.5 && y < cy - b * 0.5 + 8 && (x - cx) * bx > -a * 1.05 && (x - cx) * bx < a * 1.9) set(i, 2, 0.5, ' .:======');
        }
        if (hw === 3) {
          if (ell(x, y, cx, cy - b * 0.55, a * 2.1, 9) <= 1) set(i, 5, 0.55);
          if (ell(x, y, cx, cy - b * 0.6, a * 1.0, b * 0.75) <= 1 && y < cy - b * 0.55) set(i, 5, sphereLit(x, y, cx, cy - b * 0.6, a, b * 0.75));
          if (Math.abs(y - (cy - b * 0.66)) < 4 && Math.abs(x - cx) < a) set(i, 2, 0.8);
        }
        if (hw === 4 && Math.abs(y - (cy - b * 0.5)) < 5 && headIn(x, y) <= 1.18) set(i, 2, 0.9, ' .:=======');
        if (hw === 5 && ell(x, y, cx, cy - 4, a * 1.45, b * 1.35) <= 1 && ell(x, y, cx, cy - 4, a * 1.12, b * 1.12) > 1 && y < cy + b * 0.7) set(i, 5, sphereLit(x, y, cx, cy - 4, a * 1.45, b * 1.35) * 0.8, t.top.r);
      }
    }

    // tone -> glyphs
    for (let i = 0; i < COLS * ROWS; i++) {
      const ramp = rampA[i];
      let v = clamp(tone[i], 0, 1);
      if (inkA[i] !== 1) v = Math.pow(v, inkA[i] === 3 ? 0.62 : 0.8); // lift mid tones on the figure
      if (inv && inkA[i] !== 1 && inkA[i] !== 2) v = 0.92 - v * 0.85; // newsprint: density = shadow
      let lvl = Math.round(v * 9);
      G.ch[i] = ramp[lvl] === ' ' ? ' ' : ramp[lvl];
      G.ink[i] = inkA[i];
    }

    // ---------- glyph overlays ----------
    const cellX = (x) => Math.floor(x / CW), cellY = (y) => Math.floor(y / CH);
    const MIR = { '(': ')', ')': '(', '<': '>', '>': '<', '/': '\\', '\\': '/', '[': ']', ']': '[', ',': '.', '.': ',' };
    const mirror = (s) => s.split('').reverse().map((ch) => MIR[ch] || ch).join('');
    const write = (c, r, s, ink) => { for (let k = 0; k < s.length; k++) if (s[k] !== ' ') G.put(c + k, r, s[k], ink); };
    const er = cellY(eyeY);
    const lc = cellX(cx - eyeDX), rc = cellX(cx + eyeDX);
    // brows
    if (t.brows.b) {
      const br = er - 1 + (t.brows.dy || 0);
      write(lc - 1, br, t.brows.b, 4);
      write(rc - 1, br, mirror(t.brows.b), 4);
    }
    // eyes
    const eyeInk = inv ? 2 : 2;
    let le = t.eyes.e, re = t.eyes.s ? t.eyes.e : mirror(t.eyes.e);
    if (t.eyes.wink) re = '>-<'.slice(0, 3);
    // a dark gap either side of each eye so it pops at thumbnail size
    for (const c of [lc - 2, lc + 2, rc - 2, rc + 2]) G.put(c, er, ' ', 0);
    write(lc - 1, er, le, eyeInk);
    write(rc - 1, er, re, eyeInk);
    // nose tip
    const nr = cellY(eyeY + noseLen + 2);
    const tip = t.nose.t;
    write(cellX(cx) - Math.floor(tip.length / 2), nr, tip, 3);
    // mouth
    const mr = cellY(mouthY);
    const m = t.mouth.m;
    if (!(t.beard.fh === 4 && false)) write(cellX(cx) - Math.floor(m.length / 2), mr, m, 2);
    // glasses
    if (t.glasses.g) {
      const g = t.glasses.g;
      const gi = 2;
      if (t.glasses.one) write(rc - 2, er, g, gi);
      else {
        write(lc - 2, er, g, gi);
        write(rc - 2, er, mirror(g), gi);
        for (let c = lc + 3; c <= rc - 3; c++) G.put(c, er, '-', gi);
        G.put(lc - 3, er, '-', gi); G.put(rc + 3, er, '-', gi);
      }
    }
    // earrings / neck
    const j = t.jewel.j || 0;
    const ecl = cellX(cx - a - 1), ecr = cellX(cx + a + 1), ery = cellY(eyeY + 26);
    if (j === 1) { G.put(ecl, ery, '*', 2); G.put(ecr, ery, '*', 2); }
    if (j === 2) { G.put(ecl, ery, 'O', 2); G.put(ecr, ery, 'O', 2); }
    if (j === 3) { G.put(ecl, ery, '|', 2); G.put(ecr, ery, '|', 2); G.put(ecl, ery + 1, 'v', 2); G.put(ecr, ery + 1, 'v', 2); }
    if (j === 4 || j === 5) {
      const top = cellY(bodyTop) - 1;
      for (let c = -4; c <= 4; c++) G.put(cellX(cx) + c, top + Math.round((c * c) / 6), c % 2 ? '-' : 'o', 2);
      if (j === 5) { G.put(cellX(cx), top + 3, 'v', 2); G.put(cellX(cx), top + 4, '0', 2); }
    }
    return { grid: G, pal };
  }

  return {
    name: 'Lamplight',
    tagline: 'shaded density-ramp ASCII',
    idea:
      'Each sitter is a few simple solids lit by one lamp in a dark room; the brightness of every cell picks a glyph from a ramp that runs from a dot to an @, so the face gets real light, shadow and a nose that casts one. The lamp itself is a trait (left, right, above, below, front, or a rim light behind), so the same face can look warm, stern or spooky.',
    font: { w: 6, h: 8, gw: 5, gh: 7, glyphs, textSize: 9.6 },
    glyphNote: 'ramp " .:-+=*#%@" (9 glyphs, coverage 2..22 px, strictly rising) + 24 texture/feature glyphs, 5 x 7 in a 6 x 8 cell',
    colourNote: '6 per portrait (paper, background, accent, skin, hair, cloth); 7 rooms x 3 + 7 skins + 7 hair + 8 cloth = 43 colours',
    renderNote: 'per cell: evaluate ~10 solids (integer superellipse tests), Lambert light from the lamp vector, level 0..9 -> ramp glyph; then glyph overlays for brows, eyes, nose tip, mouth, glasses, jewellery',
    cols: COLS, rows: ROWS,
    sheetPal: ['#16110c', '#ffcf5a'],
    slots, clashes, compose,
  };
})());
