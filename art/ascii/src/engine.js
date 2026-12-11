// ASCII portrait engine: seed -> traits -> character grid -> pixels / SVG.
// Shared by all three directions; everything direction-specific (glyphs,
// palettes, trait layers, weights, clash rules, composition) lives in
// art/ascii/directions/*.js.
//
// Port notes (kept deliberately simple for a Solidity renderer):
//   * the seed is 256 bits; slot i reads the 16-bit word at bits [16i, 16i+16)
//   * weighted pick: r = word mod totalWeight, walk the cumulative weights
//   * clash rules apply in order after all picks
//   * a grid cell holds one glyph and one ink index; ink 0 is the paper
//   * a glyph is a fixed bitmap, so the output never depends on a font
(function (root) {
  const DIRS = {};

  // ---------- seeds ----------
  function xmur3(str) {
    let h = 1779033703 ^ str.length;
    for (let i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    return () => {
      h = Math.imul(h ^ (h >>> 16), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      return (h ^= h >>> 16) >>> 0;
    };
  }
  // Deterministic stand-in for keccak(solution, prevrandao) in the preview.
  function seedFor(key, n) {
    const r = xmur3(key + ':' + n);
    let hex = '';
    for (let i = 0; i < 8; i++) hex += r().toString(16).padStart(8, '0');
    return hex;
  }
  function words(hex) {
    hex = hex.replace(/^0x/, '').padStart(64, '0');
    const w = [];
    for (let i = 0; i < 16; i++) {
      const end = 64 - 4 * i;
      w.push(parseInt(hex.slice(end - 4, end), 16));
    }
    return w;
  }

  // ---------- traits ----------
  function pickIndex(options, r) {
    let total = 0;
    for (const o of options) total += o.w;
    let t = r % total;
    for (let i = 0; i < options.length; i++) {
      if (t < options[i].w) return i;
      t -= options[i].w;
    }
    return options.length - 1;
  }
  // clash rule: { if: [slot, [names] | '*'], set: [slot, name], from?: [names] }
  function roll(D, hex) {
    const w = words(hex);
    if (D.slots.length > 16) throw new Error(D.name + ': more than 16 slots');
    const picks = {};
    D.slots.forEach((s, i) => (picks[s.id] = pickIndex(s.options, w[i])));
    const slot = (id) => D.slots.find((s) => s.id === id);
    const nameOf = (id) => slot(id).options[picks[id]].n;
    for (const rule of D.clashes || []) {
      const [ifSlot, ifNames] = rule.if;
      const cur = nameOf(ifSlot);
      const hit = ifNames === '*' ? cur !== 'None' : ifNames.includes(cur);
      if (!hit) continue;
      const [setSlot, to] = rule.set;
      if (rule.from && !rule.from.includes(nameOf(setSlot))) continue;
      const i = slot(setSlot).options.findIndex((o) => o.n === to);
      if (i < 0) throw new Error(`${D.name}: clash target ${setSlot}/${to} missing`);
      picks[setSlot] = i;
    }
    const t = {};
    D.slots.forEach((s) => (t[s.id] = s.options[picks[s.id]]));
    return t;
  }

  // ---------- grid ----------
  function makeGrid(cols, rows) {
    const n = cols * rows;
    const g = {
      cols, rows,
      ch: new Array(n).fill(' '),
      ink: new Uint8Array(n),
      tag: new Uint8Array(n), // which layer wrote the cell (for masks)
      inside(c, r) { return c >= 0 && r >= 0 && c < cols && r < rows; },
      put(c, r, ch, ink, tag) {
        if (!g.inside(c, r)) return;
        const i = r * cols + c;
        g.ch[i] = ch; g.ink[i] = ink; if (tag !== undefined) g.tag[i] = tag;
      },
      get(c, r) { return g.inside(c, r) ? g.ch[r * cols + c] : ' '; },
      getTag(c, r) { return g.inside(c, r) ? g.tag[r * cols + c] : 0; },
    };
    return g;
  }

  // ---------- fonts ----------
  // Bitmap fonts: glyphs authored as 'row|row|...' with '#' = ink.
  // Glyph-function fonts (braille) compute the bitmap from the code point.
  function prepFont(F) {
    if (F._ready) return F;
    F._bits = {};
    if (F.glyphs) {
      for (const [ch, s] of Object.entries(F.glyphs)) {
        const rows = s.split('|');
        let b = rows.map((r) => r.split('').map((c) => (c === '#' ? 1 : 0)));
        // bold: classic bitmap emboldening, each row OR-ed with itself shifted
        // one pixel right (derived at render time, costs no stored bytes)
        if (F.bold) b = b.map((r) => [...r, 0].map((v, x) => v | (x > 0 ? r[x - 1] : 0)));
        F._bits[ch] = b;
      }
    }
    F._ready = true;
    return F;
  }
  function glyphBits(F, ch) {
    if (F.fn) {
      if (!F._bits[ch]) F._bits[ch] = F.fn(ch);
      return F._bits[ch];
    }
    return F._bits[ch] || null;
  }

  // ---------- rasteriser (the "option 2" output, pixel exact) ----------
  function hexRgb(h) {
    return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  }
  function toImage(D, out) {
    const F = prepFont(D.font);
    const { grid, pal } = out;
    const W = grid.cols * F.w, H = grid.rows * F.h;
    const px = new Uint8Array(W * H); // ink index per pixel (0 = paper)
    const missing = new Set();
    for (let r = 0; r < grid.rows; r++) {
      for (let c = 0; c < grid.cols; c++) {
        const i = r * grid.cols + c;
        const ch = grid.ch[i];
        if (ch === ' ') continue;
        const b = glyphBits(F, ch);
        if (!b) { missing.add(ch); continue; }
        const ox = c * F.w + (F.ox || 0), oy = r * F.h + (F.oy || 0);
        for (let y = 0; y < b.length; y++) {
          for (let x = 0; x < b[y].length; x++) if (b[y][x]) px[(oy + y) * W + ox + x] = grid.ink[i];
        }
      }
    }
    if (missing.size) console.warn(`[${D.name}] glyphs missing from font: ${[...missing].join(' ')}`);
    return { W, H, px, pal };
  }
  function drawCanvas(canvas, D, out, scale) {
    const img = toImage(D, out);
    const rgb = img.pal.map(hexRgb);
    canvas.width = img.W * scale;
    canvas.height = img.H * scale;
    const ctx = canvas.getContext('2d');
    const id = ctx.createImageData(img.W, img.H);
    for (let i = 0; i < img.px.length; i++) {
      const c = rgb[img.px[i]];
      id.data[i * 4] = c[0]; id.data[i * 4 + 1] = c[1]; id.data[i * 4 + 2] = c[2]; id.data[i * 4 + 3] = 255;
    }
    if (scale === 1) { ctx.putImageData(id, 0, 0); return; }
    const tmp = document.createElement('canvas');
    tmp.width = img.W; tmp.height = img.H;
    tmp.getContext('2d').putImageData(id, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tmp, 0, 0, canvas.width, canvas.height);
  }

  // ---------- SVG outputs (what a contract would return) ----------
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  // Option 2: each used glyph once as a <path> in <defs>, every cell a <use>.
  function svgBitmap(D, out) {
    const F = prepFont(D.font);
    const { grid, pal } = out;
    const W = grid.cols * F.w, H = grid.rows * F.h;
    const ids = new Map();
    let defs = '';
    let body = '';
    for (let r = 0; r < grid.rows; r++) {
      for (let c = 0; c < grid.cols; c++) {
        const i = r * grid.cols + c;
        const ch = grid.ch[i];
        if (ch === ' ') continue;
        if (!ids.has(ch)) {
          const b = glyphBits(F, ch);
          if (!b) continue;
          let d = '';
          for (let y = 0; y < b.length; y++) {
            let x = 0;
            while (x < b[y].length) {
              if (!b[y][x]) { x++; continue; }
              let n = 0;
              while (x + n < b[y].length && b[y][x + n]) n++;
              d += `M${x + (F.ox || 0)} ${y + (F.oy || 0)}h${n}v1h-${n}z`;
              x += n;
            }
          }
          const id = ids.size.toString(36);
          ids.set(ch, id);
          defs += `<path id="${id}" d="${d}"/>`;
        }
        body += `<use href="#${ids.get(ch)}" x="${c * F.w}" y="${r * F.h}" fill="${pal[grid.ink[i]]}"/>`;
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" shape-rendering="crispEdges"><rect width="${W}" height="${H}" fill="${pal[0]}"/><defs>${defs}</defs>${body}</svg>`;
  }

  // Option 1: one <text> per row in the viewer's monospace font; colour runs
  // become <tspan>s. textLength pins the row width, nothing pins glyph shape.
  function svgText(D, out) {
    const F = prepFont(D.font);
    const { grid, pal } = out;
    const W = grid.cols * F.w, H = grid.rows * F.h;
    const fs = F.textSize || F.h;
    let body = '';
    for (let r = 0; r < grid.rows; r++) {
      // runs: spaces never break a run; a different ink does
      const runs = [];
      for (let c = 0; c < grid.cols; c++) {
        const i = r * grid.cols + c;
        const ch = grid.ch[i];
        const t = F.text ? F.text(ch) : ch;
        const last = runs[runs.length - 1];
        if (ch === ' ' || (last && last.ink === grid.ink[i])) {
          if (last) last.s += t; else runs.push({ ink: -1, s: t });
          if (ch !== ' ' && last && last.ink === -1) last.ink = grid.ink[i];
        } else runs.push({ ink: grid.ink[i], s: t });
      }
      let row = '';
      let any = false;
      for (const run of runs) {
        if (run.ink < 0) row += esc(run.s);
        else { row += `<tspan fill="${pal[run.ink]}">${esc(run.s)}</tspan>`; any = true; }
      }
      if (any) body += `<text y="${(r + 1) * F.h - 1}" textLength="${W}" lengthAdjust="spacing" xml:space="preserve">${row}</text>`;
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="${pal[0]}"/><g font-family="monospace" font-size="${fs}" style="white-space:pre">${body}</g></svg>`;
  }

  // ---------- storage estimate ----------
  // Counts what a contract would have to store for the art: trait payloads
  // (strings at 1 byte/char, numbers at 1 byte), weights (1 byte each),
  // palette colours (3 bytes), font bitmaps (packed bits), names separately.
  function stats(D) {
    const F = prepFont(D.font);
    let traitBytes = 0, nameBytes = 0, weightBytes = 0, variants = 0;
    const count = (v) => {
      if (v == null) return 0;
      if (typeof v === 'number') return 1;
      if (typeof v === 'string') return v.length;
      if (typeof v === 'boolean') return 1;
      if (Array.isArray(v)) return v.reduce((a, x) => a + count(x), 0);
      if (typeof v === 'object') return Object.entries(v).reduce((a, [k, x]) => a + (k[0] === '_' ? 0 : count(x)), 0);
      return 0;
    };
    let colours = 0;
    for (const s of D.slots) {
      for (const o of s.options) {
        variants++;
        weightBytes += 1;
        nameBytes += o.n.length;
        for (const [k, v] of Object.entries(o)) {
          if (k === 'n' || k === 'w' || k[0] === '_') continue;
          if (k === 'pal') { colours += v.length; traitBytes += v.length * 3; continue; }
          traitBytes += count(v);
        }
      }
    }
    let fontBytes = 0, glyphCount;
    if (F.glyphs) {
      glyphCount = Object.keys(F.glyphs).length;
      fontBytes = glyphCount * (Math.ceil((F.gw * F.gh) / 8) + 1);
    } else {
      glyphCount = F.count;
      fontBytes = 0;
    }
    return { traitBytes, nameBytes, weightBytes, fontBytes, glyphCount, colours, variants, slots: D.slots.length };
  }

  // Text dump for quick terminal iteration.
  function dump(out) {
    const g = out.grid;
    const lines = [];
    for (let r = 0; r < g.rows; r++) lines.push(g.ch.slice(r * g.cols, (r + 1) * g.cols).join(''));
    return lines.join('\n');
  }

  function register(key, D) {
    D.key = key;
    DIRS[key] = D;
  }
  function render(D, hex) {
    const t = roll(D, hex);
    const out = D.compose(t, hex, { makeGrid, words });
    out.traits = t;
    out.seed = hex;
    return out;
  }

  root.ASCII = { DIRS, register, seedFor, words, roll, render, makeGrid, prepFont, glyphBits, toImage, drawCanvas, svgBitmap, svgText, stats, dump };
})(typeof window !== 'undefined' ? window : globalThis);
