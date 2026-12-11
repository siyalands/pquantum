// Direction C: Mothkin
// Night-flying moth folk, shown as a bust with their wings open behind them.
// Grid 24x24. Light from the top left.
// Chars: '.' transparent, '0' outline, a-c fur ramp (dark..light),
// 1-3 wing ramp (dark..light), x-y night ramp (base, pattern), capitals fixed.
// Wings and wing marks are stored as mirrored left halves (mx: 1).
// Wing marks use clip: 1, so they only land on pixels a wing already covers.
const MOTH_HAND = { x: 16, y: 19, p: ['bb', 'ba'] };

DIRECTIONS.mothkin = {
  name: 'Mothkin',
  size: 24,
  idea:
    'Night-flying moth folk drawn as a bust, wings open behind them like a cloak, big glossy eyes and a fuzzy collar. Wing shape, wing colour and wing markings mix freely, so most of the variety lives in the silhouette behind the face; one of the markings is a pair of keyholes.',
  note: 'fur (6), wing (7) and night (5) are swappable ramps; wings and markings are stored as mirrored halves, markings are clipped to the wing.',
  fixed: {
    0: '#1d1630',
    W: '#fbf7ef',
    L: '#fff2a8',
    Y: '#ffc44d',
    O: '#ef8530',
    R: '#d8423a',
    G: '#3f8a46',
    N: '#8ccf5a',
    B: '#6a4a32',
    P: '#ff8fb0',
    T: '#3fd0c9',
    U: '#1f7f86',
  },
  slots: [
    {
      id: 'night', label: 'Sky', ramp: 'xy',
      options: [
        { n: 'Midnight', w: 26, c: ['#151c3b', '#24315e'] },
        { n: 'Plum', w: 22, c: ['#2a1838', '#43275a'] },
        { n: 'Forest', w: 20, c: ['#10261f', '#1e3f31'] },
        { n: 'Dawn', w: 16, c: ['#ecd1c0', '#dbb5a4'] },
        { n: 'Mist', w: 16, c: ['#c9d3dc', '#b0bdca'] },
      ],
    },
    {
      id: 'scene', label: 'Scene', layer: 'bg', z: 0,
      options: [
        { n: 'Plain', w: 22, fill: 'x' },
        {
          n: 'Stars', w: 20, fill: 'x', tile: [0, 0, 24, 24],
          p: ['........', '.y......', '.....L..', '........', '..y.....', '......y.', '........', '...y....'],
        },
        {
          n: 'Moon', w: 16, fill: 'x', x: 15, y: 1,
          p: ['..LLLL..', '.LLLLLy.', 'LLLLLLLy', 'LLLLLLyy', 'LLLLLLyy', 'LLLLLyyy', '.LLLyyy.', '..yyyy..'],
        },
        {
          n: 'Lamp glow', w: 14, fill: 'x', x: 2, y: 0,
          p: [
            '......yyyyyyyy......',
            '....yy........yy....',
            '...y............y...',
            '..y..............y..',
            '.y................y.',
            '.y................y.',
            'y..................y',
            'y..................y',
            'y..................y',
            'y..................y',
            'y..................y',
            '.y................y.',
            '.y................y.',
            '..y..............y..',
            '...y............y...',
            '....yy........yy....',
            '......yyyyyyyy......',
          ],
        },
        {
          n: 'Fireflies', w: 14, fill: 'x',
          p: ['.....................L..', '..Y.....................', '........................', '.....................Y..', 'L.......................', '........................', '......................L.', '.Y......................'],
          x: 0, y: 2,
        },
        {
          n: 'Leaves', w: 14, fill: 'x',
          parts: [
            { x: 0, y: 0, p: ['yyyy..', 'yyy.y.', 'yy..yy', 'y.yy..', '.yy...', 'y.....'] },
            { x: 18, y: 18, p: ['.....y', '...yy.', '..yy.y', 'yy..yy', '.y.yyy', '..yyyy'] },
          ],
        },
      ],
    },
    {
      id: 'fur', label: 'Fur', ramp: 'abc',
      options: [
        { n: 'Cream', w: 22, c: ['#b39a78', '#dcc6a0', '#f6ebd3'] },
        { n: 'Ash', w: 18, c: ['#6c6776', '#9893a1', '#cdc8d3'] },
        { n: 'Rust', w: 16, c: ['#8a4a2a', '#c27242', '#eaa76e'] },
        { n: 'Rose', w: 14, c: ['#a0526a', '#d27f95', '#f4b8c6'] },
        { n: 'Mint', w: 14, c: ['#4f8a78', '#7cbaa3', '#bde8d5'] },
        { n: 'Charcoal', w: 16, c: ['#3a3644', '#5a5563', '#827d8c'] },
      ],
    },
    {
      id: 'wingcolour', label: 'Wing colour', ramp: '123',
      options: [
        { n: 'Luna', w: 14, c: ['#4f8a5e', '#8fcf8a', '#d2f3b9'] },
        { n: 'Sunset', w: 16, c: ['#a3402f', '#e07a3c', '#f8c46c'] },
        { n: 'Dusk', w: 16, c: ['#4b3a7a', '#7a62b8', '#b9a3ea'] },
        { n: 'Sky', w: 14, c: ['#2f6a9a', '#5aa0d0', '#a8dcf2'] },
        { n: 'Bark', w: 16, c: ['#5a4636', '#8a6e52', '#c0a37f'] },
        { n: 'Rose', w: 12, c: ['#8e2f52', '#d0567e', '#f3a1bd'] },
        { n: 'Ivory', w: 12, c: ['#9f9b8a', '#d6d2bd', '#faf7ea'] },
      ],
    },
    {
      id: 'wings', label: 'Wings', z: 5,
      options: [
        {
          n: 'Broad', w: 40, x: 0, y: 3, mx: 1,
          p: [
            '13..........',
            '1233........',
            '122233......',
            '12222333....',
            '1222222333..',
            '122222222233',
            '122222222222',
            '112222222222',
            '.11122222222',
            '..1111111122',
            '.12233222222',
            '122332222222',
            '122222222222',
            '122222222222',
            '.12222222222',
            '.11222222222',
            '..112222222.',
            '...1111111..',
          ],
        },
        {
          n: 'Swept', w: 30, x: 0, y: 6, mx: 1,
          p: [
            '.....1133333',
            '...113322222',
            '.11332222222',
            '133222222222',
            '122222222222',
            '.11122222222',
            '....11122222',
            '......112222',
            '.....1222222',
            '.....1222222',
            '......122222',
            '.......11111',
          ],
        },
        {
          n: 'Tailed', w: 30, x: 0, y: 3, mx: 1,
          p: [
            '............',
            '..133.......',
            '.12233......',
            '1222233.....',
            '12222233....',
            '122222233...',
            '122222222333',
            '122222222222',
            '.12222222222',
            '..1111222222',
            '...122222222',
            '...122222222',
            '...12222222.',
            '....1222222.',
            '....122222..',
            '....12222...',
            '....1222....',
            '....122.....',
            '....122.....',
            '....12......',
            '.....1......',
          ],
        },
      ],
    },
    {
      id: 'marks', label: 'Wing marks', z: 6,
      options: [
        { n: 'None', w: 24 },
        {
          n: 'Eyespots', w: 18, x: 0, y: 6, mx: 1, clip: 1,
          p: ['............', '..333.......', '.3001.......', '.3W01.......', '..111.......', '............', '............', '............', '...333......', '..3W01......', '..3001......', '...111......'],
        },
        {
          n: 'Keyholes', w: 12, x: 0, y: 6, mx: 1, clip: 1,
          p: ['..33........', '.3003.......', '.3003.......', '..00........', '.3003.......', '.3333.......', '............', '............', '............', '...33.......', '..3003......', '...33.......'],
        },
        {
          n: 'Bands', w: 16, x: 0, y: 3, mx: 1, clip: 1,
          p: ['............', '............', '............', '............', '............', '333333333333', '111111111111', '............', '............', '............', '............', '111111111111', '333333333333', '............', '............', '111111111111'],
        },
        {
          n: 'Speckles', w: 16, x: 0, y: 3, mx: 1, clip: 1,
          p: ['............', '............', '..W.........', '....3.......', '.3.....W....', '...W........', '......3.....', '.3..........', '............', '............', '............', '..3.W.......', '.....3......', '..W.........', '....3.......'],
        },
        {
          n: 'Veins', w: 14, x: 0, y: 3, mx: 1, clip: 1,
          p: ['............', '.1..........', '..1.........', '..11........', '...1.1......', '.1..1.1.....', '..1..11.....', '...1...1....', '............', '............', '.1..........', '..11........', '....11......', '..1...1.....', '...1........', '....1.......'],
        },
        {
          n: 'Ember edge', w: 10, x: 0, y: 3, mx: 1, clip: 1,
          p: ['OY..........', 'OYY.........', 'OO.YY.......', 'O....YY.....', 'O......YY...', 'O........OO.', 'O...........', 'OO..........', '.OOO........', '............', '.O..........', 'O...........', 'O...........', 'O...........', '.O..........', '.OO.........', '..OOO.......', '...OOOOO....'],
        },
      ],
    },
    {
      id: 'antennae', label: 'Antennae', z: 7, layer: 'fx',
      options: [
        { n: 'Feathered', w: 26, x: 0, y: 0, mx: 1, p: ['...cb.......', '..c.bc......', '...c.bc.....', '....c.bc....', '.......b....'] },
        { n: 'Clubbed', w: 18, x: 0, y: 0, mx: 1, p: ['..cc........', '..cb........', '...b........', '....b.......', '.....b......', '......b.....'] },
        { n: 'Curled', w: 16, x: 0, y: 0, mx: 1, p: ['..cbb.......', '.c..b.......', '.c.c........', '..cc.b......', '......b.....', '.......b....'] },
        { n: 'Long', w: 14, x: 0, y: 0, mx: 1, p: ['b...........', '.b..........', '..b.........', '...b........', '....bb......', '......b.....'] },
        { n: 'Plumes', w: 12, x: 0, y: 0, mx: 1, p: ['.cbcb.......', 'cbcbcb......', '.cbcbcb.....', '..c.bcbc....', '......bb....'] },
        { n: 'Stubs', w: 10, x: 0, y: 2, mx: 1, p: ['......cc....', '.......b....', '.......b....'] },
      ],
    },
    {
      id: 'body', label: 'Body', z: 10,
      options: [
        {
          n: 'Fluffy', w: 40,
          parts: [
            { x: 8, y: 16, p: ['cbbbbbba', 'bbbbbbaa', 'abbbbaaa', 'cbbbbbba', 'bbbbbbaa', 'abbbbaaa', 'cbbbbbba', 'bbbbbbaa'] },
            { x: 7, y: 5, p: ['..c.ccb.b.', '.cccccbbb.', 'ccccbbbbbb', 'cccbbbbbba', 'ccbbbbbbba', 'cbbbbbbbaa', 'bbbbbbbbaa', '.abbbbbaa.'] },
            { x: 3, y: 12, p: ['..c..cc.cc.cb..b..', '.ccccccccccccbbb..', 'cccccccccccccbbbb.', 'ccccccccccccbbbbba', '.cccccccccccbbbba.', '..cc.ccc.cbb.bb.a.'] },
          ],
        },
        {
          n: 'Sleek', w: 30,
          parts: [
            { x: 8, y: 15, p: ['cbbbbbba', ...['cbbbbbba', 'bbbbbbaa', 'abbbbaaa', 'cbbbbbba', 'bbbbbbaa', 'abbbbaaa', 'cbbbbbba', 'bbbbbbaa']] },
            { x: 7, y: 5, p: ['...cccbb..', '.cccccbbb.', 'ccccbbbbbb', 'cccbbbbbba', 'ccbbbbbbba', 'cbbbbbbbaa', 'bbbbbbbbaa', '.abbbbbaa.'] },
            { x: 6, y: 12, p: ['.cccccccbbb.', 'cccccccbbbba', '.c.cc.cb.ba.'] },
          ],
        },
        {
          n: 'Tufted', w: 30,
          parts: [
            { x: 8, y: 16, p: ['cbbbbbba', 'bbbbbbaa', 'abbbbaaa', 'cbbbbbba', 'bbbbbbaa', 'abbbbaaa', 'cbbbbbba', 'bbbbbbaa'] },
            { x: 6, y: 3, p: ['c..........b', 'cc........bb', '.ccc.cc.bbb.', '..cccccbbb..', '.cccccbbbbb.', '.ccccbbbbbba', '.cccbbbbbbba', '.ccbbbbbbbba', '.cbbbbbbbbaa', '.bbbbbbbbbaa', '..abbbbbbaa.'] },
            { x: 3, y: 12, p: ['..c..cc.cc.cb..b..', '.ccccccccccccbbb..', 'cccccccccccccbbbb.', 'ccccccccccccbbbbba', '.cccccccccccbbbba.', '..cc.ccc.cbb.bb.a.'] },
          ],
        },
      ],
    },
    {
      id: 'outfit', label: 'Outfit', z: 12,
      options: [
        { n: 'None', w: 30 },
        {
          n: 'Scarf', w: 14,
          parts: [
            { x: 6, y: 15, p: ['RRWRRWRRWRRU', '.UUUUUUUUUU.'] },
            { x: 14, y: 17, p: ['RW', 'WR', 'RW', 'UU'] },
          ],
        },
        { n: 'Cloak', w: 14, x: 5, y: 16, p: ['.OBBBYYBBBBO..', 'OBBB.YY..BBBO.', 'BBB......BBBB.', 'BBO.......BBB.', 'BBO.......OBB.', 'BO.........BB.', 'BO.........OB.', 'BO.........OB.'] },
        { n: 'Sweater', w: 7, x: 8, y: 16, p: ['TTTTTTTU', 'TWTWTWUU', 'TTTTTTUU', 'TTTTTUUU', 'TTTTTUUU', 'WTWTWTWU', 'TTTTTUUU', 'TTTTUUUU'] },
        { n: 'Beads', w: 12, x: 8, y: 16, p: ['T......T', '.O....O.', '..YTTY..', '...OO...'] },
        { n: 'Satchel', w: 10, parts: [{ x: 8, y: 16, p: ['......B.', '.....B..', '....B...', '...B....', '..B.....', '.B......'] }, { x: 5, y: 21, p: ['BBBB', 'BYBB', 'BBBB'] }] },
        { n: 'Bow', w: 10, x: 9, y: 15, p: ['RR..RR', 'RRRRRR', 'RR..RR'] },
      ],
    },
    {
      id: 'eyes', label: 'Eyes', z: 20,
      options: [
        { n: 'Glossy', w: 26, x: 6, y: 8, p: ['.00......00.', '0W00....0W00', '0000....0000', '.00......00.'] },
        { n: 'Amber', w: 16, x: 6, y: 8, p: ['.OO......OO.', 'OWYO....OWYO', 'OYYO....OYYO', '.OO......OO.'] },
        { n: 'Teal', w: 14, x: 6, y: 8, p: ['.UU......UU.', 'UWTU....UWTU', 'UTTU....UTTU', '.UU......UU.'] },
        { n: 'Sleepy', w: 14, x: 6, y: 8, p: ['.cc......cc.', 'cccc....cccc', '0000....0000', '.00......00.'] },
        { n: 'Starry', w: 10, x: 6, y: 8, p: ['.00......00.', '0W00....00W0', '00L0....0L00', '.00......00.'] },
        { n: 'Ringed', w: 10, x: 6, y: 8, p: ['.WW......WW.', 'W00W....W00W', 'W00W....W00W', '.WW......WW.'] },
        { n: 'Rosy', w: 10, parts: [{ x: 6, y: 8, p: ['.00......00.', '0W00....0W00', '0000....0000', '.00......00.'] }, { x: 7, y: 12, p: ['P........P'] }] },
      ],
    },
    {
      id: 'mouth', label: 'Mouth', z: 21,
      options: [
        { n: 'None', w: 30 },
        { n: 'Smile', w: 24, x: 10, y: 11, p: ['0..0', '.00.'] },
        { n: 'Oh', w: 14, x: 11, y: 11, p: ['00', '00'] },
        { n: 'Fangs', w: 10, x: 10, y: 11, p: ['0000', 'W..W'] },
        { n: 'Grin', w: 12, x: 10, y: 11, p: ['0000', '.WW.'] },
        { n: 'Proboscis', w: 10, x: 11, y: 11, p: ['0.', '0.', '.0'] },
      ],
    },
    {
      id: 'held', label: 'Held', z: 15,
      options: [
        { n: 'None', w: 30 },
        { n: 'Lantern', w: 14, parts: [{ x: 16, y: 18, p: ['..0..', '.BBB.', 'BLYLB', 'BYLYB', '.BBB.'] }, { x: 16, y: 17, p: ['bb', 'ba'] }] },
        { n: 'Candle', w: 10, parts: [{ x: 17, y: 15, p: ['W', 'W', 'W', 'W', 'W'] }, { x: 16, y: 12, layer: 'fx', p: ['.O.', 'OYO', '.Y.'] }, MOTH_HAND] },
        { n: 'Teacup', w: 10, parts: [{ x: 16, y: 18, p: ['WWWW.', 'WTTWW', 'WWWW.', '.WW..'] }, { x: 16, y: 15, layer: 'fx', p: ['.W.', 'W..', '.W.'] }] },
        { n: 'Key', w: 10, parts: [{ x: 17, y: 11, p: ['.YY.', 'Y..Y', '.YY.', '.Y..', '.YO.', '.Y..', '.YO.', '.Y..'] }, MOTH_HAND] },
        { n: 'Leaf parasol', w: 8, parts: [{ x: 14, y: 2, p: ['...NNNN..', '.NNNNNNNN', 'NNNGNNNGN', 'N.G..G..N'] }, { x: 17, y: 6, p: ['G', 'G', 'G', 'G', 'G', 'G', 'G', 'G', 'G', 'G', 'G', 'G', 'G'] }, MOTH_HAND] },
        { n: 'Berry', w: 8, parts: [{ x: 16, y: 16, p: ['.NG.', 'RRRR', 'RWRR', 'RRRR', '.RR.'] }] },
      ],
    },
    {
      id: 'hat', label: 'Hat', z: 25,
      options: [
        { n: 'None', w: 50 },
        { n: 'Acorn cap', w: 12, x: 7, y: 2, p: ['....B.....', '..BBBBBB..', '.BOBOBOBB.', 'BBBBBBBBBB'] },
        { n: 'Flower', w: 12, x: 13, y: 4, p: ['.P.', 'PYP', '.P.'] },
        { n: 'Nightcap', w: 10, x: 6, y: 2, p: ['.....TTTU...', '...TTTTTTUU.', '..TTTTTTTTUW', '.WWWWWWWWWW.'] },
        { n: 'Toadstool', w: 8, x: 7, y: 1, p: ['...RRRR...', '.RRWRRRWR.', 'RRRRRRRRRR', '...WWWW...'] },
        { n: 'Sprig', w: 8, x: 9, y: 1, p: ['N...N', 'NN.NG', '.NGG.', '..G..', '..G..'] },
      ],
    },
  ],
  clashes: [
    { if: ['hat', '*'], set: ['antennae', 'Stubs'], from: ['Plumes'] },
    { if: ['held', ['Leaf parasol']], set: ['hat', 'None'], from: ['Nightcap', 'Toadstool'] },
    { if: ['outfit', ['Cloak']], set: ['held', 'None'], from: ['Berry'] },
  ],
};
