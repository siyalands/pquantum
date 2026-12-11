// Builds the review sheets (wall.png, tiers.png, large.png, thumbs.png, nolevel.png, fonts.png, sealed.png)
// with headless Chrome. Usage: node tools/render.js [sheet ...]
// Each token is placed as <img src="data:image/svg+xml..."> so it is rasterised the way a marketplace would.
const fs = require("fs"), path = require("path"), os = require("os"), { execFileSync } = require("child_process");
const G = require("../generator.js"), TR = require("../data/traits.js");
const OUT = path.join(__dirname, ".."), TMP = fs.mkdtempSync(path.join(os.tmpdir(), "pqterm-"));
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

function rng(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const R = rng(20261211);
const rb = () => Math.floor(R() * 256);
function seed(force) { const s = force ? force.slice() : []; for (let i = s.length; i < 32; i++) s.push(rb()); return "0x" + s.map(v => v.toString(16).padStart(2, "0")).join(""); }
// first draw value that selects entry `idx` of a slot
function draw(slot, idx, off) { let a = 0; for (let i = 0; i < idx; i++) a += slot.values[i].weight; return a + (off || 0); }
function force(o) { // {tier, readout, chrome, ...} -> forced seed bytes (rejection sampling through the real pick)
  for (;;) {
    const sd = seed(), t = G.traitIndexRaw(G.seedBytes(sd));
    if (Object.keys(o).every(k => o[k] == null || t[k] === o[k])) return G.seedBytes(sd);
    // speed up the rare tier: fix bytes 0-1 by search first
  }
}
function token(id, sd) {
  let e = 0; while (id > 8 * (2 ** (e + 1) - 1)) e++;
  return { tokenId: id, seed: sd, revealed: true, fallbackSeed: false, level: 54 + 2 * e + Math.floor(R() * R() * 9), epoch: e,
    mintedAt: 1799971200 + id * 61 + Math.floor(R() * 40), mintBlock: 25180000 + id * 5 + Math.floor(R() * 4) };
}
const img = (svg, px) => `<img width="${px}" height="${px}" src="data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}">`;
function shoot(name, w, h, html) {
  const f = path.join(TMP, name + ".html");
  fs.writeFileSync(f, `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#2a2a2e}body{width:${w}px;height:${h}px;overflow:hidden}img{display:block}.g{display:grid;gap:var(--gap);padding:var(--gap)}.l{font:13px Menlo,monospace;color:#aaa;padding:2px 0 0}</style>${html}`);
  execFileSync(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1", `--window-size=${w},${h}`, `--screenshot=${path.join(OUT, name + ".png")}`, "file://" + f], { stdio: "ignore" });
  console.log(name + ".png", w + "x" + h);
}
function sheet(name, toks, cols, px, gap, opts) {
  const rows = Math.ceil(toks.length / cols);
  shoot(name, cols * px + (cols + 1) * gap, rows * px + (rows + 1) * gap,
    `<div class="g" style="--gap:${gap}px;grid-template-columns:repeat(${cols},${px}px)">${toks.map(t => img(G.render(t, opts), px)).join("")}</div>`);
}

const want = process.argv.slice(2), on = n => !want.length || want.includes(n);

const wallToks = []; for (let i = 0; i < 72; i++) wallToks.push(token(1 + Math.floor(R() * 9000), seed()));
if (on("wall")) sheet("wall", wallToks.slice(0, 64), 8, 250, 10);
if (on("thumbs")) sheet("thumbs", wallToks, 12, 120, 8);

if (on("tiers")) {
  const toks = [];
  for (let tier = 0; tier < 6; tier++) for (let c = 0; c < 6; c++) {
    const o = { tier, readout: [0, 1, 2, 3, 0, 1][c], chrome: [0, 1, 2, 3, 4, 2][c], effect: [0, 0, 1, 2, 3, 0][c], polarity: c === 5 ? 1 : 0 };
    toks.push(token(1 + Math.floor(R() * 9000), seed(force(o))));
  }
  sheet("tiers", toks, 6, 320, 12);
}
if (on("large")) {
  const pickT = [
    { tier: 0, readout: 0, chrome: 1, effect: 0, polarity: 0, cursor: 0, prompt: 0 },
    { tier: 2, readout: 1, chrome: 2, effect: 1, polarity: 0, cursor: 1, prompt: 1 },
    { tier: 3, readout: 2, chrome: 3, effect: 0, polarity: 0, cursor: 3, prompt: 3 },
    { tier: 5, readout: 3, chrome: 4, effect: 2, polarity: 0, cursor: 0, prompt: 4 }];
  sheet("large", pickT.map((o, i) => token([417, 1016, 2731, 6044][i], seed(force(o)))), 2, 1000, 20);
}
if (on("large2")) {
  const pickT = [
    { tier: 1, readout: 3, chrome: 0, effect: 3, polarity: 0, cursor: 2, prompt: 2 },
    { tier: 4, readout: 0, chrome: 2, effect: 0, polarity: 0, cursor: 0, prompt: 5 },
    { tier: 1, readout: 1, chrome: 1, effect: 0, polarity: 1, cursor: 0, prompt: 0 },
    { tier: 5, readout: 0, chrome: 1, effect: 0, polarity: 0, cursor: 1, prompt: 6 }];
  sheet("large2", pickT.map((o, i) => token([58, 311, 4090, 9000][i], seed(force(o)))), 2, 1000, 20);
}
if (on("nolevel")) {
  const t = token(417, seed(force({ tier: 2, readout: 0, chrome: 1, effect: 0, polarity: 0 })));
  shoot("nolevel", 2060, 1040, `<div class="g" style="--gap:20px;grid-template-columns:repeat(2,1000px)">${img(G.render(t), 1000)}${img(G.render(t, { showLevel: false }), 1000)}</div>`);
}
if (on("sealed")) {
  const a = token(7731, seed()); a.revealed = false;
  const b = token(7732, seed(force({ tier: 1, readout: 2, effect: 0, polarity: 0 }))); b.fallbackSeed = true;
  const c = token(131000, seed(force({ tier: 0, readout: 1, effect: 0, polarity: 0 }))); c.level = 256;
  sheet("sealed", [a, b, c], 3, 700, 14);
}
if (on("fonts")) {
  const t = token(2731, seed(force({ tier: 0, readout: 2, chrome: 2, effect: 0, polarity: 0 })));
  const fonts = ["Menlo", "Courier New", "Andale Mono", "PT Mono", "Monaco", "Helvetica"];
  shoot("fonts", 3 * 700 + 4 * 14, 2 * 700 + 3 * 14, `<div class="g" style="--gap:14px;grid-template-columns:repeat(3,700px)">${fonts.map(f => img(G.render(t, { font: f }), 700)).join("")}</div>`);
}
fs.rmSync(TMP, { recursive: true, force: true });
