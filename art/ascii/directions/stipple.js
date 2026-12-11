// Direction C: Stipple
// Braille-dot portraits. The picture is painted on a dot lattice (2 x 4 dots
// per cell), shaded with a different screen per material (Bayer for skin,
// diagonal lines for hair, rows for cloth, clustered dots for the backdrop),
// then every cell becomes one of the 256 braille patterns in a single ink.
//
// Grid 42 x 25 cells = 84 x 100 dots; cell 6 x 12 px -> 252 x 300 px.
// Feature stamps are dot strings: '#' dot on, ' ' dot forced off, '.' keep.
ASCII.register('stipple', (() => {
  const COLS = 42, ROWS = 25, DX = COLS * 2, DY = ROWS * 4;

  // braille: code = 0x2800 + bits; dot order 1 2 3 7 down the left column,
  // 4 5 6 8 down the right. Each dot is 2 x 2 px on a 3 px pitch.
  const BIT = [[0, 0, 0], [0, 1, 1], [0, 2, 2], [1, 0, 3], [1, 1, 4], [1, 2, 5], [0, 3, 6], [1, 3, 7]];
  const brailleBits = (ch) => {
    const v = ch.charCodeAt(0) - 0x2800;
    const rows = Array.from({ length: 12 }, () => new Array(6).fill(0));
    for (const [dx, dy, bit] of BIT) {
      if (!(v >> bit & 1)) continue;
      const x = 1 + dx * 3, y = 1 + dy * 3;
      rows[y][x] = rows[y][x + 1] = rows[y + 1][x] = rows[y + 1][x + 1] = 1;
    }
    return rows;
  };

  // ---------- screens: threshold in [0,1) per dot ----------
  const B4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const SCREENS = {
    bayer: (x, y) => (B4[(y & 3) * 4 + (x & 3)] + 0.5) / 16,
    diag: (x, y) => (((x + y) % 4) + 0.5) / 4 * 0.9 + (B4[(y & 3) * 4 + (x & 3)] / 16) * 0.1,
    rows: (x, y) => ((y % 3) + 0.5) / 3 * 0.85 + (B4[(y & 3) * 4 + (x & 3)] / 16) * 0.15,
    cluster: (x, y) => {
      const u = (x % 4) - 1.5, v = (y % 4) - 1.5;
      return Math.min(0.999, (u * u + v * v) / 4.6);
    },
  };

  const ell = (x, y, cx, cy, a, b) => ((x - cx) / a) ** 2 + ((y - cy) / b) ** 2;
  const se = (x, y, cx, cy, a, b, n) => Math.pow(Math.abs((x - cx) / a), n) + Math.pow(Math.abs((y - cy) / b), n);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  const slots = [
    {
      id: 'scheme', label: 'Screen',
      // paper, backdrop ink, accent ink
      options: [
        { n: 'Terminal', w: 18, pal: ['#0a0f0c', '#1f5a3a', '#b6ff6a'] },
        { n: 'Night print', w: 16, pal: ['#0d0f1c', '#30366b', '#ffd34f'] },
        { n: 'Newspaper', w: 14, pal: ['#efeadf', '#b7ad9a', '#d8332a'], light: 1 },
        { n: 'Cyanotype', w: 12, pal: ['#f1f3f7', '#8fb0d8', '#1d3f8f'], light: 1 },
        { n: 'Arcade', w: 12, pal: ['#120818', '#5b1f6a', '#36f2ff'] },
        { n: 'Rust', w: 10, pal: ['#170c08', '#6b2e16', '#ffb35c'] },
        { n: 'Pastel', w: 8, pal: ['#fbeee6', '#f2b8c6', '#3a6ff0'], light: 1 },
      ],
    },
    {
      id: 'bg', label: 'Backdrop',
      options: [
        { n: 'Plain', w: 16, bg: 0 },
        { n: 'Halftone', w: 16, bg: 1 },
        { n: 'Sunburst', w: 12, bg: 2 },
        { n: 'Rings', w: 10, bg: 3 },
        { n: 'Stripes', w: 10, bg: 4 },
        { n: 'Checks', w: 8, bg: 5 },
        { n: 'Fade', w: 12, bg: 6 },
        { n: 'Confetti', w: 6, bg: 7 },
      ],
    },
    {
      id: 'turn', label: 'Pose',
      options: [
        { n: 'Front', w: 40, tt: 0 },
        { n: 'Three-quarter left', w: 30, tt: -1 },
        { n: 'Three-quarter right', w: 30, tt: 1 },
      ],
    },
    {
      id: 'face', label: 'Face',
      // half axes in dots x10, jaw exponent x10
      options: [
        { n: 'Oval', w: 20, f: [170, 220, 20] },
        { n: 'Round', w: 14, f: [190, 205, 20] },
        { n: 'Square', w: 14, f: [178, 212, 32] },
        { n: 'Long', w: 12, f: [155, 240, 22] },
        { n: 'Heart', w: 12, f: [185, 220, 15] },
        { n: 'Broad', w: 10, f: [200, 212, 27] },
        { n: 'Narrow', w: 8, f: [150, 222, 18] },
      ],
    },
    {
      id: 'skin', label: 'Skin ink',
      options: [
        { n: 'Pale', w: 14, pal: ['#f7dcc8', '#7a4b3a'] },
        { n: 'Peach', w: 16, pal: ['#f2b98f', '#7d3f25'] },
        { n: 'Tan', w: 16, pal: ['#d99a62', '#5e3016'] },
        { n: 'Brown', w: 14, pal: ['#a8673d', '#3f1f0f'] },
        { n: 'Deep', w: 14, pal: ['#7a4528', '#2a1408'] },
        { n: 'Alien', w: 4, pal: ['#8ff0c0', '#1d5a3f'] },
      ],
    },
    {
      id: 'eyes', label: 'Eyes',
      options: [
        { n: 'Round', w: 18, s: [' ###### ', '##    ##', '#  ##  #', '##    ##', ' ###### '] },
        { n: 'Almond', w: 16, s: ['   ####   ', ' ##    ## ', '#   ##   #', ' ##    ## ', '   ####   '] },
        { n: 'Wide', w: 10, s: [' ###### ', '#      #', '#  ##  #', '#  ##  #', '#      #', ' ###### '] },
        { n: 'Lidded', w: 14, s: ['########', '#  ##  #', ' ###### '] },
        { n: 'Beady', w: 12, s: ['  ##  ', ' #### ', '  ##  '] },
        { n: 'Smiling', w: 10, s: ['  ####  ', ' #    # ', '#      #'] },
        { n: 'Shut', w: 8, s: ['        ', '########', ' ###### '] },
        { n: 'Starry', w: 6, s: ['   #   ', ' # # # ', '  ###  ', '#######', '  ###  ', ' # # # ', '   #   '] },
        { n: 'Wink', w: 6, s: [' ###### ', '##    ##', '#  ##  #', '##    ##', ' ###### '], wink: 1 },
      ],
    },
    {
      id: 'brows', label: 'Brows',
      options: [
        { n: 'Soft', w: 18, s: ['  ####  ', '##    ##'] },
        { n: 'Straight', w: 16, s: ['########'] },
        { n: 'Thick', w: 12, s: [' ###### ', '########'] },
        { n: 'Angry', w: 12, s: ['###     ', '  ###   ', '     ###'] },
        { n: 'Worried', w: 10, s: ['     ###', '  ###   ', '###     '] },
        { n: 'Arched', w: 10, s: ['   ##   ', ' ##  ## ', '#      #'] },
        { n: 'None', w: 6, s: [] },
      ],
    },
    {
      id: 'nose', label: 'Nose',
      // stamps drawn for a face turned to the right; mirrored for the left
      options: [
        { n: 'Line', w: 18, s: ['  #  ', '  #  ', '  #  ', '  ## ', '##  #'] },
        { n: 'Button', w: 16, s: [' ### ', '#   #', ' # # '] },
        { n: 'Long', w: 12, s: ['  #  ', '  #  ', '  #  ', '  #  ', '  ## ', '##  #'] },
        { n: 'Broad', w: 12, s: ['  #    ', '  #    ', '##  ## ', '#  #  #', ' ## ## '] },
        { n: 'Pointed', w: 10, s: [' #   ', '  #  ', '   # ', '    #', '  ## '] },
        { n: 'Nostrils', w: 10, s: ['##  ##'] },
      ],
    },
    {
      id: 'mouth', label: 'Mouth',
      options: [
        { n: 'Calm', w: 18, s: ['##########'] },
        { n: 'Smile', w: 16, s: ['#        #', ' ######## '] },
        { n: 'Grin', w: 10, s: ['##########', '#        #', ' ######## '] },
        { n: 'Pout', w: 12, s: ['  ##  ', ' #### ', '  ##  '] },
        { n: 'Open', w: 10, s: ['  ####  ', ' #    # ', ' #    # ', '  ####  '] },
        { n: 'Smirk', w: 12, s: ['        #', '####### '] },
        { n: 'Frown', w: 8, s: [' ######## ', '#        #'] },
        { n: 'Lipstick', w: 10, s: [' ## ## ', '#######', ' ##### '], ink: 2 },
      ],
    },
    {
      id: 'hair', label: 'Hair',
      options: [
        { n: 'Bald', w: 8, h: 0 },
        { n: 'Crop', w: 16, h: 1 },
        { n: 'Side part', w: 14, h: 2 },
        { n: 'Long', w: 14, h: 3 },
        { n: 'Afro', w: 10, h: 4 },
        { n: 'Bun', w: 8, h: 5 },
        { n: 'Mohawk', w: 6, h: 6 },
        { n: 'Bob', w: 10, h: 7 },
        { n: 'Buzz', w: 8, h: 8 },
        { n: 'Pigtails', w: 6, h: 9 },
      ],
    },
    {
      id: 'hairc', label: 'Hair ink',
      options: [
        { n: 'Ink', w: 18, pal: ['#3b3b4a', '#c9c9d6'] },
        { n: 'Chestnut', w: 18, pal: ['#8a4d2a', '#e0a070'] },
        { n: 'Copper', w: 12, pal: ['#d0612b', '#ffb070'] },
        { n: 'Straw', w: 12, pal: ['#e8c45a', '#fff0b0'] },
        { n: 'Snow', w: 10, pal: ['#e4e6ee', '#ffffff'] },
        { n: 'Teal', w: 6, pal: ['#2bb3a3', '#8af0e0'] },
        { n: 'Violet', w: 6, pal: ['#9a5cff', '#d8b8ff'] },
      ],
    },
    {
      id: 'beard', label: 'Facial hair',
      options: [
        { n: 'None', w: 52 },
        { n: 'Stubble', w: 12, fh: 1 },
        { n: 'Moustache', w: 10, fh: 2 },
        { n: 'Goatee', w: 8, fh: 3 },
        { n: 'Full beard', w: 10, fh: 4 },
        { n: 'Sideburns', w: 6, fh: 5 },
      ],
    },
    {
      id: 'glasses', label: 'Glasses',
      options: [
        { n: 'None', w: 80 },
        { n: 'Round', w: 12, g: 1 },
        { n: 'Square', w: 12, g: 2 },
        { n: 'Shades', w: 10, g: 3 },
        { n: 'Visor', w: 6, g: 4 },
        { n: 'Monocle', w: 6, g: 5 },
      ],
    },
    {
      id: 'hat', label: 'Headwear',
      options: [
        { n: 'None', w: 54 },
        { n: 'Beanie', w: 10, hw: 1 },
        { n: 'Cap', w: 8, hw: 2 },
        { n: 'Beret', w: 6, hw: 3 },
        { n: 'Headphones', w: 8, hw: 4 },
        { n: 'Hood', w: 8, hw: 5 },
        { n: 'Flower', w: 4, hw: 6 },
      ],
    },
    {
      id: 'jewel', label: 'Earrings & neck',
      options: [
        { n: 'None', w: 46 },
        { n: 'Studs', w: 14, j: 1 },
        { n: 'Hoops', w: 12, j: 2 },
        { n: 'Chain', w: 10, j: 3 },
        { n: 'Pearls', w: 8, j: 4 },
        { n: 'Bolt', w: 6, j: 5 },
      ],
    },
    {
      id: 'top', label: 'Clothing',
      // collar code + cloth ink (light, dark)
      options: [
        { n: 'Crew', w: 16, k: 1, pal: ['#6f8fd8', '#2a3a70'] },
        { n: 'V-neck', w: 14, k: 2, pal: ['#e0605a', '#6a1f1c'] },
        { n: 'Turtleneck', w: 12, k: 3, pal: ['#e6cf86', '#6a5a24'] },
        { n: 'Collar', w: 12, k: 4, pal: ['#f2f2f2', '#7a8090'] },
        { n: 'Hoodie', w: 12, k: 5, pal: ['#9aa0ab', '#3c4048'] },
        { n: 'Jacket', w: 10, k: 6, pal: ['#76a06a', '#2a4424'] },
        { n: 'Stripes', w: 10, k: 7, pal: ['#f4f4f4', '#3a3a4a'] },
        { n: 'Overalls', w: 8, k: 8, pal: ['#5b8bd0', '#20365e'] },
      ],
    },
  ];

  const clashes = [
    { if: ['hat', ['Hood', 'Beanie', 'Cap', 'Beret']], set: ['hair', 'Crop'], from: ['Afro', 'Bun', 'Mohawk', 'Pigtails'] },
    { if: ['hat', ['Hood']], set: ['top', 'Hoodie'], from: ['Turtleneck', 'Collar', 'Jacket', 'Stripes', 'Overalls'] },
    { if: ['top', ['Turtleneck']], set: ['jewel', 'Studs'], from: ['Chain', 'Pearls'] },
    { if: ['glasses', ['Shades', 'Visor']], set: ['eyes', 'Round'], from: ['Wink', 'Starry'] },
    { if: ['beard', ['Full beard', 'Moustache']], set: ['mouth', 'Calm'], from: ['Lipstick', 'Pout'] },
  ];

  // ---------- composition ----------
  // dot layers (z order; ink per layer)
  const L = { BG: 1, BACKHAIR: 2, BODY: 3, NECK: 4, EAR: 5, HEAD: 6, BEARD: 7, HAIR: 8, HAT: 9, FEAT: 10, ACC: 11 };

  function compose(t, hex, { makeGrid, words }) {
    const light = !!t.scheme.light;
    // inks: 0 paper, 1 backdrop, 2 accent, 3 skin, 4 skin shade, 5 hair, 6 hair hi, 7 cloth, 8 cloth dark
    const pal = [t.scheme.pal[0], t.scheme.pal[1], t.scheme.pal[2], t.skin.pal[0], t.skin.pal[1], t.hairc.pal[0], t.hairc.pal[1], t.top.pal[0], t.top.pal[1]];
    if (light) {
      // on light paper the "shade" inks carry the drawing
      pal[3] = t.skin.pal[1]; pal[5] = t.hairc.pal[0] === '#e4e6ee' ? '#8a8fa0' : t.hairc.pal[0]; pal[7] = t.top.pal[1];
    }
    const N = DX * DY;
    const tone = new Float32Array(N);
    const layer = new Uint8Array(N);
    const ink = new Uint8Array(N);
    const scr = new Array(N).fill('bayer');
    const force = new Int8Array(N).fill(-1);

    const [fa, fb, fn] = t.face.f;
    const a = fa / 10, b = fb / 10, n = fn / 10;
    const cx = 42, cy = 40;
    const tt = t.turn.tt;
    const fx = cx + tt * a * 0.24; // feature centre line
    const jawX = cx + tt * a * 0.1;
    // lamp: always from the side the face turns toward (front: upper left)
    const lx = tt === 0 ? -0.55 : tt * 0.6, ly = -0.45, lz = 0.7;
    const shade = (nx, ny, nz) => clamp(0.18 + 0.95 * Math.max(0, nx * lx + ny * ly + nz * lz), 0, 1);
    const post = (v) => (v > 0.72 ? 0.78 : v > 0.45 ? 0.5 : v > 0.25 ? 0.3 : 0.16); // poster steps
    const sph = (x, y, ox, oy, ra, rb) => {
      const dx = (x - ox) / ra, dy = (y - oy) / rb;
      const r = Math.min(1, dx * dx + dy * dy);
      return post(shade(dx, dy, Math.sqrt(1 - r)));
    };
    const paint = (i, ly2, v, ik, s) => { layer[i] = ly2; tone[i] = v; ink[i] = ik; scr[i] = s || 'bayer'; force[i] = -1; };

    const hs = t.hair.h, hw = t.hat.hw || 0;
    const eyeY = cy - 2;
    const mouthY = cy + Math.round(b * 0.52);
    const headIn = (x, y) => (y < cy ? ell(x, y, cx, cy, a, b) : se(x, y, jawX, cy, a, b, n)) <= 1;
    const bodyTop = Math.min(cy + b + 9, 80);
    const words16 = words(hex);

    for (let y = 0; y < DY; y++) {
      for (let x = 0; x < DX; x++) {
        const i = y * DX + x;
        // backdrop
        let v = 0;
        const bg = t.bg.bg;
        if (bg === 1) v = 0.32;
        if (bg === 2) v = Math.sin(Math.atan2(y - cy, x - cx) * 9) > 0.3 ? 0.4 : 0;
        if (bg === 3) v = Math.floor(Math.hypot(x - cx, y - cy) / 4) % 2 ? 0.45 : 0;
        if (bg === 4) v = Math.floor((x + y) / 5) % 2 ? 0.4 : 0;
        if (bg === 5) v = (Math.floor(x / 8) + Math.floor(y / 8)) % 2 ? 0.35 : 0.08;
        if (bg === 6) v = 0.6 * clamp(1 - y / DY, 0, 1);
        if (bg === 7) v = ((x * 7919 + y * 104729 + words16[15]) % 53) < 2 ? 1 : 0;
        paint(i, L.BG, v, 1, bg === 1 || bg === 3 ? 'cluster' : 'bayer');

        // hood back / headphones band behind
        if (hw === 5 && ell(x, y, cx, cy - 2, a * 1.45, b * 1.3) <= 1 && y < bodyTop + 6) paint(i, L.BACKHAIR, sph(x, y, cx, cy - 2, a * 1.45, b * 1.3) * 0.9, 7, 'rows');
        // back hair
        let bh = false;
        if (hs === 3) bh = y > cy - b * 0.5 && y < cy + b * 1.35 && Math.abs(x - cx) < a * 1.3 && ell(x, y, cx, cy, a * 1.3, b * 1.6) <= 1;
        if (hs === 4) bh = ell(x, y, cx, cy - b * 0.3, a * 1.7, b * 1.25) <= 1;
        if (hs === 5) bh = ell(x, y, cx, cy - b * 1.12, a * 0.45, b * 0.32) <= 1;
        if (hs === 7) bh = y > cy - b * 0.6 && y < cy + b * 0.65 && ell(x, y, cx, cy, a * 1.28, b * 1.18) <= 1;
        if (hs === 9) for (const s of [-1, 1]) if (ell(x, y, cx + s * a * 1.25, cy + b * 0.25, a * 0.3, b * 0.6) <= 1) bh = true;
        if (bh) paint(i, L.BACKHAIR, sph(x, y, cx, cy - b * 0.2, a * 1.6, b * 1.4), 5, 'diag');
        // body
        if (y > bodyTop - 8 && se(x, y, cx, DY + 14, 40, DY + 14 - bodyTop, 2.5) <= 1) {
          const dx = (x - cx) / 40, dy = (y - (DY + 14)) / (DY + 14 - bodyTop);
          let v2 = post(shade(dx, dy * 0.6, Math.sqrt(Math.max(0, 1 - dx * dx - 0.36 * dy * dy))));
          let ik = 7, s = 'rows';
          const ax = Math.abs(x - cx), dyb = y - bodyTop;
          const k = t.top.k;
          if (k === 2 && dyb < 14 - ax * 1.1) { ik = 3; s = 'bayer'; v2 = 0.3; }
          if (k === 4 && ax < 9 && dyb < 6 - Math.abs(ax - 4.5)) { v2 = 0.95; s = 'bayer'; }
          if (k === 6 && Math.abs(ax - (11 - dyb * 0.3)) < 1.5) v2 = 0;
          if (k === 6 && ax < 4 && dyb < 16) { ik = 3; v2 = 0.4; s = 'bayer'; }
          if (k === 7 && Math.floor(dyb / 3) % 2) v2 = 0.08;
          if (k === 8 && ax > 7 && ax < 10) v2 = 0.9;
          if (k === 8 && ax < 7 && dyb > 9) v2 = Math.max(v2, 0.5);
          paint(i, L.BODY, v2, ik, s);
        }
        // neck
        if (Math.abs(x - cx) < a * 0.45 && y > cy + b * 0.5 && y < bodyTop + 1) {
          if (t.top.k === 3 && y > cy + b - 2) paint(i, L.NECK, post(0.55 - 0.3 * Math.sign(x - cx) * lx), 7, 'rows');
          else paint(i, L.NECK, clamp((y - cy - b) / 10, 0, 1) * 0.3 + 0.14, 3);
        }
        // ears
        for (const s of [-1, 1]) {
          if (tt !== 0 && s === tt) continue; // the far ear hides behind the head
          const ex = tt === 0 ? cx + s * a : cx + s * a * 0.88;
          if (ell(x, y, ex, eyeY + 4, 3, 5) <= 1) paint(i, L.EAR, sph(x, y, ex, eyeY + 4, 3, 5), 3);
        }
        // head
        if (headIn(x, y)) {
          const dx = (x - cx) / a, dy = (y - cy) / b;
          const r = Math.min(1, dx * dx + dy * dy);
          let v2 = post(shade(dx - tt * 0.25, dy * 0.8, Math.sqrt(1 - r)));
          // cheek shadow under the cheekbone on the shade side
          paint(i, L.HEAD, v2, 3);
          const fh = t.beard.fh || 0;
          const ndx = x - fx;
          if (fh === 1 && y > cy + b * 0.15 && !(Math.abs(ndx) < 7 && Math.abs(y - mouthY) < 3)) paint(i, L.BEARD, 0.28, 5, 'diag');
          if (fh === 2 && Math.abs(ndx) < 7 && y >= mouthY - 4 && y <= mouthY - 2) paint(i, L.BEARD, 0.9, 5, 'diag');
          if (fh === 3 && Math.abs(ndx) < 5 && y > mouthY + 2) paint(i, L.BEARD, 0.75, 5, 'diag');
          if (fh === 4 && y > eyeY + 7 && !(Math.abs(ndx) < 6 && y > mouthY - 2 && y < mouthY + 3)) paint(i, L.BEARD, sph(x, y, cx, cy, a, b) + 0.1, 5, 'diag');
          if (fh === 5 && Math.abs(x - cx) > a * 0.72 && y > eyeY - 2 && y < mouthY) paint(i, L.BEARD, 0.7, 5, 'diag');
        }
        if (t.beard.fh === 4 && y > cy + b - 2 && y < cy + b + 5 && Math.abs(x - jawX) < a * 0.65 - (y - cy - b)) paint(i, L.BEARD, 0.6, 5, 'diag');
        // front hair (cap)
        if (hs > 0 && hs !== 4) {
          let hl = cy - b * (hs === 8 ? 0.55 : 0.4);
          if (hs === 2) hl += (x - cx) * (tt >= 0 ? -0.35 : 0.35) + 2;
          if (hs === 7) hl = cy - b * 0.32 + (Math.abs(x - cx) > a * 0.75 ? b : 0);
          if (y < hl && ell(x, y, cx, cy - 1, a * 1.1, b * 1.06) <= 1) {
            if (hs === 6 && Math.abs(x - cx) > a * 0.2) paint(i, L.HAIR, 0.12, 5, 'bayer');
            else paint(i, L.HAIR, hs === 8 ? 0.3 : sph(x, y, cx, cy - 1, a * 1.1, b * 1.06), 5, 'diag');
          }
          if (hs === 7 && ell(x, y, cx, cy, a * 1.18, b * 1.12) <= 1 && Math.abs(x - cx) > a * 0.8 && y < cy + b * 0.6) paint(i, L.HAIR, sph(x, y, cx, cy, a * 1.18, b * 1.12), 5, 'diag');
        }
        if (hs === 6 && Math.abs(x - cx) < a * 0.22 && y > cy - b * 1.45 && y < cy - b * 0.4) paint(i, L.HAIR, sph(x, y, cx, cy - b, a * 0.3, b * 0.6), 5, 'diag');
        if (hs === 5 && ell(x, y, cx, cy - b * 1.12, a * 0.45, b * 0.32) <= 1) paint(i, L.HAIR, sph(x, y, cx, cy - b * 1.12, a * 0.45, b * 0.32), 5, 'diag');
        // headwear
        if (hw === 1 && ell(x, y, cx, cy - 2, a * 1.14, b * 1.1) <= 1 && y < cy - b * 0.38) {
          const band = y > cy - b * 0.62;
          paint(i, L.HAT, band ? (x % 2 ? 0.85 : 0.1) : sph(x, y, cx, cy - 2, a * 1.14, b * 1.1), 7, band ? 'bayer' : 'rows');
        }
        if (hw === 1 && ell(x, y, cx, cy - b * 1.17, 3.5, 2.5) <= 1) paint(i, L.HAT, 0.9, 2);
        if (hw === 2) {
          if (ell(x, y, cx, cy - 3, a * 1.1, b * 1.02) <= 1 && y < cy - b * 0.45) paint(i, L.HAT, sph(x, y, cx, cy - 3, a * 1.1, b * 1.02), 2, 'rows');
          const dir = tt === 0 ? 1 : tt;
          if (y >= Math.round(cy - b * 0.5) && y < cy - b * 0.5 + 2 && (x - cx) * dir > -a * 1.05 && (x - cx) * dir < a * 1.9) paint(i, L.HAT, 0.95, 2);
        }
        if (hw === 3 && ell(x, y, cx + 4, cy - b * 0.68, a * 1.25, b * 0.36) <= 1 && y < cy - b * 0.48) paint(i, L.HAT, sph(x, y, cx + 4, cy - b * 0.68, a * 1.25, b * 0.36), 2, 'bayer');
        if (hw === 3 && ell(x, y, cx + 4, cy - b * 1.05, 1.5, 2) <= 1) paint(i, L.HAT, 0.95, 2);
        if (hw === 4) {
          const d = ell(x, y, cx, cy - 2, a * 1.18, b * 1.12);
          if (d <= 1 && d >= 0.82 && y < cy - 2) paint(i, L.HAT, 0.9, 2);
          for (const s of [-1, 1]) if (ell(x, y, cx + s * a * 1.08, eyeY + 4, 3.5, 6) <= 1) paint(i, L.HAT, 0.95, 2);
        }
        if (hw === 5) {
          const d1 = ell(x, y, cx, cy - 2, a * 1.45, b * 1.3);
          if (d1 <= 1 && ell(x, y, cx, cy + 1, a * 1.08, b * 1.05) > 1 && y < cy + b * 0.75) paint(i, L.HAT, sph(x, y, cx, cy - 2, a * 1.45, b * 1.3), 7, 'rows');
        }
        if (hw === 6) for (const [ox, oy] of [[-0.7, -0.75], [-0.35, -0.95], [0.1, -1.02]]) {
          const px = cx + ox * a, py = cy + oy * b;
          const d = ell(x, y, px, py, 3, 3);
          if (d <= 1) paint(i, L.HAT, d < 0.25 ? 0.95 : 0.7, d < 0.25 ? 6 : 2);
        }
      }
    }

    // gutters: a dot of a front layer next to a lower layer is switched off,
    // so every shape gets a crisp one-dot outline
    const gutter = new Uint8Array(N);
    for (let y = 0; y < DY; y++) for (let x = 0; x < DX; x++) {
      const i = y * DX + x;
      if (layer[i] <= L.BACKHAIR && layer[i] !== L.BACKHAIR) continue;
      const me = layer[i];
      if (me === L.BEARD || me === L.EAR) continue;
      for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const xx = x + ox, yy = y + oy;
        if (xx < 0 || yy < 0 || xx >= DX || yy >= DY) continue;
        const o = layer[yy * DX + xx];
        if (o < me && !(me === L.HEAD && o === L.EAR) && !(me === L.HEAD && o === L.NECK)) { gutter[i] = 1; break; }
      }
    }
    for (let i = 0; i < N; i++) if (gutter[i]) force[i] = 0;

    // ---------- stamps (features) ----------
    const stamp = (s, x0, y0, ik, sx) => {
      // sx: horizontal scale (far eye is narrower), mirrored if negative
      const w = s.length ? s[0].length : 0;
      const ww = Math.max(1, Math.round(w * Math.abs(sx || 1)));
      for (let r = 0; r < s.length; r++) for (let k = 0; k < ww; k++) {
        let src = Math.min(w - 1, Math.floor(k / Math.abs(sx || 1)));
        if ((sx || 1) < 0) src = w - 1 - src;
        const ch = s[r][src];
        if (ch === '.') continue;
        const x = Math.round(x0 - ww / 2) + k, y = y0 + r;
        if (x < 0 || y < 0 || x >= DX || y >= DY) continue;
        const i = y * DX + x;
        if (ch === '#') { force[i] = 1; ink[i] = ik; layer[i] = L.FEAT; }
        else force[i] = 0;
      }
    };
    const featInk = light ? 2 : 2;
    const dark = light ? 4 : 4; // skin shade ink for nose/mouth lines on dark paper reads too dim, so features use accent or shade
    const eyeSep = a * 0.43;
    const lEx = fx - eyeSep * (1 + 0.12 * tt), rEx = fx + eyeSep * (1 - 0.12 * tt);
    const lS = tt > 0 ? 0.72 : 1, rS = tt < 0 ? 0.72 : 1;
    const eS = t.eyes.s;
    const eH = eS.length;
    const eY = eyeY - Math.floor(eH / 2);
    stamp(eS, lEx, eY, featInk, lS);
    if (t.eyes.wink) stamp(['        ', '########', '        '], rEx, eyeY - 1, featInk, rS);
    else stamp(eS, rEx, eY, featInk, -rS);
    if (t.brows.s.length) {
      const by = eY - t.brows.s.length - 1;
      stamp(t.brows.s, lEx, by, 5, lS);
      stamp(t.brows.s, rEx, by, 5, -rS);
    }
    // nose: drawn for a right turn, mirrored for left; front uses the light side
    const nDir = tt === 0 ? (lx < 0 ? 1 : -1) : tt;
    const nS = t.nose.s;
    stamp(nS, fx + nDir * (tt === 0 ? 1 : 2), mouthY - nS.length - 3, light ? 4 : 2, nDir);
    const mS = t.mouth.s;
    stamp(mS, fx, mouthY - Math.floor(mS.length / 2), t.mouth.ink || 2, tt === 0 ? 1 : tt * 0.85);

    // glasses
    const g = t.glasses.g || 0;
    if (g) {
      const ring = (ex, sc, square) => {
        const rw = 6 * sc, rh = 4.2;
        for (let y = Math.floor(eyeY - rh - 1); y <= eyeY + rh + 1; y++) for (let x = Math.floor(ex - rw - 1); x <= ex + rw + 1; x++) {
          if (x < 0 || x >= DX) continue;
          const d = square ? Math.max(Math.abs((x - ex) / rw), Math.abs((y - eyeY) / rh)) : Math.sqrt(ell(x, y, ex, eyeY, rw, rh));
          const i = y * DX + x;
          if (d <= 1 && d > 0.78) { force[i] = 1; ink[i] = 2; layer[i] = L.ACC; }
          else if (g === 3 && d <= 0.78) { force[i] = (x + y) % 2 ? 1 : 0; ink[i] = 2; layer[i] = L.ACC; }
          else if (d <= 1.15 && d > 1) force[i] = 0;
        }
      };
      if (g === 1 || g === 3) { ring(lEx, lS, false); ring(rEx, rS, false); }
      if (g === 2) { ring(lEx, lS, true); ring(rEx, rS, true); }
      if (g === 5) ring(rEx, rS, false);
      if (g <= 3) for (let x = Math.round(lEx + 6 * lS); x <= Math.round(rEx - 6 * rS); x++) { const i = (eyeY - 1) * DX + x; force[i] = 1; ink[i] = 2; }
      if (g === 4) for (let y = eyeY - 3; y <= eyeY + 2; y++) for (let x = Math.round(cx - a * 1.02); x <= Math.round(cx + a * 1.02); x++) {
        const i = y * DX + x;
        force[i] = y === eyeY - 3 || y === eyeY + 2 ? 0 : (y === eyeY ? 1 : ((x + y) % 2 ? 1 : 0));
        ink[i] = 2; layer[i] = L.ACC;
      }
    }
    // jewellery
    const j = t.jewel.j || 0;
    const earX = (s) => (tt === 0 ? cx + s * a : cx + s * a * 0.88);
    const ears = tt === 0 ? [-1, 1] : [-tt];
    if (j === 1) for (const s of ears) stamp(['##', '##'], earX(s), eyeY + 9, 2);
    if (j === 2) for (const s of ears) stamp([' ## ', '#  #', '#  #', ' ## '], earX(s), eyeY + 9, 2);
    if (j === 5) for (const s of ears) stamp(['  #', ' # ', '###', ' # ', '#  '], earX(s), eyeY + 9, 2);
    if (j === 3 || j === 4) {
      for (let k = -12; k <= 12; k++) {
        const x = Math.round(cx + k), y = Math.round(bodyTop - 1 + (k * k) / 22);
        if ((j === 4 && k % 2) || y >= DY) continue;
        const i = y * DX + x;
        force[i] = 1; ink[i] = 2; layer[i] = L.ACC;
        if (j === 4 && y + 1 < DY) { force[i + DX] = 1; ink[i + DX] = 2; }
      }
    }

    // ---------- dots -> braille cells ----------
    const G = makeGrid(COLS, ROWS);
    const SCR = SCREENS;
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      let bits = 0;
      const votes = {};
      let best = -1, bestInk = 1;
      for (const [dx, dy, bit] of BIT) {
        const x = c * 2 + dx, y = r * 4 + dy;
        const i = y * DX + x;
        let on;
        if (force[i] === 1) on = true;
        else if (force[i] === 0) on = false;
        else {
          let v = tone[i];
          // light paper: dots mean shadow, so figure tones flip; backdrop calms down
          if (light) v = layer[i] === L.BG ? v * 0.4 : 1.08 - v * 0.95;
          on = v > SCR[scr[i]](x, y);
        }
        if (!on) continue;
        bits |= 1 << bit;
        // the cell takes the ink of its front-most lit dot
        if (layer[i] > best) { best = layer[i]; bestInk = ink[i]; }
      }
      if (bits) G.put(c, r, String.fromCharCode(0x2800 + bits), bestInk);
    }
    return { grid: G, pal };
  }

  const sample = [];
  for (let v = 0; v < 256; v += 1) sample.push(String.fromCharCode(0x2800 + v));
  return {
    name: 'Stipple',
    tagline: 'braille-dot hybrid',
    idea:
      'A small painted portrait is pushed through the 256 braille patterns, so the face is built from dots on a lattice: skin is stippled with an ordered dither, hair with diagonal line screens, clothes with row screens, and a one-dot gutter outlines every shape. Faces can turn three-quarter left or right, and each braille cell carries one ink, which gives the colour its mosaic edge.',
    font: { w: 6, h: 12, fn: brailleBits, count: 256, sample, textSize: 12 },
    glyphNote: 'all 256 braille patterns U+2800-28FF, bitmaps computed from the 8 dot bits (no font table)',
    glyphList: 'glyph set: every braille pattern U+2800 to U+28FF (sheet above shows all 256)',
    fontNote: 'computed, 0 B',
    colourNote: '9 per portrait (paper, backdrop, accent, skin + shade, hair + highlight, cloth + dark); 7 screens x 3 + 6 x 2 + 7 x 2 + 8 x 2 = 63 colours',
    renderNote: 'per dot (84 x 100): solids + poster-step lighting, per-material screen threshold, 1-dot gutters, dot-string stamps for features; per cell: pack 8 bits, ink of the front-most lit dot',
    cols: COLS, rows: ROWS,
    sheetPal: ['#0a0f0c', '#b6ff6a'],
    slots, clashes, compose,
  };
})());
