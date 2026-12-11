// Deterministic seed -> traits -> indexed pixels renderer.
// Deliberately simple so it can be ported 1:1 to a Solidity renderer:
//   * seed is 256 bits; slot i reads the 16-bit word at bits [16i, 16i+16)
//   * weighted pick: r = word mod totalWeight, walk the cumulative weights
//   * clash rules are applied in order after all picks
//   * sprites are rows of palette chars; '.' is transparent
//   * every pixel of the "ch" (character) layer gets a 1px outline on its
//     transparent 4-neighbours, using the fixed '0' colour
//   * layers composite as bg -> ch (+outline) -> fx (no outline)
const Engine = (() => {
  const T = 255; // transparent index

  function hexToRgb(h) {
    return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  }

  function partsOf(opt) {
    if (opt.parts) return opt.parts;
    if (opt.p || opt.rect) return [opt];
    return [];
  }

  function expandRows(part) {
    if (!part.p) return [];
    if (!part.mx) return part.p;
    // mirror: rows hold the left half, right half is the reverse
    return part.p.map((r) => r + r.split('').reverse().join(''));
  }

  // Builds palette + lookup tables and validates sprite data.
  function prepare(D) {
    const pal = [];
    const idx = (h) => {
      h = h.toLowerCase();
      let i = pal.indexOf(h);
      if (i < 0) { pal.push(h); i = pal.length - 1; }
      return i;
    };
    D._fixed = {};
    for (const [c, h] of Object.entries(D.fixed)) D._fixed[c] = idx(h);
    const rampChars = {};
    D.slots.forEach((s, si) => {
      if (!s.ramp) return;
      s.ramp.split('').forEach((c) => (rampChars[c] = si));
      for (const o of s.options) {
        if (o.c.length !== s.ramp.length) warn(D, `${s.id}/${o.n}: ramp length ${o.c.length} != ${s.ramp.length}`);
        o._c = o.c.map(idx);
      }
    });
    D._rampChars = rampChars;
    D._palette = pal;
    D._rgb = pal.map(hexToRgb);
    if (pal.length > 64) warn(D, `palette has ${pal.length} colours (> 64)`);
    if (D.slots.length > 16) warn(D, `more than 16 slots`);
    // validate sprites
    for (const s of D.slots) {
      if (s.ramp) continue;
      for (const o of s.options) {
        for (const part of partsOf(o)) {
          const rows = expandRows(part);
          if (!rows.length) continue;
          const w = rows[0].length;
          rows.forEach((r, ri) => {
            if (r.length !== w) warn(D, `${s.id}/${o.n}: row ${ri} width ${r.length} != ${w}`);
            for (const c of r) {
              if (c !== '.' && !(c in D._fixed) && !(c in rampChars)) warn(D, `${s.id}/${o.n}: unknown char '${c}'`);
            }
          });
          part._rows = rows;
          part._w = w;
        }
      }
    }
    return D;
  }

  function warn(D, msg) {
    (D._warnings = D._warnings || []).push(msg);
    console.warn(`[${D.name}] ${msg}`);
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

  function roll(D, hex) {
    const w = words(hex);
    const picks = {};
    D.slots.forEach((s, i) => (picks[s.id] = pickIndex(s.options, w[i])));
    const nameOf = (slot) => D.slots.find((s) => s.id === slot).options[picks[slot]].n;
    for (const rule of D.clashes || []) {
      const [ifSlot, ifNames] = rule.if;
      const cur = nameOf(ifSlot);
      const hit = ifNames === '*' ? cur !== 'None' : ifNames.includes(cur);
      if (!hit) continue;
      const [setSlot, to] = rule.set;
      if (rule.from && !rule.from.includes(nameOf(setSlot))) continue;
      const s = D.slots.find((x) => x.id === setSlot);
      picks[setSlot] = s.options.findIndex((o) => o.n === to);
    }
    return picks;
  }

  function render(D, picks) {
    const N = D.size;
    const cmap = Object.assign({}, D._fixed);
    const rampOwner = {};
    D.slots.forEach((s) => {
      if (!s.ramp) return;
      const o = s.options[picks[s.id]];
      s.ramp.split('').forEach((c, i) => {
        cmap[c] = o._c[i];
        rampOwner[c] = s.id;
      });
    });
    const anchors = {};
    D.slots.forEach((s) => {
      if (s.ramp) return;
      const o = s.options[picks[s.id]];
      if (o.a) Object.assign(anchors, o.a);
    });
    const used = new Set();
    const bg = new Uint8Array(N * N).fill(T);
    const ch = new Uint8Array(N * N).fill(T);
    const fx = new Uint8Array(N * N).fill(T);
    const bufs = { bg, ch, fx };

    const list = [];
    D.slots.forEach((s, si) => {
      if (s.ramp) return;
      const o = s.options[picks[s.id]];
      if (o.fill) bg.fill(cmap[o.fill]), o.fill in rampOwner && used.add(rampOwner[o.fill]);
      partsOf(o).forEach((part, pi) =>
        list.push({ part, z: part.z ?? s.z ?? 0, layer: part.layer || s.layer || 'ch', si, pi })
      );
    });
    list.sort((a, b) => a.z - b.z || a.si - b.si || a.pi - b.pi);

    for (const { part, layer } of list) {
      const buf = bufs[layer];
      const ox = (part.x || 0) + (part.ax ? anchors[part.ax] : 0);
      const oy = (part.y || 0) + (part.ay ? anchors[part.ay] : 0);
      if (part.rect) {
        const [rx, ry, rw, rh, c] = part.rect;
        for (let y = ry; y < ry + rh; y++)
          for (let x = rx; x < rx + rw; x++) if (x >= 0 && y >= 0 && x < N && y < N) buf[y * N + x] = cmap[c];
        if (c in rampOwner) used.add(rampOwner[c]);
        continue;
      }
      const rows = part._rows;
      if (!rows || !rows.length) continue;
      const h = rows.length, w = part._w;
      const tile = part.tile; // [x, y, w, h] region to repeat the sprite over
      const plot = (x, y, c) => {
        if (c === '.' || x < 0 || y < 0 || x >= N || y >= N) return;
        if (part.clip && buf[y * N + x] === T) return; // clip: only over pixels already drawn
        buf[y * N + x] = cmap[c];
        if (c in rampOwner) used.add(rampOwner[c]);
      };
      if (tile) {
        const [tx, ty, tw, th] = tile;
        for (let y = ty; y < ty + th; y++)
          for (let x = tx; x < tx + tw; x++) plot(x, y, rows[(y - ty) % h][(x - tx) % w]);
      } else {
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) plot(ox + x, oy + y, rows[y][x]);
      }
    }

    // outline pass on the character layer
    const ol = D._fixed['0'];
    const out = new Uint8Array(N * N);
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const i = y * N + x;
        if (ch[i] !== T) { out[i] = ch[i]; continue; }
        const n =
          (x > 0 && ch[i - 1] !== T) || (x < N - 1 && ch[i + 1] !== T) ||
          (y > 0 && ch[i - N] !== T) || (y < N - 1 && ch[i + N] !== T);
        out[i] = n ? ol : bg[i];
      }
    for (let i = 0; i < N * N; i++) if (fx[i] !== T) out[i] = fx[i];
    return { pixels: out, used };
  }

  function traits(D, picks, used) {
    const t = [];
    D.slots.forEach((s) => {
      if (s.ramp && !used.has(s.id)) return;
      t.push([s.label, s.options[picks[s.id]].n]);
    });
    return t;
  }

  function draw(D, canvas, hex) {
    const picks = roll(D, hex);
    const { pixels, used } = render(D, picks);
    const N = D.size;
    canvas.width = N;
    canvas.height = N;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(N, N);
    for (let i = 0; i < N * N; i++) {
      const c = D._rgb[pixels[i]] || [255, 0, 255];
      img.data[i * 4] = c[0];
      img.data[i * 4 + 1] = c[1];
      img.data[i * 4 + 2] = c[2];
      img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return traits(D, picks, used);
  }

  return { prepare, roll, render, draw, traits, words };
})();
