// PQuantum "Terminal" reference renderer.
//
//   PQTerminal.render(token, opts) -> SVG string         PQTerminal.traits(seedHex) -> { tier, readout, ... }
//
//   token = { tokenId, seed (0x + 64 hex), revealed, fallbackSeed, level, epoch, mintedAt, mintBlock }
//           exactly the fields of IRenderer.TokenData (SPEC section 16). Nothing else is drawn.
//   opts  = { showLevel: true|false, font: "..." }   font is for substitution tests only.
//
// No dependencies beyond the two data tables. Integer arithmetic only, strings built by concatenation in a
// fixed order, so a Solidity port can reproduce the output byte for byte.
//
// Geometry: 1000 x 1000 canvas, a 44 x 22 character grid of 20 x 40 px cells inside a 60 px margin.
// Text is ASCII only and every run carries textLength = 20 * chars, so the grid survives font substitution.
// Everything that is not a letter (bars, slots, cursor, rules, frames) is a <rect>/<path>, never a glyph.

(function (root) {
  "use strict";
  var TR = typeof require !== "undefined" ? require("./data/traits.js") : root.PQ_TRAITS;
  var PRIMES = typeof require !== "undefined" ? require("./data/primes.js") : root.PQ_PRIMES;

  var M = 60, CW = 20, CH = 40, COLS = 44, BASE = 30;
  var FONT = "ui-monospace,'SF Mono',Menlo,Consolas,'DejaVu Sans Mono','Liberation Mono','Courier New',monospace";
  var HEX = "0123456789abcdef";

  // ---------------------------------------------------------------- seed helpers
  function seedBytes(hex) {
    hex = String(hex).replace(/^0x/, "");
    while (hex.length < 64) hex = "0" + hex;
    var b = [];
    for (var i = 0; i < 32; i++) b.push(parseInt(hex.substr(2 * i, 2), 16));
    return b;
  }
  function hex2(v) { return HEX.charAt(v >> 4) + HEX.charAt(v & 15); }

  function pick(slot, s) {
    var draw = 0, i, acc = 0;
    for (i = 0; i < slot.bytes.length; i++) draw = draw * 256 + s[slot.bytes[i]];
    // Odd multiplier mod 2^8 / 2^16: a bijection, so the draw stays exactly uniform, but rare values are no
    // longer a run of neighbouring byte values that would show up as a pattern in the seed readout.
    draw = (draw * (slot.of === 256 ? 157 : 40503)) % slot.of;
    for (i = 0; i < slot.values.length; i++) { acc += slot.values[i].weight; if (draw < acc) return i; }
    return slot.values.length - 1; // unreachable: weights sum to slot.of
  }

  // Trait indices after the clash rules. This is the single source of truth for metadata and drawing.
  function traitIndexRaw(s) { // before the clash rules
    return {
      tier: pick(TR.tier, s), readout: pick(TR.readout, s), chrome: pick(TR.chrome, s),
      effect: pick(TR.effect, s), polarity: pick(TR.polarity, s), cursor: pick(TR.cursor, s),
      prompt: pick(TR.prompt, s)
    };
  }
  function traitIndex(s) {
    var t = traitIndexRaw(s);
    if (t.tier === 3) { t.effect = 0; t.polarity = 0; }            // Paper is ink: no CRT effects, no reverse
    if (t.tier === 5) t.polarity = 0;                              // Spectrum keeps its dark ground
    if (t.polarity === 1) {                                        // nothing glows on a lit ground
      if (t.effect === 2) t.effect = 0;
      if (t.effect === 3) t.effect = 1;
    }
    return t;
  }
  function traits(seedHex) {
    var t = traitIndex(seedBytes(seedHex)), o = {};
    o.Tier = TR.tier.values[t.tier].name;
    o.Readout = TR.readout.values[t.readout].name;
    o.Chrome = TR.chrome.values[t.chrome].name;
    o.Effect = TR.effect.values[t.effect].name;
    o.Polarity = TR.polarity.values[t.polarity].name;
    o.Cursor = TR.cursor.values[t.cursor].name;
    o.Prompt = TR.prompt.values[t.prompt].name;
    return o;
  }

  // ---------------------------------------------------------------- small formatters
  function pad2(n) { return (n < 10 ? "0" : "") + n; }

  // unix seconds -> "YYYY-MM-DD HH:MM UTC" (civil-from-days, integer only)
  function utc(ts) {
    var days = Math.floor(ts / 86400), rem = ts - days * 86400;
    var z = days + 719468, era = Math.floor(z / 146097), doe = z - era * 146097;
    var yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
    var doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
    var mp = Math.floor((5 * doy + 2) / 153), d = doy - Math.floor((153 * mp + 2) / 5) + 1;
    var m = mp < 10 ? mp + 3 : mp - 9, y = yoe + era * 400 + (m <= 2 ? 1 : 0);
    return y + "-" + pad2(m) + "-" + pad2(d) + " " + pad2(Math.floor(rem / 3600)) + ":" + pad2(Math.floor(rem % 3600 / 60)) + " UTC";
  }

  // field prime of the level: whole if it has at most 16 hex digits, else first 7 .. last 7
  function primeText(level) {
    var h = PRIMES[level];
    if (!h) return "";
    return "0x" + (h.length <= 16 ? h : h.substr(0, 7) + ".." + h.substr(h.length - 7));
  }

  // ---------------------------------------------------------------- SVG atoms
  function X(col) { return M + col * CW; }
  function Y(row) { return M + row * CH; }

  // one text run on the grid. fill "" = inherit the foreground; op "" = opaque.
  function T(col, row, str, fill, op) {
    var n = str.length;
    return '<text x="' + X(col) + '" y="' + (Y(row) + BASE) + '" textLength="' + n * CW + '"' +
      (fill ? ' fill="' + fill + '"' : "") + (op ? ' fill-opacity="' + op + '"' : "") + ">" +
      str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") + "</text>";
  }
  function TR_(colEnd, row, str, fill, op) { return T(colEnd - str.length, row, str, fill, op); } // right aligned
  function R(x, y, w, h, fill, op) {
    return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '"' +
      (fill ? ' fill="' + fill + '"' : "") + (op ? ' fill-opacity="' + op + '"' : "") + "/>";
  }
  function box(x, y, w, h) { return "M" + x + " " + y + "h" + w + "v" + h + "h-" + w + "z"; }
  function P(d, fill, op) {
    if (!d) return "";
    return '<path d="' + d + '"' + (fill ? ' fill="' + fill + '"' : "") + (op ? ' fill-opacity="' + op + '"' : "") + "/>";
  }

  // ---------------------------------------------------------------- readouts
  // All four fill the same 640 x 320 box (32 x 8 cells) at grid column 0, rows 9..16.
  // Each returns { defs, body }. `band(i)` gives the fill of band i (0..7): "" on monochrome tiers.
  var GX = M, GY = M + 9 * CH, GW = 640, GH = 320;

  function track(id, w, h, rx, ry, rw, rh, top) { // faint repeating slot behind the live marks
    return '<pattern id="' + id + '" x="' + GX + '" y="' + (GY + (top || 0)) + '" width="' + w + '" height="' + h +
      '" patternUnits="userSpaceOnUse"><rect x="' + rx + '" y="' + ry + '" width="' + rw + '" height="' + rh + '"/></pattern>';
  }
  function trackRect(op, top) { return '<rect x="' + GX + '" y="' + (GY + top) + '" width="' + GW + '" height="' + (GH - top) + '" fill="url(#k)" fill-opacity="' + op + '"/>'; }

  function readoutBits(s, band) {
    var body = "", r, c, d;
    for (r = 0; r < 8; r++) {
      d = "";
      for (c = 0; c < 32; c++)
        if ((s[4 * r + (c >> 3)] >> (7 - (c & 7))) & 1) d += box(GX + c * 20 + 3, GY + r * 40 + 4, 14, 32);
      body += P(d, band(r), "");
    }
    return { defs: track("k", 20, 40, 3, 4, 14, 32), body: body, caption: ["seed.bits", "32 x 8"] };
  }

  function readoutBytes(s, band) {
    var body = "", g, i, h, d;
    for (g = 0; g < 8; g++) {
      d = "";
      for (i = 4 * g; i < 4 * g + 4; i++) {
        h = ((s[i] >> 2) + 1) * 5;                       // 5..320 px
        d += box(GX + i * 20 + 3, GY + GH - h, 14, h);
      }
      body += P(d, band(g), "");
    }
    return { defs: track("k", 20, 320, 3, 0, 14, 320), body: body, caption: ["seed.bytes", "00..1f"] };
  }

  function readoutNibbles(s, band) {
    var cnt = [], i, k, d, body = "", axis = "";
    for (i = 0; i < 16; i++) cnt.push(0);
    for (i = 0; i < 32; i++) { cnt[s[i] >> 4]++; cnt[s[i] & 15]++; }
    for (i = 0; i < 16; i++) {
      d = "";
      for (k = 0; k < cnt[i] && k < 13; k++) d += box(GX + i * 40 + 3, GY + GH - 24 * k - 22, 34, 20);
      body += P(d, band(i >> 1), "");
      axis += '<text x="' + (GX + i * 40 + 20) + '" y="' + (Y(17) + BASE) + '" text-anchor="middle" fill-opacity=".5">' + HEX.charAt(i) + "</text>";
    }
    return { defs: track("k", 40, 24, 3, 2, 34, 20, 8), body: body + axis, caption: null, top: 8 };
  }

  // The 256 seed bits as one strip of full-height bars, 2.5 px per bit, runs of ones merged. Coordinates in half pixels.
  function half(n) { return (n >> 1) + ((n & 1) ? ".5" : ""); }
  function readoutStrip(s, band) {
    var body = "", g, i, d, run, bit;
    for (g = 0; g < 8; g++) {                               // band = one 32-bit word, 80 px wide
      d = ""; run = 0;
      for (i = 0; i <= 32; i++) {
        bit = i < 32 ? (s[4 * g + (i >> 3)] >> (7 - (i & 7))) & 1 : 0;
        if (bit) run++;
        else if (run) { d += "M" + half(2 * GX + 5 * (32 * g + i - run)) + " " + GY + "h" + half(5 * run) + "v" + GH + "h-" + half(5 * run) + "z"; run = 0; }
      }
      body += P(d, band(g), "");
    }
    return { defs: "", body: body, caption: ["seed.strip", "256 bits"], noTrack: 1 };
  }

  // ---------------------------------------------------------------- the screen
  function render(token, opts) {
    opts = opts || {};
    var showLevel = opts.showLevel !== false;
    var revealed = !!token.revealed;
    var s = seedBytes(revealed ? token.seed : "0");
    var t = revealed ? traitIndex(s) : { tier: 0, readout: 0, chrome: 0, effect: 0, polarity: 0, cursor: 0, prompt: 0 };
    var pal = TR.tier.values[t.tier], sp = t.tier === 5 ? TR.spectrum : null;
    var bg = pal.bg, fg = pal.fg, ac = pal.accent;
    if (t.polarity === 1) { bg = pal.fg; fg = pal.bg; ac = pal.bg; }
    var light = t.tier === 3 || t.polarity === 1;                    // dark marks on a lit ground
    var band = function (i) { return sp ? sp.bands[i] : ""; };
    var cLabel = "", oLabel = ".5";                                  // labels: foreground at 50 %
    var cPrompt = sp ? sp.prompt : ac, cOk = sp ? sp.ok : ac, cId = "";
    var prompt = TR.prompt.values[t.prompt].name;
    var id = String(token.tokenId);

    var defs = "", o = "", i, row;

    // --- chrome
    var chrome = "", headFill = "", headId = cId;
    if (t.chrome === 1) {                       // Rule
      chrome = R(M, Y(1) + 8, 880, 2, "", ".5") + R(M, Y(20) + 30, 880, 2, "", ".5");
    } else if (t.chrome === 2) {                // Bar: reverse-video header
      chrome = R(M - 20, Y(0) - 4, 920, 48, "", "");
      headFill = bg; headId = bg;
    } else if (t.chrome === 3) {                // Frame
      chrome = '<rect x="27" y="27" width="946" height="946" fill="none" stroke="' + fg + '" stroke-width="2" stroke-opacity=".6"/>';
    } else if (t.chrome === 4) {                // Double: two-line box, as drawn with DOS box characters
      chrome = '<path d="M22 22h956v956h-956zM32 32h936v936h-936z" fill="none" stroke="' + fg + '" stroke-width="2" stroke-opacity=".6"/>';
    }

    // --- header
    var head = T(0, 0, "PQUANTUM", headFill, "") + TR_(COLS, 0, "#" + id, headId, "");

    // --- transcript
    var lines = [];
    lines.push(["curve", "y^2 = x^3 - 3x + b"]);
    if (showLevel) {
      lines.push(["field", "p = " + primeText(token.level)]);
      lines.push(["lock", token.level + " bit, prime order"]);
    }
    lines.push(["solve", "k*G = P", "ok"]);
    if (!revealed) lines.push(["seed", "waits for block " + (token.mintBlock + 1)]);
    else if (token.fallbackSeed) lines.push(["seed", "fallback, commit only"]);
    else lines.push(["seed", "blockhash " + (token.mintBlock + 1)]);

    var body = T(0, 2, prompt, cPrompt, "") + T(2, 2, "pq break " + id, "", "");
    for (i = 0; i < lines.length; i++) {
      row = 3 + i;
      body += T(0, row, lines[i][0], cLabel, oLabel) + T(7, row, lines[i][1], "", "");
      if (lines[i][2]) body += TR_(COLS, row, lines[i][2], cOk, "");
    }

    // --- readout + seed dump
    var ro;
    if (!revealed) ro = { defs: track("k", 20, 40, 3, 4, 14, 32), body: "", caption: ["seed.bits", "sealed"] };
    else if (t.readout === 0) ro = readoutBits(s, band);
    else if (t.readout === 1) ro = readoutBytes(s, band);
    else if (t.readout === 2) ro = readoutNibbles(s, band);
    else ro = readoutStrip(s, band);
    defs += ro.defs;
    body += (ro.noTrack ? "" : trackRect(!revealed ? ".3" : light ? ".08" : ".13", ro.top || 0)) + ro.body;
    if (ro.caption) {
      body += T(0, 17, ro.caption[0], cLabel, oLabel);
      if (ro.caption[1]) body += T(ro.caption[0].length + 2, 17, ro.caption[1], cLabel, oLabel);
    }
    for (i = 0; i < 8; i++) {
      body += T(33, 9 + i, hex2(4 * i), cLabel, oLabel);
      body += T(36, 9 + i, revealed ? hex2(s[4 * i]) + hex2(s[4 * i + 1]) + hex2(s[4 * i + 2]) + hex2(s[4 * i + 3]) : "--------", band(i), "");
    }

    // --- prompt, cursor, status line
    body += T(0, 19, prompt, cPrompt, "");
    var cx = X(2), cy = Y(19);
    if (t.cursor === 0) body += R(cx, cy + 3, 18, 34, cPrompt, "");
    else if (t.cursor === 1) body += R(cx, cy + 33, 18, 4, cPrompt, "");
    else if (t.cursor === 2) body += R(cx, cy + 3, 4, 34, cPrompt, "");
    else body += '<rect x="' + (cx + 1) + '" y="' + (cy + 4) + '" width="16" height="32" fill="none" stroke="' + (cPrompt || fg) + '" stroke-width="2"/>';
    body += T(0, 21, "epoch " + token.epoch, cLabel, oLabel) + TR_(COLS, 21, utc(token.mintedAt), cLabel, oLabel);

    // --- effects
    var glow = t.effect === 2 || t.effect === 3, scan = t.effect === 1 || t.effect === 3;
    if (glow) defs += '<filter id="g" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>';
    if (scan) defs += '<pattern id="s" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="2"/></pattern>';

    // --- assemble
    o = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000">';
    if (defs) o += "<defs>" + defs + "</defs>";
    o += '<rect width="1000" height="1000" fill="' + bg + '"/>';
    o += '<g font-family="' + (opts.font || FONT) + '" font-size="32" fill="' + fg + '" color="' + fg + '"' + (glow ? ' filter="url(#g)"' : "") + ">";
    o += chrome + head + body + "</g>";
    if (scan) o += '<rect width="1000" height="1000" fill="url(#s)" fill-opacity="' + (t.polarity === 1 ? ".12" : ".32") + '"/>';
    return o + "</svg>";
  }

  var api = { render: render, traits: traits, traitIndex: traitIndex, traitIndexRaw: traitIndexRaw, seedBytes: seedBytes, utc: utc };
  if (typeof module !== "undefined") module.exports = api; else root.PQTerminal = api;
})(typeof window !== "undefined" ? window : this);
