// Direction B: Divers
// Small deep-sea walkers in oversized brass helmets; you only meet the
// occupant through the porthole.
// Grid 32x32. Light from the top left.
// Chars: '.' transparent, '0' outline, 1-4 metal ramp, r-t suit ramp (dark..light),
// a-c skin ramp, x-z water ramp (base, mid, light), capitals fixed.
// The porthole is always the same 8x8 window at (12,9); occupants fill it.
const DIVER_LOWER = [
  // shared lower half of the round helmets, rows y9..y20 (x=6)
  '33333334....42222211',
  '3333334......4222211',
  '300334........422001',
  '300324........322001',
  '332223........322111',
  '322223........321111',
  '3222223......3221111',
  '.2222223....3222111.',
  '..2222223333211111..',
  '34333333333333332221',
  '33033330333302222021',
  '.222222222222111111.',
];
const DIVER_ARMS_LEGS = {
  // rows y26..y30 shared by Standard and Plated suits (x=8)
  lower: [
    '32.tsssssssrr.21',
    '...tssr..tssr...',
    '...tssr..tssr...',
    '..33322..33322..',
    '..22211..22211..',
  ],
};
const GLARE = { x: 13, y: 10, layer: 'fx', p: ['WW', 'W.'] };

DIRECTIONS.divers = {
  name: 'Divers',
  size: 32,
  idea:
    'Small deep-sea walkers in oversized brass helmets, each one a different stranger behind the porthole: a sleepy diver, a goldfish, a skull, two lights in the dark. The helmet is the silhouette, the porthole is the reveal, and what they carry up from the bottom is the story.',
  note: 'metal (5), suit (4), skin (3) and water (3) are swappable ramps; every helmet shares one porthole so any occupant fits any helmet.',
  fixed: {
    0: '#070a14',
    W: '#f4f8ff',
    L: '#fff3b8',
    Y: '#ffc94a',
    O: '#f2862a',
    G: '#3f8f5a',
    N: '#7ccf7a',
    P: '#f07a9a',
    Q: '#b8466e',
    V: '#b58cf0',
    R: '#d8402f',
    D: '#d0b688', // sand (= canvas light)
    F: '#a88d62', // sand dark (= canvas mid)
    E: '#c4bca8', // bone shade
  },
  slots: [
    {
      id: 'water', label: 'Water', ramp: 'xyz',
      options: [
        { n: 'Abyss', w: 34, c: ['#0f1b33', '#1a2e50', '#2c4a78'] },
        { n: 'Lagoon', w: 33, c: ['#0f3f4a', '#176069', '#2b8a8a'] },
        { n: 'Violet deep', w: 33, c: ['#22193d', '#33285c', '#4f3f86'] },
      ],
    },
    {
      id: 'scene', label: 'Scene', layer: 'bg', z: 0,
      options: [
        { n: 'Open water', w: 20, fill: 'x' },
        {
          n: 'Bubbles', w: 16, fill: 'x', tile: [0, 0, 32, 32],
          p: [
            '..........y.....',
            '.........y.y....',
            '..........y.....',
            '................',
            '...z............',
            '................',
            '..............z.',
            '................',
            '.....y..........',
            '....y.y.........',
            '.....y......y...',
            '................',
            '................',
            '.z..............',
            '................',
            '........z.......',
          ],
        },
        {
          n: 'Kelp', w: 16, fill: 'x',
          parts: [
            {
              x: 0, y: 4,
              p: [
                '.y...', '.yy..', '..y..', '..yy.', '...y.', '..yy.', '..y..', '.yy..', '.y...', '.yy..',
                '..y..', '..yy.', '...y.', '..yy.', '..y..', '.yy..', '.y.y.', '.yyy.', '..y..', '.yy..',
                '.y...', '.yy..', '..yy.', '...y.', '..yy.', '..yy.', '.yyy.', 'yyyy.',
              ],
            },
            {
              x: 27, y: 9,
              p: [
                '...y.', '..yy.', '..y..', '.yy..', '.y...', '.yy..', '..y..', '..yy.', '...y.', '..yy.',
                '..y..', '.yy..', '.y...', '.yy..', '..y..', '..yy.', '..yy.', '.yyy.', '.yyyy', 'yyyyy',
                'yyyyy', 'yyyyy', 'yyyyy',
              ],
            },
          ],
        },
        {
          n: 'Light rays', w: 14, fill: 'x', tile: [0, 0, 32, 32],
          p: ['yyy.....', '.yyy....', '..yyy...', '...yyy..', '....yyy.', '.....yyy', 'y.....yy', 'yy.....y'],
        },
        {
          n: 'Seafloor', w: 18, fill: 'x',
          parts: [
            { rect: [0, 28, 32, 4, 'F'] },
            { x: 0, y: 27, p: ['FFF......FFFF..........FFF.....F', 'DDFF..FFFDDDDFF.....FFFDDFF..FFD'] },
            { x: 0, y: 29, p: ['..D....F.......D.....F......D...', '......D.....F......D.....F.....D'] },
          ],
        },
        {
          n: 'Plankton', w: 16, fill: 'x', tile: [0, 0, 32, 32],
          p: ['z.......', '........', '.....y..', '........', '..y.....', '.......z', '........', '...y....'],
        },
      ],
    },
    {
      id: 'metal', label: 'Helmet metal', ramp: '1234',
      options: [
        { n: 'Brass', w: 30, c: ['#5e4219', '#9a6d26', '#d3a345', '#f7de8e'] },
        { n: 'Copper', w: 22, c: ['#5e2a1d', '#9e4e31', '#d47c4f', '#f4b88e'] },
        { n: 'Steel', w: 20, c: ['#38424f', '#5f6d7c', '#93a1ae', '#d4dde4'] },
        { n: 'Verdigris', w: 16, c: ['#27504a', '#3d7f74', '#66ae9b', '#abdecb'] },
        { n: 'Red enamel', w: 12, c: ['#5b1a22', '#9b2a34', '#d1474c', '#f39184'] },
      ],
    },
    {
      id: 'suitcolour', label: 'Suit colour', ramp: 'rst',
      options: [
        { n: 'Canvas', w: 30, c: ['#7a6648', '#a88d62', '#d0b688'] },
        { n: 'Navy rubber', w: 26, c: ['#22304f', '#34476e', '#506896'] },
        { n: 'Signal orange', w: 22, c: ['#a8471c', '#e06d2a', '#f59d58'] },
        { n: 'Olive', w: 22, c: ['#454f2a', '#66733b', '#8d9a57'] },
      ],
    },
    {
      id: 'skin', label: 'Skin', ramp: 'abc',
      options: [
        { n: 'Fair', w: 34, c: ['#c98d72', '#e8b394', '#f8d6bd'] },
        { n: 'Tan', w: 33, c: ['#9c6440', '#c48a5e', '#e2b083'] },
        { n: 'Deep', w: 33, c: ['#5a3424', '#7d4b33', '#a4694a'] },
      ],
    },
    {
      id: 'tanks', label: 'Tanks', z: 5,
      options: [
        { n: 'None', w: 30 },
        {
          n: 'Twin yellow', w: 26,
          parts: [
            { x: 2, y: 14, p: ['..0.', '.YY.', 'YLYO', 'YYYO', '0000', 'YYYO', 'YYYO', 'YYOR', '.OR.'] },
            { x: 26, y: 14, p: ['.0..', '.YY.', 'YLYO', 'YYYO', '0000', 'YYYO', 'YYYO', 'YYOR', '.OR.'] },
          ],
        },
        {
          n: 'Single', w: 20,
          parts: [{ x: 1, y: 10, p: ['..0..', '.ttt.', 'tttss', 'tttss', 'ttsss', 'tssss', 'tsssr', 'tsssr', 'tsssr', 'tssrr', 'tssrr', 'ssrrr', '.rrr.'] }],
        },
        {
          n: 'Coral-grown', w: 12,
          parts: [
            { x: 2, y: 13, p: ['P...', 'PP0.', '.PQ.', 'YLPO', 'YYYO', '0000', 'YYYO', 'YYYO', 'YYOR', '.OR.'] },
            { x: 26, y: 11, p: ['..P.', '.PQ.', '.PP.', 'PQ0.', '.YQ.', 'YLYO', 'YYYO', '0000', 'YYYO', 'YYYO', 'YYOR', '.OR.'] },
          ],
        },
      ],
    },
    {
      id: 'suit', label: 'Suit', z: 10,
      options: [
        {
          n: 'Standard', w: 44,
          parts: [
            { layer: 'bg', z: 1, rect: [9, 31, 14, 1, 'y'] },
            {
              x: 8, y: 20,
              p: [
                '..tttsssssssrr..',
                '.ttttssssssssrr.',
                'tt.ttsssssssr.sr',
                'ts.tssssssssr.sr',
                'ts.3333443322.sr',
                'ts.tssssssssr.sr',
                ...DIVER_ARMS_LEGS.lower,
              ],
            },
          ],
        },
        {
          n: 'Plated', w: 28,
          parts: [
            { layer: 'bg', z: 1, rect: [9, 31, 14, 1, 'y'] },
            {
              x: 8, y: 20,
              p: [
                '..tttsssssssrr..',
                '.ttttssssssssrr.',
                'tt.4333333332.sr',
                'ts.3043333402.sr',
                'ts.3333333322.sr',
                'ts.2222222211.sr',
                ...DIVER_ARMS_LEGS.lower,
              ],
            },
          ],
        },
        {
          n: 'Longcoat', w: 28,
          parts: [
            { layer: 'bg', z: 1, rect: [9, 31, 14, 1, 'y'] },
            {
              x: 8, y: 20,
              p: [
                '..tttsssssssrr..',
                '.ttttssssssssrr.',
                'tt.ttsss4sssr.sr',
                'ts.tssssssssr.sr',
                'ts.tsss4sssrr.sr',
                'ts.tssssssssr.sr',
                '32.tssssssssr.21',
                '...tssssssssr...',
                '...tsssr.tssr...',
                '..33322..33322..',
                '..22211..22211..',
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'occupant', label: 'Occupant', z: 20,
      options: [
        { n: 'Diver', w: 16, x: 12, y: 9, p: ['xx0000xx', 'x000000x', '0cccccb0', 'cc0cc0bb', 'cPccccPb', 'bccc00bb', 'xbbbbbax', 'xxbaaaxx'] },
        { n: 'Bearded diver', w: 10, x: 12, y: 9, p: ['xx0000xx', 'x000000x', '0cccccb0', 'cc0cc0bb', 'cccccccb', '0c0000b0', 'x000000x', 'xx0000xx'] },
        { n: 'Whistler', w: 10, x: 12, y: 9, p: ['xx0000xx', 'x00cc00x', '0c0cc0b0', 'ccWccWbb', 'cc0cc0bb', 'bccc0cbb', 'xbbbbbax', 'xxbaaaxx'] },
        { n: 'Dozing diver', w: 10, x: 12, y: 9, p: ['xx0000xx', 'x000000x', '0cccccb0', 'cccccccb', 'c00cc00b', 'cPccccPb', 'xbbb0bax', 'xxbaaaxx'] },
        { n: 'Goldfish', w: 12, x: 12, y: 9, p: ['xxOOOOxx', 'xOYOOOOx', 'OYOOOOOO', 'OW0OOW0O', 'OOOOOOOO', 'OOOPPOOO', 'xOOPPOOx', 'xxOOOOxx'] },
        { n: 'Octopus', w: 10, x: 12, y: 9, p: ['xxPPPPxx', 'xPWPPPPx', 'PWPPPPPQ', 'PW0PPW0Q', 'PPPPPPPQ', 'PQPPQPPQ', 'xPxPPxPx', 'xPxPxxPx'] },
        { n: 'Skull', w: 8, x: 12, y: 9, p: ['xxWWWWxx', 'xWWWWWWx', 'WWWWWWWE', 'W00WW00E', 'W00WW00E', 'WWW00WWE', 'xEWWWWEx', 'xxWEWExx'] },
        { n: 'Nobody home', w: 8, x: 12, y: 9, p: ['00000000', '00000000', '00000000', '0LL00LL0', '0YY00YY0', '00000000', '00000000', '00000000'] },
        { n: 'Frog', w: 8, x: 12, y: 9, p: ['xxNxxNxx', 'xNW0NW0x', 'GNNNNNNG', 'GNNNNNNG', 'G0NNNN0G', 'GG0000GG', 'xGGGGGGx', 'xxGGGGxx'] },
        { n: 'Jelly', w: 6, x: 12, y: 9, p: ['xxVVVVxx', 'xVWVVVVx', 'VWVVVVVV', 'VVVVVVVV', 'xVxVVxVx', 'xVxVxxVx', 'xxVxxVxx', 'xxVxxxxx'] },
        { n: 'Starfield', w: 4, x: 12, y: 9, p: ['000W0000', '0V000000', '00000L00', '0W00V000', '000VVV00', '0000V0W0', '0L000000', '0000W000'] },
      ],
    },
    {
      id: 'helmet', label: 'Helmet', z: 30,
      options: [
        {
          n: 'Classic', w: 34, a: { hy: 3 },
          parts: [
            {
              x: 6, y: 3,
              p: [
                '......33332222......',
                '....334433322222....',
                '...33444333222221...',
                '..3344433322222211..',
                '.334433322222222211.',
                '.333332244442222211.',
                ...DIVER_LOWER,
              ],
            },
            GLARE,
          ],
        },
        {
          n: 'Bell', w: 22, a: { hy: 1 },
          parts: [
            {
              x: 6, y: 1,
              p: [
                '........3322........',
                '.......334322.......',
                '......33443222......',
                '.....3344332222.....',
                '....334443322222....',
                '...33444333222221...',
                '..3344333222222211..',
                '.333332244442222211.',
                ...DIVER_LOWER,
              ],
            },
            GLARE,
          ],
        },
        {
          n: 'Riveted box', w: 22, a: { hy: 4 },
          parts: [
            {
              x: 6, y: 4,
              p: [
                '.444443333333333221.',
                '34303333033022220221',
                '33333333333222222211',
                '33333332222222222211',
                '33333322444422222211',
                '33333334....42222211',
                '3333334......4222211',
                '303334........422201',
                '333324........322211',
                '332223........322111',
                '302223........322101',
                '3222223......3221111',
                '32222223....32222111',
                '22222222333322211111',
                '34333333333333332221',
                '33033330333302222021',
                '.222222222222111111.',
              ],
            },
            GLARE,
          ],
        },
        {
          n: 'Glass bubble', w: 14, a: { hy: 2 },
          parts: [
            {
              x: 6, y: 2,
              p: [
                '......zzzzzzzz......',
                '....zzxxxxxxxxzz....',
                '...zxWWxxxxxxxxxz...',
                '..zxWWxxxxxxxxxxxz..',
                '.zxWWxxxxxxxxxxxxxz.',
                '.zxWxxxxxxxxxxxxxxz.',
                'zxWxxxxxxxxxxxxxxxxz',
                'zxWxxx........xxxxxz',
                'zxxxxx........xxxxxz',
                'zxxxxx........xxxxxz',
                'zxxxxx........xxxxxz',
                'zxxxxx........xxxxxz',
                'zxxxxx........xxxxWz',
                '.zxxxx........xxxWz.',
                '.zxxxx........xxxxz.',
                '..zzzzzxxxxxxzzzzz..',
                '..2222223333211111..',
                '34333333333333332221',
                '33033330333302222021',
                '.222222222222111111.',
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'crest', label: 'Crest', z: 35,
      options: [
        { n: 'None', w: 30 },
        { n: 'Lamp', w: 14, ay: 'hy', x: 14, y: -4, p: ['.LL.', 'LWWL', 'LYYL', '2332'] },
        { n: 'Valve wheel', w: 14, ay: 'hy', x: 13, y: -5, p: ['.4433.', '4.33.2', '433332', '3.32.2', '.3222.', '..32..'] },
        { n: 'Fin', w: 10, ay: 'hy', x: 15, y: -4, p: ['4...', '43..', '433.', '4332'] },
        { n: 'Starfish', w: 10, ay: 'hy', x: 8, y: 2, p: ['..P..', 'QPPPQ', '.PPP.', 'P...Q'] },
        { n: 'Barnacles', w: 10, ay: 'hy', x: 8, y: 1, p: ['.W.....E..', 'WEW...WEW.', '........W.'] },
        { n: 'Crab', w: 8, ay: 'hy', x: 12, y: -4, p: ['RR.....RR', 'R.R0.0R.R', '.RRRRRRR.', 'R.RRRRR.R', '.R.R.R.R.'] },
      ],
    },
    {
      id: 'held', label: 'Carrying', z: 40,
      options: [
        { n: 'None', w: 24 },
        { n: 'Lantern', w: 14, x: 21, y: 27, p: ['..0..', '.333.', '3LWL2', '3LYL2', '.222.'] },
        { n: 'Old key', w: 12, x: 22, y: 15, p: ['.YY.', 'Y..O', 'Y..O', '.OO.', '.Y..', '.Y..', '.YO.', '.Y..', '.YO.', '.Y..', '.Y..'] },
        { n: 'Jar of light', w: 12, x: 22, y: 24, p: ['.EEE.', 'WzzzW', 'WzLzW', 'WLYzW', '.WWW.'] },
        { n: 'Harpoon', w: 10, x: 23, y: 6, p: ['.4.', '434', '.F.', '.F.', '.F.', '.F.', '.F.', '.F.', '.F.', '.F.', '.F.', '.F.', '.F.', '.F.', '.F.', '.F.', '.F.', '.F.', '.F.', '.F.', '.F.', '.F.', '.F.', '.F.', '.F.'] },
        { n: 'Pearl', w: 10, x: 23, y: 23, p: ['.WW.', 'WWWE', 'WWEE', '.EE.'] },
        { n: 'Wrench', w: 10, x: 22, y: 18, p: ['3.3', '333', '.3.', '.3.', '.3.', '.3.', '.2.', '.2.'] },
      ],
    },
    {
      id: 'buddy', label: 'Companion', z: 45,
      options: [
        { n: 'None', w: 46 },
        { n: 'Fish', w: 14, x: 1, y: 5, p: ['.OOO.O', 'O0OOOO', '.OOO.O'] },
        { n: 'Jelly', w: 10, x: 1, y: 2, p: ['.VVV.', 'VWVVV', 'VVVVV', 'V.V.V', '.V.V.', 'V...V'] },
        { n: 'Bubbles', w: 18, layer: 'fx', x: 4, y: 0, p: ['.z...', 'z.z..', '.z...', '.....', '...W.', '.....', '..z..', '.z.z.', '..z..'] },
        { n: 'Crab', w: 12, x: 1, y: 27, p: ['RR...RR', 'R.0.0.R', '.RRRRR.', 'R.R.R.R'] },
      ],
    },
  ],
  clashes: [
    { if: ['helmet', ['Glass bubble']], set: ['crest', 'None'], from: ['Starfish', 'Barnacles'] },
    { if: ['held', ['Harpoon']], set: ['tanks', 'None'], from: ['Coral-grown', 'Twin yellow'] },
  ],
};
