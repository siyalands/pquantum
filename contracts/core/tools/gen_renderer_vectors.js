#!/usr/bin/env node
// Writes test/fixtures/renderer.json: the differential vectors for src/Renderer.sol, computed with the JS
// reference renderer art/terminal/generator.js. Deterministic (fixed PRNG seed). Run from anywhere:
//
//     node contracts/core/tools/gen_renderer_vectors.js            write the fixture
//     node contracts/core/tools/gen_renderer_vectors.js --check    exit 1 if the committed fixture is stale
//     node contracts/core/tools/gen_renderer_vectors.js --svg 17   print the reference SVG of vector 17
//     node contracts/core/tools/gen_renderer_vectors.js --json 17  print the reference JSON of vector 17
//
// For every vector the fixture holds the IRenderer.TokenData fields and the SHA-256 of the reference SVG and of
// the reference tokenURI (the test hashes the contract's output with the sha256 precompile), their lengths, and
// the trait indices after the clash rules. Vectors 0 and 1 (one sealed, one revealed) are also what the deploy
// script of contracts/integration checks a deployed renderer against (SPEC 27.3 step 2).
"use strict";
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const ART = path.join(__dirname, "..", "..", "..", "art", "terminal");
const G = require(path.join(ART, "generator.js")), TR = require(path.join(ART, "data", "traits.js"));
const OUT = path.join(__dirname, "..", "test", "fixtures", "renderer.json");

// mulberry32, as in art/terminal/tools/render.js
function rng(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const R = rng(20261211);
const ri = n => Math.floor(R() * n);
const hex = b => "0x" + b.map(v => v.toString(16).padStart(2, "0")).join("");
const randomBytes = () => { const b = []; for (let i = 0; i < 32; i++) b.push(ri(256)); return b; };
const SLOTS = ["tier", "readout", "chrome", "effect", "polarity", "cursor", "prompt"];

// A seed whose RAW slot values (before the clash rules) are the ones asked for; the other bytes come from `base`.
function forced(want, base) {
  const b = (base || randomBytes()).slice();
  for (const k of SLOTS) {
    if (want[k] == null) continue;
    const slot = TR[k], pos = slot.bytes;
    for (let tries = 0; ; tries++) {
      if (tries > 1e7) throw new Error("cannot force " + k);
      if (G.traitIndexRaw(b)[k] === want[k]) break;
      for (const i of pos) b[i] = ri(256);
    }
  }
  return b;
}

const vectors = [];
function add(note, o) {
  const t = Object.assign({
    tokenId: 1 + ri(9000), seed: hex(randomBytes()), revealed: true, fallbackSeed: false,
    level: 40 + ri(60), epoch: ri(12), mintedAt: 1799971200 + ri(40000000), mintBlock: 25180000 + ri(3000000)
  }, o);
  if (Array.isArray(t.seed)) t.seed = hex(t.seed);
  t.note = note;
  vectors.push(t);
}

// ---- 0, 1: the deployment samples
add("sample: sealed", { tokenId: 7731, revealed: false, seed: "0x" + "00".repeat(32), level: 54, epoch: 9, mintedAt: 1800442791, mintBlock: 25218655 });
add("sample: revealed", { tokenId: 417, seed: forced({ tier: 0, readout: 0, chrome: 1, effect: 0, polarity: 0, cursor: 0, prompt: 0 }), level: 54, epoch: 5, mintedAt: 1799996637, mintBlock: 25182087 });

// ---- every tier with every readout, each also reversed where the tier allows it
for (let tier = 0; tier < 6; tier++) for (let readout = 0; readout < 4; readout++) {
  add("tier x readout", { seed: forced({ tier, readout, polarity: 0 }) });
  add("tier x readout, raw reverse", { seed: forced({ tier, readout, polarity: 1 }) });
}
// ---- every value of every slot, on every tier
for (let tier = 0; tier < 6; tier++) for (const k of SLOTS.slice(1)) for (let v = 0; v < TR[k].values.length; v++) {
  add(k + " " + TR[k].values[v].name, { seed: forced({ tier, [k]: v }) });
}
// ---- the clash rules, from every raw combination of tier, effect and polarity
for (let tier = 0; tier < 6; tier++) for (let effect = 0; effect < 4; effect++) for (let polarity = 0; polarity < 2; polarity++) {
  add("clash", { seed: forced({ tier, effect, polarity }) });
}
// ---- every chrome with every cursor and reversed bars (header colours)
for (let chrome = 0; chrome < 5; chrome++) for (let cursor = 0; cursor < 4; cursor++) {
  add("chrome x cursor", { seed: forced({ chrome, cursor, polarity: (chrome + cursor) % 4 === 0 ? 1 : 0 }) });
}
// ---- every level: all 217 primes, with min and max first
for (const level of [40, 256]) for (const revealed of [true, false]) add("level " + level, { level, revealed });
for (let level = 40; level <= 256; level++) add("level " + level, { level });
// ---- levels that have no prime (cannot come from the collection; the renderer must still answer)
for (const level of [0, 1, 39, 257, 1000, 65535]) add("level without prime", { level });
// ---- token ids: 1, 4, 7+ digits, and up to the largest uint256
const ids = ["1", "9", "10", "999", "1016", "9999", "10000", "1234567", "99999999", "4294967296", "9007199254740993",
  "18446744073709551616", "1" + "0".repeat(45), "9".repeat(46), "1" + "0".repeat(46), "9".repeat(47), "1" + "0".repeat(47),
  "340282366920938463463374607431768211456", (2n ** 256n - 1n).toString(), "0"];
for (const tokenId of ids) { add("token id", { tokenId }); }
add("token id, sealed", { tokenId: (2n ** 256n - 1n).toString(), revealed: false });
add("token id, bar chrome", { tokenId: (2n ** 255n).toString(), seed: forced({ chrome: 2 }) });
// ---- dates
const dates = ["0", "1", "59", "60", "3599", "3600", "86399", "86400", "5097600", "5184000", "68169599", "68169600",
  "951782399", "951782400", "951868800", "978307199", "978307200", "1709164800", "1709251199", "1709251200", "1735689599",
  "1735689600", "1799971200", "4102444799", "4102444800", "4107456000", "4107542399", "4107542400", "4294967295", "4294967296",
  "13569465599", "13569465600", "253402300799", "253402300800", "9007199254740992", "9007199254740993", "1000000000000000000",
  "18446744073709551614", "18446744073709551615"];
for (const mintedAt of dates) add("date", { mintedAt });
// ---- mint blocks and epochs
for (const mintBlock of ["0", "8", "9", "98", "99", "999999999", "4294967295", "18446744073709551614", "18446744073709551615"]) {
  add("mint block", { mintBlock });
  add("mint block, sealed", { mintBlock, revealed: false });
}
for (const epoch of [0, 1, 9, 10, 99, 100, 65535]) add("epoch", { epoch });
// ---- reveal states
for (let i = 0; i < 6; i++) add("fallback seed", { fallbackSeed: true });
add("sealed, fallback flag set (ignored)", { revealed: false, fallbackSeed: true });
add("sealed, seed given (ignored)", { revealed: false, seed: forced({ tier: 5, readout: 3, effect: 3 }) });
for (let i = 0; i < 6; i++) add("sealed", { revealed: false, seed: "0x" + "00".repeat(32) });
// ---- seed extremes for each readout: nothing lit, everything lit, alternating, and long runs
const fills = [0x00, 0xff, 0xaa, 0x55, 0x11, 0xf0, 0x0f, 0x80, 0x01, 0x33];
for (let readout = 0; readout < 4; readout++) for (const f of fills) {
  const base = new Array(32).fill(f);
  add("fill " + f.toString(16), { seed: forced({ readout }, base).map((v, i) => (i === 2 ? v : base[i])) });
  for (const tier of [3, 5]) { const b = forced({ readout, tier }, base); add("fill " + f.toString(16) + ", tier " + tier, { seed: b.map((v, i) => (i < 3 ? v : base[i])) }); }
}
add("zero seed", { seed: "0x" + "00".repeat(32) });
add("all ones seed", { seed: "0x" + "ff".repeat(32) });
// ---- heaviest outputs: everything lit, Spectrum band colours, CRT, bar chrome, longest numbers
for (let readout = 0; readout < 4; readout++) {
  const base = new Array(32).fill(readout === 3 ? 0xaa : 0xff);
  const b = forced({ tier: 5, readout, chrome: 2, effect: 3, polarity: 0, cursor: 3, prompt: 1 }, base);
  add("heaviest " + TR.readout.values[readout].name, {
    seed: b.map((v, i) => (i < 8 ? v : base[i])), tokenId: (2n ** 256n - 1n).toString(), level: 256, epoch: 65535,
    mintedAt: "18446744073709551615", mintBlock: "18446744073709551615"
  });
}
// ---- the first tokens of a launch, then plain random ones
for (let id = 1; id <= 12; id++) add("launch", { tokenId: id, level: 54, epoch: 0, mintedAt: 1799971200 + 61 * id, mintBlock: 25180000 + 5 * id });
while (vectors.length < 640) add("random", { level: 40 + ri(217), tokenId: 1 + ri(2000000), epoch: ri(20), fallbackSeed: ri(20) === 0, revealed: ri(25) !== 0 });

// ---- v1.2, appended so that every earlier vector keeps its index and content: a fallback seed draws nothing
// (SPEC 13.5 / 16.3). Seeds whose RAW draws are each tier, each value of every other slot and the rarest of
// everything at once, all with the fallback flag: every one must come out with the base value in every slot.
const FALLBACK_FROM = vectors.length;
for (let tier = 0; tier < 6; tier++) for (let readout = 0; readout < 4; readout++) {
  add("fallback: raw tier x readout", { seed: forced({ tier, readout }), fallbackSeed: true });
}
for (const k of SLOTS.slice(1)) for (let v = 1; v < TR[k].values.length; v++) {
  add("fallback: raw " + k + " " + TR[k].values[v].name, { seed: forced({ [k]: v }), fallbackSeed: true });
}
for (let tier = 0; tier < 6; tier++) for (let effect = 0; effect < 4; effect++) for (let polarity = 0; polarity < 2; polarity++) {
  add("fallback: raw clash", { seed: forced({ tier, effect, polarity }), fallbackSeed: true });
}
{
  const rarest = forced({ tier: 5, readout: 3, chrome: 4, effect: 3, polarity: 1, cursor: 3, prompt: 6 });
  add("fallback: raw rarest of every slot", { seed: rarest, fallbackSeed: true });
  // the same seed, token and block as a block hash seed and as a fallback seed: only the flag differs
  const twin = { seed: rarest, tokenId: 1016, level: 54, epoch: 6, mintedAt: 1800000000, mintBlock: 25190000 };
  add("twin: block hash seed", Object.assign({}, twin));
  add("twin: fallback seed", Object.assign({ fallbackSeed: true }, twin));
  add("fallback: level 256, largest numbers", { seed: rarest, fallbackSeed: true, tokenId: (2n ** 256n - 1n).toString(), level: 256,
    epoch: 65535, mintedAt: "18446744073709551615", mintBlock: "18446744073709551615" });
  add("fallback: level 40", { seed: rarest, fallbackSeed: true, level: 40 });
}
for (const f of [0x00, 0xff, 0xaa, 0x55]) add("fallback: fill " + f.toString(16), { seed: new Array(32).fill(f), fallbackSeed: true });
for (let i = 0; i < 24; i++) add("fallback: random", { fallbackSeed: true, level: 40 + ri(217), tokenId: 1 + ri(2000000), epoch: ri(20) });
for (let i = FALLBACK_FROM; i < vectors.length; i++) {
  const v = vectors[i];
  if (!v.fallbackSeed) continue;
  const t = G.traitIndex(G.seedBytes(v.seed), true);
  if (SLOTS.some(k => t[k] !== 0)) throw new Error("a fallback vector drew a trait");
}
let fallbackUpside = 0; // fallback vectors whose raw draw would have been better than the base in some slot
for (const v of vectors) if (v.revealed && v.fallbackSeed) { const raw = G.traitIndexRaw(G.seedBytes(v.seed)); if (SLOTS.some(k => raw[k] !== 0)) fallbackUpside++; }
if (fallbackUpside < 60) throw new Error("too few fallback vectors with a non-base raw draw");

// ---- coverage: fail loudly if a value of any slot, or a required case, is missing
const seen = {}; SLOTS.forEach(k => seen[k] = new Set());
for (const v of vectors) if (v.revealed) { const t = G.traitIndex(G.seedBytes(v.seed), v.fallbackSeed); SLOTS.forEach(k => seen[k].add(t[k])); }
for (const k of SLOTS) if (seen[k].size !== TR[k].values.length) throw new Error("slot not covered: " + k);
for (const n of [1, 4, 7]) if (!vectors.some(v => String(v.tokenId).length === n)) throw new Error("no token id of " + n + " digits");

const sha = s => "0x" + crypto.createHash("sha256").update(Buffer.from(s, "latin1")).digest("hex");
const pack = t => SLOTS.reduce((a, k, i) => a + BigInt(t[k]) * (1n << BigInt(8 * i)), 0n).toString();
const arg = process.argv[2], n = Number(process.argv[3]);
if (arg === "--svg") { process.stdout.write(G.render(vectors[n])); process.exit(0); }
if (arg === "--json") { process.stdout.write(G.metadata(vectors[n])); process.exit(0); }

// ---- the vectors whose on-chain output is extracted to art/terminal/onchain (tools/extract_renderer_samples.js)
const used = new Set([0, 1]);
const find = (name, want, extra) => {
  const i = vectors.findIndex((v, i) => !used.has(i) && v.revealed && String(v.tokenId).length < 8 && (!extra || extra(v)) &&
    Object.keys(want).every(k => G.traitIndex(G.seedBytes(v.seed), v.fallbackSeed)[k] === want[k]));
  if (i < 0) throw new Error("no sample vector for " + name);
  used.add(i);
  return [name, i];
};
const samples = [["sealed", 0], ["slate-bits-rule", 1],
  find("phosphor-bytes", { tier: 1, readout: 1, polarity: 0 }), find("amber-nibbles", { tier: 2, readout: 2, polarity: 0 }),
  find("paper-strip", { tier: 3, readout: 3 }), find("cobalt-bits", { tier: 4, readout: 0, polarity: 0 }),
  find("spectrum-bytes", { tier: 5, readout: 1 }), find("spectrum-strip", { tier: 5, readout: 3 }),
  find("reverse", { polarity: 1, effect: 0 }), find("crt", { effect: 3 }), find("glow", { effect: 2 }),
  find("bar-hollow", { chrome: 2, cursor: 3, effect: 0 }), find("frame-bar-cursor", { chrome: 3, cursor: 2 }),
  find("fallback", {}, v => v.fallbackSeed), find("level-256", {}, v => v.level === 256)];

const col = f => vectors.map(f);
const out = {
  about: "Differential vectors for contracts/core/src/Renderer.sol. Written by tools/gen_renderer_vectors.js from art/terminal/generator.js; do not edit.",
  count: vectors.length,
  contractURI: G.contractURI(),
  samples: samples.map(x => x[1]),
  sampleNames: samples.map(x => x[0]),
  note: col(v => v.note),
  tokenId: col(v => String(v.tokenId)),
  seed: col(v => v.seed),
  revealed: col(v => !!v.revealed),
  fallbackSeed: col(v => !!v.fallbackSeed),
  level: col(v => v.level),
  epoch: col(v => v.epoch),
  mintedAt: col(v => String(v.mintedAt)),
  mintBlock: col(v => String(v.mintBlock)),
  traits: col(v => v.revealed ? pack(G.traitIndex(G.seedBytes(v.seed), v.fallbackSeed)) : "0"),
  svgLength: col(v => G.render(v).length),
  svgHash: col(v => sha(G.render(v))),
  uriLength: col(v => G.tokenURI(v).length),
  uriHash: col(v => sha(G.tokenURI(v)))
};
for (const v of vectors) { JSON.parse(G.metadata(v)); if (/[^\x20-\x7e]/.test(G.tokenURI(v) + G.render(v))) throw new Error("non-ASCII output"); }
const text = JSON.stringify(out, null, 0).replace(/,"(\w+)":/g, ',\n"$1":') + "\n";
if (arg === "--check") {
  if (fs.readFileSync(OUT, "utf8") !== text) { console.error("renderer.json is stale: run tools/gen_renderer_vectors.js"); process.exit(1); }
  console.log("renderer.json is current:", vectors.length, "vectors");
} else {
  fs.writeFileSync(OUT, text);
  console.log("wrote", path.relative(process.cwd(), OUT), vectors.length, "vectors,", text.length, "bytes; largest SVG", Math.max(...out.svgLength), "largest URI", Math.max(...out.uriLength));
}
