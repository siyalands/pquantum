#!/usr/bin/env node
// Writes art/terminal/onchain/: SVGs taken from the tokenURI of the SOLIDITY renderer (src/Renderer.sol), and
// their PNGs. Nothing here is drawn by the JS generator: the script runs the forge test that prints the
// contract's tokenURI for the sample vectors of test/fixtures/renderer.json, decodes the two base64 layers,
// and saves what it finds. It then compares each file with the JS reference and fails on any difference.
//
//     node contracts/core/tools/extract_renderer_samples.js          SVG + PNG (PNG needs Google Chrome)
//     node contracts/core/tools/extract_renderer_samples.js --svg    SVG only
"use strict";
const fs = require("fs"), path = require("path"), os = require("os"), { execFileSync } = require("child_process");
const CORE = path.join(__dirname, ".."), ART = path.join(CORE, "..", "..", "art", "terminal");
const OUT = path.join(ART, "onchain");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const G = require(path.join(ART, "generator.js"));
const fixture = JSON.parse(fs.readFileSync(path.join(CORE, "test", "fixtures", "renderer.json"), "utf8"));

const log = execFileSync("forge", ["test", "--match-test", "test_renderer_printSamples", "-vv"], { cwd: CORE, encoding: "utf8", maxBuffer: 1 << 28 });
const uris = {};
for (const line of log.split("\n")) {
  const m = line.match(/^\s*SAMPLE (\d+) (data:application\/json;base64,\S+)\s*$/);
  if (m) uris[m[1]] = m[2];
}
const b64 = s => Buffer.from(s, "base64").toString("latin1");
fs.mkdirSync(OUT, { recursive: true });
const made = [];
fixture.samples.forEach((index, n) => {
  const uri = uris[index];
  if (!uri) throw new Error("the test did not print vector " + index);
  const json = JSON.parse(b64(uri.slice("data:application/json;base64,".length)));
  const svg = b64(json.image.slice("data:image/svg+xml;base64,".length));
  const token = {
    tokenId: fixture.tokenId[index], seed: fixture.seed[index], revealed: fixture.revealed[index], fallbackSeed: fixture.fallbackSeed[index],
    level: fixture.level[index], epoch: fixture.epoch[index], mintedAt: fixture.mintedAt[index], mintBlock: fixture.mintBlock[index]
  };
  if (svg !== G.render(token) || uri !== G.tokenURI(token)) throw new Error("vector " + index + ": the contract and generator.js differ");
  const name = String(n + 1).padStart(2, "0") + "-" + fixture.sampleNames[n];
  fs.writeFileSync(path.join(OUT, name + ".svg"), svg);
  fs.writeFileSync(path.join(OUT, name + ".json"), JSON.stringify({ vector: index, token, name: json.name, attributes: json.attributes }, null, 1) + "\n");
  made.push({ name, svg, json });
  console.log(name + ".svg", svg.length, "bytes;", json.attributes.map(a => a.value).join(" / "));
});
if (process.argv[2] === "--svg") process.exit(0);

// PNGs: each SVG as an <img>, the way a marketplace rasterises it
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "pqonchain-"));
function shoot(file, w, h, html) {
  const f = path.join(TMP, "page.html");
  fs.writeFileSync(f, `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#2a2a2e}body{width:${w}px;height:${h}px;overflow:hidden}img{display:block}.g{display:grid;gap:10px;padding:10px}</style>${html}`);
  execFileSync(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1", `--window-size=${w},${h}`, `--screenshot=${file}`, "file://" + f], { stdio: "ignore" });
}
const img = (svg, px) => `<img width="${px}" height="${px}" src="data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}">`;
for (const m of made) { shoot(path.join(OUT, m.name + ".png"), 1000, 1000, img(m.svg, 1000)); console.log(m.name + ".png"); }
const cols = 5, px = 400, rows = Math.ceil(made.length / cols);
shoot(path.join(OUT, "sheet.png"), cols * px + (cols + 1) * 10, rows * px + (rows + 1) * 10,
  `<div class="g" style="grid-template-columns:repeat(${cols},${px}px)">${made.map(m => img(m.svg, px)).join("")}</div>`);
console.log("sheet.png");
fs.rmSync(TMP, { recursive: true, force: true });
