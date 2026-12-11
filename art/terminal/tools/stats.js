// Trait probabilities after the clash rules (exact, by enumeration of the raw slots) and SVG sizes.
const G = require("../generator.js"), TR = require("../data/traits.js");
const P = k => TR[k].values.map(v => v.weight / TR[k].of);
const eff = { Tier: {}, Effect: {}, Polarity: {} };
const add = (o, k, p) => o[k] = (o[k] || 0) + p;
P("tier").forEach((pt, t) => P("effect").forEach((pe, e) => P("polarity").forEach((pp, q) => {
  let E = e, Q = q; if (t === 3) { E = 0; Q = 0; } if (t === 5) Q = 0; if (Q === 1) { if (E === 2) E = 0; if (E === 3) E = 1; }
  const p = pt * pe * pp; add(eff.Tier, TR.tier.values[t].name, p); add(eff.Effect, TR.effect.values[E].name, p); add(eff.Polarity, TR.polarity.values[Q].name, p);
})));
for (const k of ["readout", "chrome", "cursor", "prompt"]) { const n = k[0].toUpperCase() + k.slice(1); eff[n] = {}; P(k).forEach((p, i) => eff[n][TR[k].values[i].name] = p); }
for (const slot of ["Tier", "Readout", "Chrome", "Effect", "Polarity", "Cursor", "Prompt"]) {
  console.log(slot);
  for (const [k, p] of Object.entries(eff[slot])) console.log("  " + k.padEnd(10) + (100 * p).toFixed(2).padStart(6) + " %" + (1016 * p).toFixed(1).padStart(8) + (10000 * p).toFixed(0).padStart(7));
}
// empirical check + sizes
const crypto = require("crypto"); const cnt = {}; const size = {}; const N = 200000;
for (let i = 0; i < N; i++) { const sd = "0x" + crypto.randomBytes(32).toString("hex"); const t = G.traits(sd); add(cnt, t.Tier, 1);
  if (i < 4000) { const n = G.render({ tokenId: 12345, seed: sd, revealed: true, level: 80, epoch: 9, mintedAt: 1800000000, mintBlock: 25200000 }).length; (size[t.Readout] = size[t.Readout] || []).push(n); } }
console.log("empirical tiers /" + N, cnt);
for (const k in size) { const a = size[k].sort((x, y) => x - y); console.log("svg bytes", k, "min", a[0], "median", a[a.length >> 1], "max", a[a.length - 1]); }
