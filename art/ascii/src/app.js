// Preview page: one section per direction (spec, glyph sheet, hero, wall).
(function () {
  const params = new URLSearchParams(location.search);
  const only = params.get('only');
  const shot = params.has('shot');
  if (shot) document.body.classList.add('shot');
  // ?tw=240 enlarges wall thumbnails (for close inspection)
  if (params.get('tw')) document.head.insertAdjacentHTML('beforeend', `<style>.wall .t{width:${+params.get('tw')}px !important}</style>`);
  const WALL = shot ? 40 : 24;
  const order = ['ribbon', 'lamplight', 'stipple'].filter((k) => ASCII.DIRS[k] && (!only || only === k));
  let mode = params.get('mode') === 'text' ? 'text' : 'bitmap';
  if (mode === 'text') document.querySelector('#mode input[value=text]').checked = true;
  const state = {};
  const el = (tag, attrs, html) => {
    const e = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (html != null) e.innerHTML = html;
    return e;
  };
  const kb = (n) => (n >= 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' B');

  function svgImg(svg, cls) {
    const img = el('img', { class: cls });
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    return img;
  }

  function thumb(D, out) {
    if (mode === 'text') return svgImg(ASCII.svgText(D, out), 't');
    const c = el('canvas', { class: 't' });
    ASCII.drawCanvas(c, D, out, 1);
    return c;
  }

  function glyphSheet(D) {
    const F = ASCII.prepFont(D.font);
    const list = F.glyphs ? Object.keys(F.glyphs).sort() : F.sample;
    const per = Math.min(list.length, 36);
    const rows = Math.ceil(list.length / per);
    const G = ASCII.makeGrid(per * 2 + 1, rows * 2 + 1);
    list.forEach((ch, i) => G.put(1 + (i % per) * 2, 1 + Math.floor(i / per) * 2, ch, 1));
    const c = el('canvas');
    ASCII.drawCanvas(c, D, { grid: G, pal: D.sheetPal || ['#26262c', '#ecebe6'] }, 2);
    return c;
  }

  function hero(D, sec, out) {
    const box = sec.querySelector('.hero');
    box.innerHTML = '';
    const svgB = ASCII.svgBitmap(D, out);
    const svgT = ASCII.svgText(D, out);
    const f1 = el('figure');
    const c = el('canvas', { class: 'big' });
    ASCII.drawCanvas(c, D, out, 3);
    f1.append(c, el('figcaption', null, `<b>Option 2</b> bitmap glyphs: identical everywhere.<br>SVG out: ${kb(svgB.length)} (one &lt;path&gt; per glyph, a &lt;use&gt; per cell)`));
    const f2 = el('figure');
    f2.append(svgImg(svgT, 'big'), el('figcaption', null, `<b>Option 1</b> &lt;text&gt; rows, your monospace font.<br>SVG out: ${kb(svgT.length)}; glyph shapes and fit vary by viewer`));
    const tr = el('div', { class: 'traits' });
    let rows = '';
    for (const s of D.slots) rows += `<tr><td>${s.label}</td><td>${out.traits[s.id].n}</td></tr>`;
    tr.innerHTML = `<table>${rows}</table><div class="seed">seed 0x${out.seed}</div>`;
    box.append(f1, f2, tr);
  }

  function fillWall(key) {
    const D = ASCII.DIRS[key];
    const st = state[key];
    const wall = st.sec.querySelector('.wall');
    wall.innerHTML = '';
    for (let i = 0; i < WALL; i++) {
      const n = st.batch * WALL + i;
      const out = ASCII.render(D, ASCII.seedFor(key, n));
      const t = thumb(D, out);
      t.title = 'seed #' + n;
      t.onclick = () => hero(D, st.sec, out);
      wall.append(t);
      if (i === 0) st.first = out;
    }
  }

  function specTable(D) {
    const s = ASCII.stats(D);
    const F = ASCII.prepFont(D.font);
    const W = D.cols * F.w, H = D.rows * F.h;
    const slotList = D.slots.map((x) => `${x.label} (${x.options.length})`).join(', ');
    const total = s.traitBytes + s.weightBytes + s.fontBytes;
    return `<table class="spec">
      <tr><td>grid</td><td>${D.cols} &times; ${D.rows} cells, cell ${F.w} &times; ${F.h} px &rarr; ${W} &times; ${H} px</td></tr>
      <tr><td>glyphs</td><td>${s.glyphCount} ${D.glyphNote || ''}</td></tr>
      <tr><td>colours</td><td>${D.colourNote}</td></tr>
      <tr><td>slots</td><td>${s.slots} slots, ${s.variants} variants: ${slotList}</td></tr>
      <tr><td>clash rules</td><td>${(D.clashes || []).length}</td></tr>
      <tr><td>stored bytes</td><td>~${kb(total)} art data = trait layers ${kb(s.traitBytes)} + weights ${s.weightBytes} B + font ${kb(s.fontBytes)}${D.fontNote ? ' (' + D.fontNote + ')' : ''}; trait names +${kb(s.nameBytes)}</td></tr>
      <tr><td>renderer</td><td>${D.renderNote}</td></tr>
    </table>`;
  }

  const main = document.getElementById('main');
  order.forEach((key, idx) => {
    const D = ASCII.DIRS[key];
    const F = ASCII.prepFont(D.font);
    const sec = el('section');
    sec.innerHTML = `
      <div class="tag">Direction ${'ABC'[['ribbon', 'lamplight', 'stipple'].indexOf(key)]} &middot; ${D.tagline}</div>
      <h2>${D.name}</h2>
      <div class="top">
        <div>
          <p class="idea">${D.idea}</p>
          ${specTable(D)}
          <div class="glyphs"></div>
          <div class="gl">${F.glyphs ? 'glyph set: ' + Object.keys(F.glyphs).sort().map((g) => g.replace(/&/g, '&amp;').replace(/</g, '&lt;')).join(' ') : D.glyphList}</div>
        </div>
        <div class="hero"></div>
      </div>
      <div class="wallhead"><button>Roll more</button><span class="note">click a portrait to inspect it</span></div>
      <div class="wall"></div>`;
    if (shot) sec.querySelector('h2').insertAdjacentHTML('afterend', '');
    sec.querySelector('.glyphs').append(glyphSheet(D));
    main.append(sec);
    state[key] = { sec, batch: 0 };
    sec.querySelector('button').onclick = () => { state[key].batch++; fillWall(key); hero(D, sec, state[key].first); };
    fillWall(key);
    hero(D, sec, state[key].first);
  });

  document.querySelectorAll('#mode input').forEach((r) =>
    r.addEventListener('change', () => {
      mode = r.value;
      for (const key of order) fillWall(key);
    })
  );
})();
