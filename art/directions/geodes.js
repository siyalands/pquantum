// Direction A: Geodes
// Stone creatures that have cracked open just enough to show the crystal inside.
// Grid 28x28. Light comes from the top left.
// Chars: '.' transparent, '0' outline/dark, 1-4 stone ramp (shadow..highlight),
// a-c crystal ramp (dark..light), x-y backdrop ramp (base, pattern),
// capitals are fixed colours.
DIRECTIONS.geodes = {
  name: 'Geodes',
  size: 28,
  idea:
    'Little stone creatures, each split open somewhere to show the crystal it grew around: a crown of spikes, a pocket, a hairline fissure. They wear moss, nests and beanies and carry small useful things; the crack is the only nod to lock-breaking, and you can miss it.',
  note: 'stone (6) and crystal (5) are swappable ramps; the body anchors (top, left, right) place hats and arms on any of the 6 forms.',
  fixed: {
    0: '#2a1f2d', // outline
    W: '#fff8ec',
    M: '#45702b', // moss dark
    N: '#86b33f', // moss light
    R: '#d24a36',
    U: '#922c2e', // red shadow
    Y: '#f4cf4b',
    O: '#ef8a2c',
    P: '#f39cb8',
    B: '#6a4428', // wood
    C: '#a8743f', // wood light
    S: '#7d8796', // steel
    T: '#d4dae2', // steel light
  },
  slots: [
    {
      id: 'ground', label: 'Backdrop', ramp: 'xy',
      options: [
        { n: 'Lilac', w: 20, c: ['#cfbfdc', '#b9a5cc'] },
        { n: 'Sage', w: 20, c: ['#c4d2ae', '#a9bd92'] },
        { n: 'Sky', w: 20, c: ['#b5d7e6', '#97c0d4'] },
        { n: 'Peach', w: 20, c: ['#f3cfb2', '#e3b18f'] },
        { n: 'Night', w: 12, c: ['#2f3654', '#424b70'] },
      ],
    },
    {
      id: 'scene', label: 'Scene', layer: 'bg', z: 0,
      options: [
        { n: 'Plain', w: 26, fill: 'x' },
        { n: 'Horizon', w: 18, fill: 'x', rect: [0, 23, 28, 5, 'y'] },
        { n: 'Dots', w: 14, fill: 'x', p: ['y...', '....', '..y.', '....'], tile: [0, 0, 28, 28] },
        { n: 'Diagonals', w: 10, fill: 'x', p: ['y...', '.y..', '..y.', '...y'], tile: [0, 0, 28, 28] },
        { n: 'Lines', w: 10, fill: 'x', p: ['y', 'x', 'x'], tile: [0, 0, 28, 28] },
        {
          n: 'Big sun', w: 12, fill: 'x',
          p: [
            '...yyyy...',
            '.yyyyyyyy.',
            '.yyyyyyyy.',
            'yyyyyyyyyy',
            'yyyyyyyyyy',
            'yyyyyyyyyy',
            'yyyyyyyyyy',
            '.yyyyyyyy.',
            '.yyyyyyyy.',
            '...yyyy...',
          ],
          x: 16, y: 2,
        },
      ],
    },
    {
      id: 'stone', label: 'Stone', ramp: '1234',
      options: [
        { n: 'Granite', w: 22, c: ['#5f5a5e', '#857e7e', '#aca49f', '#d6cec6'] },
        { n: 'Sandstone', w: 20, c: ['#8a5a3c', '#b47c50', '#d6a46e', '#f0d29c'] },
        { n: 'Basalt', w: 14, c: ['#3c3e48', '#555865', '#727684', '#9aa0ad'] },
        { n: 'Red clay', w: 16, c: ['#7c3529', '#a54c36', '#cb6f4d', '#e9a07a'] },
        { n: 'Slate', w: 16, c: ['#3e4c68', '#57688b', '#778bb0', '#a8b8d4'] },
        { n: 'Marble', w: 8, c: ['#9e98a6', '#c0bbc6', '#ded9e2', '#f8f5f2'] },
      ],
    },
    {
      id: 'crystal', label: 'Crystal', ramp: 'abc',
      options: [
        { n: 'Amethyst', w: 24, c: ['#5b2a86', '#9d52d6', '#ddb0ff'] },
        { n: 'Citrine', w: 20, c: ['#a8620d', '#f2a81d', '#ffe680'] },
        { n: 'Aquamarine', w: 20, c: ['#136b7d', '#26b4ca', '#aef3f6'] },
        { n: 'Ruby', w: 14, c: ['#7d1230', '#d62c4c', '#ff9fae'] },
        { n: 'Emerald', w: 12, c: ['#0f6b3a', '#2cc066', '#aaf8bb'] },
      ],
    },
    {
      id: 'form', label: 'Form', z: 10,
      options: [
        {
          n: 'Boulder', w: 24, a: { hy: 9, lx: 5, rx: 22 },
          parts: [
            { layer: 'bg', z: 1, x: 4, y: 25, p: ['.yyyyyyyyyyyyyyyyyy.', '...yyyyyyyyyyyyyy...'] },
            {
              x: 5, y: 9,
              p: [
                '.....33333322.....',
                '...334443333222...',
                '..33444433332222..',
                '.3334433333222221.',
                '333433333222222211',
                '333333332222222211',
                '333332222222222211',
                '333322222222322211',
                '333222222222222211',
                '332222222222222111',
                '332222222222222111',
                '322232222222222111',
                '322222222222221111',
                '222222222222211111',
                '222222222222111111',
                '.2222222222111111.',
                '..11111111111111..',
              ],
            },
          ],
        },
        {
          n: 'Menhir', w: 16, a: { hy: 7, lx: 7, rx: 20 },
          parts: [
            { layer: 'bg', z: 1, x: 6, y: 25, p: ['.yyyyyyyyyyyyyy.', '...yyyyyyyyyy...'] },
            {
              x: 7, y: 6,
              p: [
                '....3332......',
                '..33443322....',
                '.3344433222...',
                '.33443333222..',
                '3343333322221.',
                '33333322222211',
                '33332222222211',
                '33322222222211',
                '33322222222111',
                '33222222222111',
                '33222222222111',
                '33222232222111',
                '32222222222111',
                '32222222222111',
                '32222222222111',
                '32222222221111',
                '22222222221111',
                '22222222211111',
                '22222222111111',
                '11111111111111',
              ],
            },
          ],
        },
        {
          n: 'Slab', w: 16, a: { hy: 11, lx: 3, rx: 24 },
          parts: [
            { layer: 'bg', z: 1, x: 2, y: 25, p: ['.yyyyyyyyyyyyyyyyyyyyyy.', '...yyyyyyyyyyyyyyyyyy...'] },
            {
              x: 3, y: 11,
              p: [
                '......3333333322......',
                '...3344443333332222...',
                '.33344443333332222221.',
                '3334433333322222222211',
                '3333333222222222222211',
                '3333322222222222222211',
                '3333222222222222222111',
                '3332222222222222222111',
                '3322222222232222222111',
                '3322222222222222222111',
                '3222222222222222221111',
                '3222222222222222211111',
                '2222222222222222111111',
                '2222222222222221111111',
                '.11111111111111111111.',
              ],
            },
          ],
        },
        {
          n: 'Egg', w: 16, a: { hy: 7, lx: 6, rx: 21 },
          parts: [
            { layer: 'bg', z: 1, x: 5, y: 25, p: ['.yyyyyyyyyyyyyyyy.', '...yyyyyyyyyyyy...'] },
            {
              x: 6, y: 7,
              p: [
                '......3332......',
                '....33443322....',
                '...3344433222...',
                '..334443333222..',
                '..334433332222..',
                '.33443333322221.',
                '.33333332222221.',
                '3333333222222211',
                '3333322222222211',
                '3333222222222211',
                '3332222222222211',
                '3322222222222111',
                '3322222322222111',
                '3222222222222111',
                '3222222222221111',
                '3222222222221111',
                '2222222222211111',
                '.22222222221111.',
                '...1111111111...',
              ],
            },
          ],
        },
        {
          n: 'Knobbly', w: 14, a: { hy: 9, lx: 4, rx: 23 },
          parts: [
            { layer: 'bg', z: 1, x: 3, y: 25, p: ['.yyyyyyyyyyyyyyyyyyyy.', '...yyyyyyyyyyyyyyyy...'] },
            {
              x: 4, y: 8,
              p: [
                '...3332.......332...',
                '..334332.....33322..',
                '.33443322..33333222.',
                '3344433322333332222.',
                '33444333333333222211',
                '33443333333322222211',
                '33333333222222222211',
                '33333322222222222211',
                '.333322222222222211.',
                '.333222222222222211.',
                '33332222222222222211',
                '33322222222222222111',
                '33222222322222222111',
                '32222222222222221111',
                '32222222222222211111',
                '22222222222222111111',
                '.222222222221111111.',
                '..1111111111111111..',
              ],
            },
          ],
        },
        {
          n: 'Cut', w: 10, a: { hy: 8, lx: 6, rx: 21 },
          parts: [
            { layer: 'bg', z: 1, x: 5, y: 25, p: ['.yyyyyyyyyyyyyyyy.', '...yyyyyyyyyyyy...'] },
            {
              x: 6, y: 8,
              p: [
                '......4443......',
                '....44444333....',
                '..444444433333..',
                '4444444433333333',
                '3332222222222111',
                '3332222222222111',
                '3332222222222111',
                '3332222222222111',
                '3332222222222111',
                '3332222222222111',
                '3332222222222111',
                '3332222222222111',
                '3332222222222111',
                '3332222222222111',
                '3332222222222111',
                '3332222222222111',
                '.33222222222211.',
                '...1111111111...',
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'crack', label: 'Crack', z: 15,
      options: [
        { n: 'None', w: 12 },
        {
          n: 'Crown', w: 22, ay: 'hy', x: 9, y: -4,
          p: [
            '....c....',
            '...cb....',
            '.c.cba.c.',
            'cb.cba.cb',
            'cbacbacba',
            '0a00a00a0',
          ],
        },
        { n: 'Pocket', w: 14, x: 17, y: 20, p: ['.00.', '0cb0', '0ba0', '0aa0', '.00.'] },
        { n: 'Fissure', w: 14, ay: 'hy', x: 17, y: 2, p: ['0..', '.0.', '.0c', '0b.', '0..', '.0.', '..0'] },
        {
          n: 'Studs', w: 8, x: 7, y: 12,
          p: [
            '.cb...........',
            '.ba...........',
            '..............',
            '..............',
            '..............',
            '............cb',
            '............ba',
            '..............',
            '..............',
            '..cb..........',
            '..ba..........',
          ],
        },
        { n: 'Seam', w: 10, x: 7, y: 22, p: ['cbbcbbcbbcbbcb', 'aabaabaabaabaa'] },
      ],
    },
    {
      id: 'growth', label: 'Growth', z: 20,
      options: [
        { n: 'None', w: 40 },
        {
          n: 'Moss cap', w: 12, ay: 'hy', x: 9, y: -1,
          p: ['...NNNN...', '.NNNMNNNN.', 'NNMMNMMNNN', 'MNM.MM.MNM', 'M...M...M.'],
        },
        {
          n: 'Lichen', w: 8, x: 7, y: 11,
          p: [
            '..............',
            '..N...........',
            '.NYN..........',
            '..N.......Y...',
            '..........NY..',
            '..............',
            '..............',
            '..............',
            'N.............',
            'YN............',
            'N..........N..',
            '..........NYN.',
            '...........N..',
          ],
        },
        {
          n: 'Blossoms', w: 8, ay: 'hy', x: 11, y: -5,
          p: ['.P....', 'PYP...', '.PN.R.', '..NRYR', '..N.N.', '..NN..'],
        },
        {
          n: 'Ivy', w: 10, ax: 'lx', x: -1, y: 13,
          p: ['.NN', 'NMM', '..M', '.NM', 'NNM', '..M', '.NM', 'NNM', '..M', '..M', 'NNM', '.MM'],
        },
        {
          n: 'Toadstools', w: 8, ax: 'lx', x: -4, y: 21,
          p: ['.RRR.....', 'RWRRW.RR.', '..W..RWRR', '..W...W..', '..W...W..'],
        },
        {
          n: 'Snowcap', w: 8, ay: 'hy', x: 9, y: -1,
          p: ['...WWWW...', '.WWWWWWTW.', 'WWTWWWWWTW', 'T.W..WT..T'],
        },
      ],
    },
    {
      id: 'eyes', label: 'Eyes', z: 30,
      options: [
        { n: 'Pebble', w: 22, x: 10, y: 15, p: ['W0....W0', '00....00'] },
        {
          n: 'Googly', w: 12, x: 8, y: 13,
          p: ['.000....000.', '0WWW0..0WWW0', '0W0W0..0W0W0', '0WWW0..0WWW0', '.000....000.'],
        },
        { n: 'Sleepy', w: 14, x: 9, y: 15, p: ['0000..0000', '.00....00.'] },
        { n: 'Content', w: 14, x: 9, y: 15, p: ['.00....00.', '0..0..0..0'] },
        { n: 'Blushing', w: 12, x: 9, y: 15, p: ['.W0....W0.', '.00....00.', 'PP......PP'] },
        { n: 'Glint', w: 10, x: 10, y: 15, p: ['cb....cb', 'ba....ba'] },
        {
          n: 'Cyclops', w: 8, x: 11, y: 13,
          p: ['.0000.', '0WWWW0', '0WW0W0', '0W00W0', '0WWWW0', '.0000.'],
        },
        { n: 'Stern', w: 10, x: 9, y: 13, p: ['00......00', '.00....00.', '..W0..W0..', '..00..00..'] },
        { n: 'Triplet', w: 6, x: 9, y: 15, p: ['W0..W0..W0', '00..00..00'] },
        { n: 'Wink', w: 8, x: 10, y: 15, p: ['W0....0.', '00...0.0'] },
      ],
    },
    {
      id: 'mouth', label: 'Mouth', z: 30,
      options: [
        { n: 'None', w: 16 },
        { n: 'Smile', w: 20, x: 12, y: 19, p: ['0..0', '.00.'] },
        { n: 'Flat', w: 12, x: 12, y: 20, p: ['0000'] },
        { n: 'Oh', w: 10, x: 12, y: 19, p: ['.00.', '0000', '.00.'] },
        { n: 'Grin', w: 10, x: 11, y: 19, p: ['000000', '0WWWW0', '.0000.'] },
        { n: 'Blep', w: 10, x: 12, y: 19, p: ['0000', '.PP.', '..P.'] },
        { n: 'Wobble', w: 8, x: 11, y: 19, p: ['.0..0.', '0.00.0'] },
        { n: 'Moss moustache', w: 6, x: 10, y: 19, p: ['.NNNNNN.', 'NMMNNMMN', 'M......M'] },
      ],
    },
    {
      id: 'held', label: 'Held', z: 35,
      options: [
        { n: 'None', w: 20 },
        {
          n: 'Empty hands', w: 14,
          parts: [
            { ax: 'lx', x: -3, y: 18, p: ['..3', '.33', '332', '.2.'] },
            { ax: 'rx', x: 1, y: 18, p: ['2..', '22.', '211', '.1.'] },
          ],
        },
        {
          n: 'Key', w: 10,
          parts: [
            { ax: 'lx', x: -3, y: 18, p: ['..3', '.33', '332', '.2.'] },
            { ax: 'rx', x: 2, y: 10, p: ['.YY.', 'Y..Y', 'Y..C', '.YC.', '.Y..', '.Y..', '.YY.', '.Y..', '.YC.', '.Y..'] },
            { ax: 'rx', x: 1, y: 18, p: ['2..', '22.', '211', '.1.'] },
          ],
        },
        {
          n: 'Lantern', w: 10,
          parts: [
            { ax: 'lx', x: -3, y: 18, p: ['..3', '.33', '332', '.2.'] },
            { ax: 'rx', x: 1, y: 21, p: ['..0..', '.BBB.', 'BYWYB', 'BYYYB', '.BBB.'] },
            { ax: 'rx', x: 1, y: 18, p: ['2..', '22.', '211', '.1.'] },
          ],
        },
        {
          n: 'Pickaxe', w: 8,
          parts: [
            { ax: 'lx', x: -3, y: 18, p: ['..3', '.33', '332', '.2.'] },
            { ax: 'rx', x: 0, y: 12, p: ['.TTTSS.', 'T..B..S', '...B...', '...B...', '...B...', '...B...', '...C...'] },
            { ax: 'rx', x: 1, y: 18, p: ['2..', '22.', '211', '.1.'] },
          ],
        },
        {
          n: 'Balloon', w: 8,
          parts: [
            { ax: 'lx', x: -3, y: 18, p: ['..3', '.33', '332', '.2.'] },
            { ax: 'rx', x: -2, y: 2, p: ['.RRR.', 'RWRRR', 'RRRRR', 'RRRRU', '.RRU.', '..U..'] },
            { ax: 'rx', x: 0, y: 8, layer: 'fx', p: ['0.', '.0', '.0', '0.', '0.', '.0', '.0', '0.', '.0', '.0'] },
            { ax: 'rx', x: 1, y: 18, p: ['2..', '22.', '211', '.1.'] },
          ],
        },
        {
          n: 'Flower', w: 10,
          parts: [
            { ax: 'lx', x: -3, y: 18, p: ['..3', '.33', '332', '.2.'] },
            { ax: 'rx', x: 1, y: 12, p: ['.P.', 'PYP', '.P.', '.M.', '.M.', '.M.', '.M.'] },
            { ax: 'rx', x: 1, y: 18, p: ['2..', '22.', '211', '.1.'] },
          ],
        },
        {
          n: 'Mug', w: 8,
          parts: [
            { ax: 'lx', x: -3, y: 18, p: ['..3', '.33', '332', '.2.'] },
            { ax: 'rx', x: 1, y: 18, p: ['2..', '22.', '211', '.1.'] },
            { ax: 'rx', x: 2, y: 17, p: ['WWW.', 'WWWT', 'RRRT', 'WWW.'] },
            { ax: 'rx', x: 2, y: 13, layer: 'fx', p: ['.W.', 'W..', '.W.', '..W'] },
          ],
        },
      ],
    },
    {
      id: 'headwear', label: 'Headwear', z: 40,
      options: [
        { n: 'None', w: 34 },
        {
          n: 'Beanie', w: 10, ay: 'hy', x: 8, y: -5,
          p: ['.....WW.....', '...RRRRRR...', '..RRRRRRRU..', '.RRRRRRRRRU.', 'URURURURURUR', 'RURURURURURU'],
        },
        {
          n: 'Nest', w: 8, ay: 'hy', x: 8, y: -3,
          p: ['....WW.TW...', '...WWWTWWT..', '.CBWWWWWWBC.', 'CBCBCBCBCBCB', '.BCBCBCBCBC.'],
        },
        {
          n: 'Sprout', w: 10, ay: 'hy', x: 10, y: -5,
          p: ['NN...NN', 'NMN.NMM', '.NNMNM.', '...M...', '...M...', '..MMM..'],
        },
        {
          n: 'Candle', w: 6,
          parts: [
            { ay: 'hy', x: 12, y: -4, p: ['.0.', 'WWT', 'WWT', 'WWT', 'WWT'] },
            { ay: 'hy', x: 12, y: -7, layer: 'fx', p: ['.O.', 'OYO', 'OYO'] },
          ],
        },
        {
          n: 'Leaf', w: 8, ay: 'hy', x: 8, y: -4,
          p: ['...NNNNN...', '.NNNNNNNNM.', 'NNNNNMNNNMM', '..MM.M.MM..', '.....M.....'],
        },
        {
          n: 'Frog', w: 6, ay: 'hy', x: 10, y: -5,
          p: ['.NN..NN.', 'NW0NNW0N', 'MNNNNNNM', 'MN0000NM', 'MMMMMMMM', '.M.MM.M.'],
        },
        {
          n: 'Straw hat', w: 8, ay: 'hy', x: 7, y: -4,
          p: ['...YYYYYYY....', '...RRRRRRR....', 'YYYYYYYYYYYYYC', '.CCCCCCCCCCCC.'],
        },
      ],
    },
  ],
  clashes: [
    { if: ['crack', ['Crown']], set: ['headwear', 'None'] },
    { if: ['crack', ['Crown']], set: ['growth', 'None'], from: ['Moss cap', 'Snowcap', 'Blossoms'] },
    { if: ['headwear', '*'], set: ['growth', 'None'], from: ['Blossoms', 'Snowcap'] },
    { if: ['growth', ['Toadstools']], set: ['held', 'None'], from: ['Lantern'] },
  ],
};
