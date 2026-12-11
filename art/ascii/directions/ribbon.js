// Direction A: Ribbon
// Typewriter line portraits. Every face is drawn the way people drew faces
// on office typewriters: outlines from / \ | _ ( ) and friends, two ribbon
// inks (main + accent) on one paper colour.
//
// Grid 32 x 26 cells, cell 6 x 8 px (glyph 5 x 7 + 1 px gap) -> 192 x 208 px.
//
// Sprite format: { r, c, p: [rows], m, k, a }
//   r, c  top-left cell; with a: 'chin' the row is relative to the face's chin
//   p     rows of glyphs; ' ' is transparent, '$' writes an opaque blank
//   m: 1  rows are the LEFT part only; the right part is the mirror image
//         around the vertical centre line (col c <-> 31 - c, / <-> \ ...)
//   k     ink: 1 = main ribbon, 2 = accent ribbon (default 1)
ASCII.register('ribbon', (() => {
  const COLS = 32, ROWS = 26;

  // 5x7 typewriter face. '#' = ink. Slightly heavy strokes so lines survive
  // a downscale to thumbnail size.
  const glyphs = {
    '!': '..#..|..#..|..#..|..#..|..#..|.....|..#..',
    '"': '.#.#.|.#.#.|.#.#.|.....|.....|.....|.....',
    '#': '.#.#.|.#.#.|#####|.#.#.|#####|.#.#.|.#.#.',
    '%': '##..#|##..#|...#.|..#..|.#...|#..##|#..##',
    '&': '.##..|#..#.|#.#..|.#...|#.#.#|#..#.|.##.#',
    "'": '..#..|..#..|..#..|.....|.....|.....|.....',
    '(': '...#.|..#..|.#...|.#...|.#...|..#..|...#.',
    ')': '.#...|..#..|...#.|...#.|...#.|..#..|.#...',
    '*': '.....|..#..|#.#.#|.###.|#.#.#|..#..|.....',
    '+': '.....|..#..|..#..|#####|..#..|..#..|.....',
    ',': '.....|.....|.....|.....|.##..|..#..|.#...',
    '-': '.....|.....|.....|#####|.....|.....|.....',
    '.': '.....|.....|.....|.....|.....|.##..|.##..',
    '/': '....#|....#|...#.|..#..|.#...|#....|#....',
    ':': '.....|.##..|.##..|.....|.##..|.##..|.....',
    ';': '.....|.##..|.##..|.....|.##..|..#..|.#...',
    '<': '...#.|..#..|.#...|#....|.#...|..#..|...#.',
    '=': '.....|.....|#####|.....|#####|.....|.....',
    '>': '.#...|..#..|...#.|....#|...#.|..#..|.#...',
    '@': '.###.|#...#|#.###|#.#.#|#.###|#....|.###.',
    '[': '.###.|.#...|.#...|.#...|.#...|.#...|.###.',
    '\\': '#....|#....|.#...|..#..|...#.|....#|....#',
    ']': '.###.|...#.|...#.|...#.|...#.|...#.|.###.',
    '^': '..#..|.#.#.|#...#|.....|.....|.....|.....',
    '_': '.....|.....|.....|.....|.....|.....|#####',
    '`': '.#...|..#..|...#.|.....|.....|.....|.....',
    '{': '...##|..#..|..#..|.#...|..#..|..#..|...##',
    '|': '..#..|..#..|..#..|..#..|..#..|..#..|..#..',
    '}': '##...|..#..|..#..|...#.|..#..|..#..|##...',
    '~': '.....|.....|.#...|#.#.#|...#.|.....|.....',
    '0': '.###.|#...#|#..##|#.#.#|##..#|#...#|.###.',
    '8': '.###.|#...#|#...#|.###.|#...#|#...#|.###.',
    'O': '.###.|#...#|#...#|#...#|#...#|#...#|.###.',
    'o': '.....|.....|.###.|#...#|#...#|#...#|.###.',
    'u': '.....|.....|#...#|#...#|#...#|#..##|.##.#',
    'v': '.....|.....|#...#|#...#|#...#|.#.#.|..#..',
    'V': '#...#|#...#|#...#|#...#|.#.#.|.#.#.|..#..',
    'w': '.....|.....|#...#|#...#|#.#.#|#.#.#|.#.#.',
    'x': '.....|.....|#...#|.#.#.|..#..|.#.#.|#...#',
    'c': '.....|.....|.###.|#....|#....|#...#|.###.',
    'U': '#...#|#...#|#...#|#...#|#...#|#...#|.###.',
    'T': '#####|..#..|..#..|..#..|..#..|..#..|..#..',
    'Y': '#...#|#...#|.#.#.|..#..|..#..|..#..|..#..',
    'X': '#...#|#...#|.#.#.|..#..|.#.#.|#...#|#...#',
    'H': '#...#|#...#|#...#|#####|#...#|#...#|#...#',
    'm': '.....|.....|##.#.|#.#.#|#.#.#|#.#.#|#.#.#',
    'n': '.....|.....|#.##.|##..#|#...#|#...#|#...#',
    'e': '.....|.....|.###.|#...#|#####|#....|.###.',
    'a': '.....|.....|.###.|....#|.####|#...#|.####',
    's': '.....|.....|.####|#....|.###.|....#|####.',
    't': '.#...|.#...|####.|.#...|.#...|.#..#|..##.',
    'r': '.....|.....|#.##.|##..#|#....|#....|#....',
    'i': '..#..|.....|.##..|..#..|..#..|..#..|.###.',
    'l': '.##..|..#..|..#..|..#..|..#..|..#..|.###.',
    'y': '.....|.....|#...#|#...#|.####|....#|.###.',
    'h': '#....|#....|#.##.|##..#|#...#|#...#|#...#',
    'd': '....#|....#|.##.#|#..##|#...#|#...#|.####',
    'b': '#....|#....|#.##.|##..#|#...#|#...#|####.',
    'g': '.....|.....|.####|#...#|.####|....#|.###.',
    'p': '.....|.....|####.|#...#|####.|#....|#....',
    'k': '#....|#....|#..#.|#.#..|##...|#.#..|#..#.',
  };

  const MIR = { '/': '\\', '\\': '/', '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<', '`': "'", "'": '`', b: 'd', d: 'b', p: 'q' };

  // shorthand: mirrored sprite rows
  const M = (r, c, p, k, a) => ({ r, c, p, m: 1, k: k || 1, a });
  const S = (r, c, p, k, a) => ({ r, c, p, m: 0, k: k || 1, a });
  // ears: column relative to the face side, mirrored
  const E = (r, c, p) => ({ r, c, p, m: 1, k: 1, ac: 'side', rel: 1 });
  // hair / hats: row relative to the head top, drawn for side col 7 and
  // shifted with the face width
  const H = (r, p, k) => ({ r, c: 0, p, m: 1, k: k || 1, a: 'top', ac: 'side' });

  const slots = [
    {
      id: 'scheme', label: 'Paper & ribbon',
      options: [
        { n: 'Office', w: 24, pal: ['#f1e9d6', '#1f1c1a', '#c63a2c'] },
        { n: 'Carbon copy', w: 16, pal: ['#eef0f4', '#33358f', '#33358f'] },
        { n: 'Manila', w: 14, pal: ['#e4c98f', '#3d2717', '#2e6a4c'] },
        { n: 'Greenbar', w: 12, pal: ['#dcebd6', '#1d3626', '#b8462e'] },
        { n: 'Blueprint', w: 10, pal: ['#1d3a6e', '#e9eef8', '#ffcf4d'] },
        { n: 'Night shift', w: 10, pal: ['#151413', '#ece5d3', '#ff6b3d'] },
        { n: 'Pink slip', w: 10, pal: ['#f5d3d6', '#3b1e2a', '#d0305a'] },
        { n: 'Telex', w: 6, pal: ['#f4e04d', '#1a1a1a', '#1a1a1a'] },
      ],
    },
    {
      id: 'bg', label: 'Background',
      options: [
        { n: 'None', w: 22 },
        { n: 'Dots', w: 12, tile: ['.   ', '    ', '  . ', '    '], k: 1 },
        { n: 'Rain', w: 10, tile: ['/     ', '   /  ', '      '], k: 2 },
        { n: 'Grid', w: 10, tile: ['+   ', '    '], k: 1 },
        { n: 'Waves', w: 10, tile: ['~   ', '    ', '  ~ ', '    '], k: 2 },
        { n: 'Ruled', w: 10, tile: ['------', '      '], k: 2 },
        { n: 'Hatch', w: 8, tile: ['\\ ', ' \\'], k: 1 },
        { n: 'Stars', w: 8, tile: ['*       ', '     .  ', '  .     ', '      * ', ' .      ', '    .   '], k: 2 },
        { n: 'Tickets', w: 6, tile: ['[==]', '    '], k: 2 },
      ],
    },
    {
      id: 'face', label: 'Face',
      options: [
        {
          n: 'Oval', w: 20, top: 3, chin: 16, side: 7,
          l: M(3, 0, [
            '           _.---',
            '        .-`     ',
            '       /        ',
            '       |        ',
            '       |        ',
            '       |        ',
            '       |        ',
            '       |        ',
            '       |        ',
            '       |        ',
            '        \\       ',
            '         \\      ',
            '          `.    ',
            '            `-._',
          ]),
        },
        {
          n: 'Round', w: 16, top: 3, chin: 15, side: 6,
          l: M(3, 0, [
            '          _.----',
            '       .-`      ',
            '      /         ',
            '      |         ',
            '      |         ',
            '      |         ',
            '      |         ',
            '      |         ',
            '      |         ',
            '       \\        ',
            '        `.      ',
            '          `-.   ',
            '             `--',
          ]),
        },
        {
          n: 'Square', w: 14, top: 3, chin: 16, side: 7,
          l: M(3, 0, [
            '         _______',
            '       .`       ',
            '       |        ',
            '       |        ',
            '       |        ',
            '       |        ',
            '       |        ',
            '       |        ',
            '       |        ',
            '       |        ',
            '       |        ',
            '        \\       ',
            '         \\      ',
            '          |_____',
          ]),
        },
        {
          n: 'Long', w: 12, top: 2, chin: 17, side: 8,
          l: M(2, 0, [
            '           _.---',
            '         .`     ',
            '        /       ',
            '        |       ',
            '        |       ',
            '        |       ',
            '        |       ',
            '        |       ',
            '        |       ',
            '        |       ',
            '        |       ',
            '        |       ',
            '         \\      ',
            '          \\     ',
            '           `.   ',
            '             `-.',
          ]),
        },
        {
          n: 'Heart', w: 12, top: 3, chin: 16, side: 6,
          l: M(3, 0, [
            '          _.----',
            '       .-`      ',
            '      /         ',
            '      |         ',
            '      |         ',
            '      |         ',
            '      |         ',
            '      |         ',
            '       \\        ',
            '        \\       ',
            '         `.     ',
            '           `.   ',
            '             `. ',
            '               \\',
          ]),
        },
        {
          n: 'Jowly', w: 10, top: 3, chin: 16, side: 7,
          l: M(3, 0, [
            '           _.---',
            '        .-`     ',
            '       /        ',
            '       |        ',
            '       |        ',
            '       |        ',
            '       |        ',
            '       |        ',
            '      (         ',
            '      (         ',
            '       \\        ',
            '        `.      ',
            '          `-..__',
            '             `-.',
          ]),
        },
        {
          n: 'Gaunt', w: 10, top: 3, chin: 16, side: 7,
          l: M(3, 0, [
            '           _.---',
            '        .-`     ',
            '       /        ',
            '       |        ',
            '       |        ',
            '       |        ',
            '       |        ',
            '        \\  (    ',
            '        |       ',
            '        |       ',
            '        |       ',
            '         \\      ',
            '          \\     ',
            '           `.__.',
          ]),
        },
      ],
    },
    {
      id: 'ears', label: 'Ears',
      options: [
        { n: 'Round', w: 30, l: E(9, -3, ['  ,', ' ( ', '  `']) },
        { n: 'Big', w: 16, l: E(8, -4, ['  .', ' / ', '(  ', ' \\ ', '  `']) },
        { n: 'Pointed', w: 10, l: E(7, -4, ['\\  ', ' \\ ', '  (', '  `']) },
        { n: 'Small', w: 18, l: E(9, -3, ['  (', '  `']) },
        { n: 'None', w: 8 },
      ],
    },
    {
      id: 'brows', label: 'Brows',
      options: [
        { n: 'Straight', w: 18, l: M(8, 10, ['---']) },
        { n: 'Arched', w: 16, l: M(8, 10, [',-.']) },
        { n: 'Stern', w: 14, l: M(8, 10, ['~-_']) },
        { n: 'Worried', w: 12, l: M(8, 10, ['_-~']) },
        { n: 'Heavy', w: 12, l: M(8, 10, ['===']) },
        { n: 'Raised', w: 8, l: S(7, 10, ['.-.     ___']) },
        { n: 'Unibrow', w: 6, l: S(8, 10, ['~~~~~~~~~~~~']) },
        { n: 'None', w: 6 },
      ],
    },
    {
      id: 'eyes', label: 'Eyes',
      options: [
        { n: 'Open', w: 18, l: M(9, 10, ['(o)']) },
        { n: 'Beads', w: 14, l: M(9, 10, [' o ']) },
        { n: 'Wide', w: 12, l: M(9, 10, ['(O)']) },
        { n: 'Almond', w: 12, l: M(9, 10, ['<o>']) },
        { n: 'Glee', w: 10, l: M(9, 10, [' ^ ']) },
        { n: 'Sideways', w: 10, l: S(9, 10, ['( o)    ( o)']) },
        { n: 'Tired', w: 10, l: M(9, 10, ['(o)', "`-'"]) },
        { n: 'Wink', w: 8, l: S(9, 10, ['(o)      >-<']) },
        { n: 'Stare', w: 6, l: M(9, 10, ['(@)']) },
        { n: 'Lashes', w: 8, l: M(8, 10, ["'''", '(o)']) },
      ],
    },
    {
      id: 'nose', label: 'Nose',
      options: [
        { n: 'Corner', w: 20, l: S(10, 15, [' |', '_|']) },
        { n: 'Lean', w: 16, l: S(10, 15, ['/', '/_']) },
        { n: 'Button', w: 16, l: S(11, 14, ['(__)']) },
        { n: 'Nostrils', w: 12, l: S(11, 14, ['o  o']) },
        { n: 'Bridge', w: 10, l: S(10, 14, ['|  |', '`--`']) },
        { n: 'Beak', w: 8, l: S(10, 15, ['\\', ' >']) },
        { n: 'Hook', w: 8, l: S(10, 15, [')', '_)']) },
      ],
    },
    {
      id: 'mouth', label: 'Mouth',
      options: [
        { n: 'Flat', w: 16, l: S(13, 14, ['----']) },
        { n: 'Smile', w: 18, l: S(13, 13, ['\\____/']) },
        { n: 'Grin', w: 12, l: S(13, 13, ['\\====/']) },
        { n: 'Smirk', w: 12, l: S(13, 14, ["---'"]) },
        { n: 'Open', w: 10, l: S(13, 14, ['.--.', '`--`']) },
        { n: 'Lips', w: 10, l: S(13, 14, ['<==>'], 2) },
        { n: 'Frown', w: 8, l: S(13, 14, ['/--\\']) },
        { n: 'Tongue', w: 6, l: [S(13, 14, ['\\__/']), S(14, 15, ['U'], 2)] },
        { n: 'Whistle', w: 6, l: S(13, 16, ['o']) },
      ],
    },
    {
      id: 'beard', label: 'Facial hair',
      options: [
        { n: 'None', w: 50 },
        { n: 'Moustache', w: 10, l: S(12, 13, ['/~~~~\\']) },
        { n: 'Handlebar', w: 6, l: S(12, 12, ['_/~~~~\\_']) },
        { n: 'Goatee', w: 8, l: S(-2, 14, ['%%%%', ' %% '], 1, 'chin') },
        { n: 'Stubble', w: 8, l: M(-4, 9, [" '  ' ", "   '  '", "     ' '"], 1, 'chin') },
        { n: 'Full beard', w: 8, l: M(-6, 8, ['%      ', '%%     ', '%%%   %', '%%%%%%%', ' %%%%%%', '   %%%%', '     %%'], 1, 'chin') },
        { n: 'Chinstrap', w: 6, l: M(-4, 8, ['|', '%', ' %%', '   %%%%%'], 1, 'chin') },
      ],
    },
    {
      id: 'glasses', label: 'Glasses',
      options: [
        { n: 'None', w: 60 },
        { n: 'Round', w: 12, l: M(9, 9, ['(   )--']) },
        { n: 'Square', w: 10, l: M(9, 9, ['[   ]--']) },
        { n: 'Shades', w: 10, l: M(9, 9, ['(###)--']) },
        { n: 'Monocle', w: 6, l: [S(9, 18, ['(   )']), S(10, 22, [')', '|', '(']) ] },
        { n: 'Goggles', w: 6, l: M(9, 7, ['=[   ]==='], 2) },
        { n: 'Half moons', w: 8, l: M(10, 9, ['`---`-']) },
      ],
    },
    {
      id: 'hair', label: 'Hair',
      options: [
        { n: 'None', w: 8 },
        {
          n: 'Crop', w: 14,
          l: H(-1, [
            '          ______',
            "       .-'''''''",
            "      /'''''''$$",
            '      |$$$$$$$$$',
          ]),
        },
        {
          n: 'Curls', w: 12,
          l: H(-3, [
            '          @@@@@@',
            '       @@@@@@@@@',
            '     @@@@@@@@@@@',
            '    @@@@@@@@@@@@',
            '    @@@@@@$$$$$$',
            '    @@@@        ',
            '    @@@         ',
            '     @@         ',
          ]),
        },
        {
          n: 'Side part', w: 12,
          l: { r: -2, c: 5, a: 'top', ac: 'side', m: 0, k: 1, p: [
            '      _.-------._     ',
            '   .-/////////////\\\\  ',
            '  ////////$$$$$$$$\\\\ ',
            '  |///$$$$$$$$$$$$$||',
            '  |/              ||',
          ] },
        },
        {
          n: 'Long', w: 12,
          l: H(-2, [
            '          _.----',
            '       .-`  ,   ',
            '      /  ,`/ $$$',
            '     /  /  $$$$$',
            '     | |        ',
            '     | |        ',
            '     | |        ',
            '     | |        ',
            '     | |        ',
            '     | |        ',
            '     | |        ',
            '     | |        ',
            '     | `        ',
            '     |          ',
            '     |          ',
            '     |          ',
            '     `          ',
          ]),
        },
        {
          n: 'Bun', w: 8,
          l: H(-3, [
            '             .-.',
            '            (@@@',
            '        _.-`````',
            '      .`$$$$$$$$',
          ]),
        },
        {
          n: 'Mohawk', w: 6,
          l: H(-4, [
            '              ||',
            '              ||',
            '              ||',
            '              ||',
            '             |||',
          ]),
        },
        {
          n: 'Spikes', w: 8,
          l: H(-2, [
            '           /\\  /',
            '       /\\ /  \\/ ',
            '    /\\/  V      ',
            '    \\    $$$$$$$',
            '     \\  $$$$$$$$',
          ]),
        },
        {
          n: 'Bob', w: 10,
          l: H(-2, [
            '          _.----',
            '       .-`      ',
            '      /(((((((((',
            '     /|$$$$$$$$$',
            '    | |         ',
            '    | |         ',
            '    | |         ',
            '    | |         ',
            '    | |         ',
            '    | |         ',
            '    |_|         ',
          ]),
        },
        {
          n: 'Braids', w: 6,
          l: H(-2, [
            '          _.----',
            "       .-'//////",
            '      /////$$$$$',
            '      |$$       ',
            '     8          ',
            '     8          ',
            '     8          ',
            '     8          ',
            '     8          ',
            '     8          ',
            '     8          ',
            '     8          ',
            '     8          ',
            '     Y          ',
          ]),
        },
      ],
    },
    {
      id: 'hat', label: 'Headwear',
      options: [
        { n: 'None', w: 56 },
        {
          n: 'Beanie', w: 8,
          l: H(-3, [
            '             .-.',
            '          _.-(_)',
            '       .-`      ',
            '      |HHHHHHHHH',
            '      |HHHHHHHHH',
          ], 2),
        },
        {
          n: 'Cap', w: 8,
          l: { r: -3, c: 0, a: 'top', ac: 'side', m: 0, k: 2, p: [
            '         _.------._         ',
            '       .`          `.       ',
            '      /              \\      ',
            '      |______________|_____ ',
            '      $$$$$$$$$$$$$$$$      ',
          ] },
        },
        {
          n: 'Top hat', w: 4,
          l: H(-3, [
            '         .------',
            '         |      ',
            '         |======',
            '     ===========',
          ]),
        },
        {
          n: 'Beret', w: 6,
          l: { r: -2, c: 0, a: 'top', ac: 'side', m: 0, k: 2, p: [
            '                      ,     ',
            '        _.-~~~~~~~~-._      ',
            '     (________________)     ',
            '      $$$$$$$$$$$$$$$$      ',
          ] },
        },
        { n: 'Headband', w: 6, l: H(2, ['      =========='], 2) },
        { n: 'Bow', w: 4, l: { r: -1, c: 20, a: 'top', ac: 'side', m: 0, k: 2, p: ['_  _', '\\><', '/  \\'] } },
        {
          n: 'Hood', w: 6,
          l: H(-3, [
            '          _.----',
            '       .-`      ',
            '     .`         ',
            '    /           ',
            '   /            ',
            '  |             ',
            '  |             ',
            '  |             ',
            '  |             ',
            '  |             ',
            '  |             ',
            '  |             ',
            '  |             ',
            '  |             ',
            '   \\            ',
            '    \\           ',
            '     \\          ',
            '      `.        ',
          ]),
        },
      ],
    },
    {
      id: 'jewel', label: 'Earrings & neck',
      options: [
        { n: 'None', w: 40 },
        { n: 'Studs', w: 12, l: M(12, 5, ['*'], 2) },
        { n: 'Hoops', w: 12, l: M(12, 5, ['O'], 2) },
        { n: 'Drops', w: 8, l: M(12, 5, ['|', 'V'], 2) },
        { n: 'Single hoop', w: 8, l: S(12, 26, ['O'], 2) },
        { n: 'Choker', w: 8, l: S(2, 12, ['=o==o=o=='], 2, 'chin') },
        { n: 'Pendant', w: 6, l: S(4, 13, ['\\    /', ' \\  /', '  <>'], 2, 'chin') },
      ],
    },
    {
      id: 'top', label: 'Clothing',
      options: [
        {
          n: 'Crew tee', w: 14,
          l: M(19, 0, [
            '       ____.    ',
            '   _.-`     \\   ',
            '  /          `-.',
            ' /              ',
            '|               ',
            '|               ',
            '|               ',
          ]),
        },
        {
          n: 'V-neck', w: 12,
          l: M(19, 0, [
            '       ____\\    ',
            '   _.-`     \\   ',
            '  /          \\  ',
            ' /            \\ ',
            '|              \\',
            '|               ',
            '|               ',
          ]),
        },
        {
          n: 'Collar & tie', w: 10,
          l: [M(19, 0, [
            '       ___|\\    ',
            '   _.-`   | >   ',
            '  /       |/  /=',
            ' /        |  /  ',
            '|         | |   ',
            '|         | |   ',
            '|         | |   ',
          ]), S(21, 15, ['\\/', '/\\', '||', '||', '\\/', '  '], 2)],
        },
        {
          n: 'Turtleneck', w: 10,
          l: M(18, 0, [
            '           |====',
            '       ____|====',
            '   _.-`    |====',
            '  /         `--.',
            ' /              ',
            '|               ',
            '|               ',
            '|               ',
          ]),
        },
        {
          n: 'Hoodie', w: 10,
          l: [M(18, 0, [
            '        .-.     ',
            '   _.-`/   \\    ',
            '  /   |     `.__',
            ' /    |         ',
            '|      \\        ',
            '|       `.      ',
            '|         `-.__.',
            '|           |   ',
          ]), M(22, 13, ['|', '|', 'o'], 2)],
        },
        {
          n: 'Overalls', w: 8,
          l: [M(19, 0, [
            '       ____.    ',
            '   _.-`     \\   ',
            '  /          `-.',
            ' /    ||        ',
            '|     ||########',
            '|     ||########',
            '|     ||########',
          ]), M(23, 7, ['o'], 2)],
        },
        {
          n: 'Stripes', w: 8,
          l: M(19, 0, [
            '       ____.    ',
            '   _.-`     \\   ',
            '  /==========`-.',
            ' /              ',
            '|===============',
            '|               ',
            '|===============',
          ]),
        },
        {
          n: 'Scarf', w: 8,
          l: [M(19, 0, [
            '       ____.    ',
            '   _.-`     \\   ',
            '  /          `-.',
            ' /              ',
            '|               ',
            '|               ',
            '|               ',
          ]), S(18, 10, ['~~~~~~~~~~~~', '  ~~~~~~~~  ', '      ||    ', '      ||    ', '      ##    '], 2)],
        },
      ],
    },
  ];

  const clashes = [
    { if: ['hat', ['Hood']], set: ['hair', 'Crop'], from: ['Long', 'Bob', 'Braids', 'Curls', 'Mohawk', 'Spikes', 'Bun', 'Side part'] },
    { if: ['hat', ['Top hat', 'Beanie', 'Cap', 'Beret']], set: ['hair', 'Crop'], from: ['Mohawk', 'Spikes', 'Bun', 'Curls'] },
    { if: ['glasses', ['Goggles', 'Shades']], set: ['brows', 'Straight'], from: ['Raised'] },
    { if: ['top', ['Turtleneck', 'Scarf']], set: ['jewel', 'Studs'], from: ['Choker', 'Pendant'] },
    { if: ['beard', ['Full beard', 'Handlebar']], set: ['mouth', 'Flat'], from: ['Tongue', 'Lips'] },
    { if: ['hair', ['Long', 'Bob', 'Braids']], set: ['ears', 'None'] },
  ];

  // ---------- composition ----------
  function place(G, spr, ink, tag, anchors) {
    if (!spr) return;
    if (Array.isArray(spr)) { spr.forEach((s) => place(G, s, ink, tag, anchors)); return; }
    const r0 = spr.r + (spr.a ? anchors[spr.a] : 0);
    // ac: shift by the face side (rel: relative to the side itself, else to col 7)
    const c0 = spr.c + (spr.ac ? anchors[spr.ac] - (spr.rel ? 0 : 7) : 0);
    const k = spr.k || ink;
    spr.p.forEach((row, dy) => {
      for (let i = 0; i < row.length; i++) {
        const ch = row[i];
        if (ch === ' ') continue;
        const c = c0 + i;
        if (spr.m && c > COLS / 2 - 1) continue; // mirrored sprites own the left half only
        const out = ch === '$' ? ' ' : ch;
        G.put(c, r0 + dy, out, k, tag);
        if (spr.m) G.put(COLS - 1 - c, r0 + dy, ch === '$' ? ' ' : MIR[out] || out, k, tag);
      }
    });
  }

  function compose(t, hex, { makeGrid }) {
    const G = makeGrid(COLS, ROWS);
    const anchors = { chin: t.face.chin, top: t.face.top, side: t.face.side };
    const pal = t.scheme.pal;
    // body first, then the head over it
    place(G, t.top.l, 1, 1, anchors);
    // neck
    for (let r = t.face.chin + 1; r < 20; r++) { G.put(12, r, '|', 1, 1); G.put(19, r, '|', 1, 1); for (let c = 13; c < 19; c++) G.put(c, r, ' ', 1, 1); }
    if (t.hat.n === 'Hood') place(G, t.hat.l, 1, 1, anchors);
    // clear the head area so the background never shows through it
    const fl = t.face.l;
    fl.p.forEach((row, dy) => {
      const first = row.search(/\S/);
      if (first < 0) return;
      for (let c = first; c < COLS - first; c++) G.put(c, fl.r + dy, ' ', 1, 1);
    });
    place(G, fl, 1, 1, anchors);
    place(G, t.ears.l, 1, 1, anchors);
    place(G, t.beard.l, 1, 1, anchors);
    place(G, t.mouth.l, 1, 1, anchors);
    place(G, t.nose.l, 1, 1, anchors);
    place(G, t.eyes.l, 1, 1, anchors);
    place(G, t.brows.l, 1, 1, anchors);
    place(G, t.hair.l, 1, 1, anchors);
    place(G, t.glasses.l, 1, 1, anchors);
    if (t.hat.n !== 'Hood') place(G, t.hat.l, 1, 1, anchors);
    place(G, t.jewel.l, 2, 1, anchors);

    // background: only outside the figure's row span
    if (t.bg.tile) {
      const tile = t.bg.tile;
      for (let r = 0; r < ROWS; r++) {
        let lo = COLS, hi = -1;
        for (let c = 0; c < COLS; c++) if (G.getTag(c, r)) { lo = Math.min(lo, c); hi = Math.max(hi, c); }
        for (let c = 0; c < COLS; c++) {
          if (c >= lo - 1 && c <= hi + 1) continue;
          const row = tile[r % tile.length];
          const ch = row[c % row.length];
          if (ch !== ' ') G.put(c, r, ch, t.bg.k, 0);
        }
      }
    }
    return { grid: G, pal };
  }

  return {
    name: 'Ribbon',
    tagline: 'classic typewriter ASCII',
    idea:
      'Faces typed the way office clerks once doodled on a typewriter: outlines from slashes, brackets and underscores, struck in a main ribbon and an accent ribbon on one sheet of paper. Every portrait is pure line work, so personality comes from the small marks: a raised brow, a smirk, a wink.',
    font: { w: 6, h: 8, gw: 5, gh: 7, glyphs, bold: 1, textSize: 9.6 },
    glyphNote: 'printable ASCII, 5 x 7 bitmaps, drawn emboldened (+1 px right) in a 6 x 8 cell',
    colourNote: '3 per portrait (paper + main ribbon + accent ribbon); 8 schemes, 24 colour entries in all',
    renderNote: 'trait bytes count sprite strings as written (spaces included; run-length packing would roughly halve them). Sprite rows copied into the grid in layer order; left halves mirrored; background tile only outside the figure row span',
    cols: COLS, rows: ROWS,
    slots, clashes, compose,
  };
})());
