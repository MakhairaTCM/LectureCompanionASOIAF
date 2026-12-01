{
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('asoiaf.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('asoiaf.' + k, JSON.stringify(v)); } catch (e) {} }
};
const PARCH = '#e7dabb', SNOW = '#eef1f0';
const state = { i: 0, tab: 'chap', omens: store.get('omens', true), inf: store.get('inf', false), max: store.get('max', null), focus: null };
let G, C, K, zoom, root, kScale = 1, prevRoute = null;

/* ---------- savoir cumulé jusqu'au chapitre idx (jamais au-delà) ---------- */
function know(idx) {
  const R = { links: new Map(), chars: new Map(), houses: new Map(), control: new Map(), places: new Map(), events: [], last: null, povAt: new Map() };
  const house = (id, ch) => { if (!R.houses.has(id)) R.houses.set(id, { id, facts: [], first: ch, seat: null, regions: [] }); return R.houses.get(id); };
  for (const ch of C.chapters) {
    if (ch.i > idx) break;
    const e = C.extractions[ch.id]; if (!e) continue;
    R.last = ch;
    for (const c of e.characters) {
      let k = R.chars.get(c.id);
      if (!k) { k = { id: c.id, name: c.name, names: new Set(), first: ch, facts: [], inf: [] }; R.chars.set(c.id, k); }
      k.names.add(c.name); if (c.name.length > k.name.length) k.name = c.name; k.last = ch; k.role = c.role; if (c.present) k.seen = ch;
    }
    for (const f of e.facts) {
      const k = R.chars.get(f.subject); if (k) k.facts.push({ ...f, ch });
      if (f.type === 'événement') R.events.push({ ...f, ch });
    }
    for (const r of e.reader_inferences || []) for (const s of r.subjects) { const k = R.chars.get(s); if (k) k.inf.push({ ...r, ch }); }
    for (const h of e.houses) { const k = house(h.id, ch); k.facts.push({ ...h, ch }); if (h.seat) k.seat = h.seat; }
    for (const l of e.identity_links || []) R.links.set(l.from, { ...l, ch });
    for (const c of e.control || []) { R.control.set(c.region, { ...c, ch }); house(c.house, ch); }
    for (const l of e.locations) { const p = R.places.get(l.place_id) || { first: ch }; p.last = ch; R.places.set(l.place_id, p); }
    const pov = e.characters.find(c => /^POV/.test(c.role || ''));
    const main = e.movement?.to || e.locations.find(l => l.role === 'principal')?.place_id;
    if (pov && main) R.povAt.set(pov.id, { place: main, ch });
  }
  for (const [from, l] of R.links) {
    const a = R.chars.get(from), b = R.chars.get(l.to); if (!a || !b) continue;
    for (const n of a.names) b.names.add(n); b.facts.push(...a.facts, { type: 'identité', text: l.text, quote: l.quote, ch: l.ch }); b.inf.push(...a.inf);
    if (a.first.i < b.first.i) b.first = a.first; R.chars.delete(from);
  }
  for (const [reg, c] of R.control) if (reg !== 'royaume') R.houses.get(c.house).regions.push(reg);
  return R;
}
const canon = id => K.links.get(id)?.to || id;
const chName = id => K.chars.get(id)?.name || K.chars.get(K.links.get(id)?.to)?.name || id;
const regName = id => G.regions.find(r => r.id === id)?.name || id;
const houseCfg = id => C.houses[id] || { ...C.houses._default, name: 'Maison ' + id };

/* ---------- carte ---------- */
const P = (lon, lat) => [(lon - G.proj.lon0) * G.proj.k * G.proj.cosl, (G.proj.lat1 - lat) * G.proj.k];
function drawMap() {
  const svg = d3.select('#map');
  let seed = 11; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  G.provinces.forEach(p => p.tone = d3.interpolateRgb(PARCH, rnd() < .5 ? '#d9c79f' : '#f1e8d2')(rnd() * .55));
  const defs = `<defs>
    <linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7ea8b6"/><stop offset="1" stop-color="#557f92"/></linearGradient>
    <pattern id="waves" width="60" height="24" patternUnits="userSpaceOnUse"><path d="M0 12q15-8 30 0t30 0" fill="none" stroke="#ffffff" stroke-opacity=".12" stroke-width="1.4"/></pattern>
    <g id="tree"><path d="M0-14L6-3H2.5L5 1H-5L-2.5-3H-6Z" fill="#4c7a43"/><path d="M0-14L6-3H2.5L5 1H0Z" fill="#355d33"/><rect x="-.8" y="1" width="1.6" height="2.5" fill="#5b3f26"/></g>
    <g id="mount"><path d="M-13 1L-1-17L11 1Z" fill="#a99271"/><path d="M-1-17L11 1H1Z" fill="#7f6a4f"/><path d="M-1-17L-5-11L-2-12L1-9L3-13Z" fill="#f7f4ee"/></g>
    <g id="reed" stroke="#61774a" stroke-width="1.2"><path d="M-3 0V-7M0 0V-9M3 0V-6"/></g>
    <g id="grass" stroke="#a08c4c" stroke-width="1.1" fill="none"><path d="M-4 0q2-5 3-6M0 0V-6M4 0q-2-5-3-6"/></g>
    <g id="castle"><path d="M-7 4V-5H-4V-3H-1.5V-5H1.5V-3H4V-5H7V4Z" fill="#5a3d26" stroke="#f6efdf" stroke-width="1.2"/><rect x="-1.6" y="-1" width="3.2" height="5" fill="#2b1c11"/></g>
    <path id="shield" d="M-7-9H7V-1Q7 6 0 10Q-7 6-7-1Z"/>
  </defs>`;
  const big = Math.max(G.width, G.height) * 3;
  const labels = G.regions.filter(r => !['nouveau-don', 'don-brandon'].includes(r.id)).map(r => {
    const w = Math.max(r.w, 90), size = Math.max(18, Math.min(64, w / (r.name.length * .78)));
    return `<path id="arc-${r.id}" d="M${r.x - w / 2},${r.y + w * .04}Q${r.x},${r.y - w * .1} ${r.x + w / 2},${r.y + w * .04}" fill="none"/>
      <text class="rlabel" data-r="${r.id}" style="font-size:${size.toFixed(0)}px"><textPath href="#arc-${r.id}" startOffset="50%" text-anchor="middle">${esc(r.name.toUpperCase())}</textPath></text>`;
  }).join('');
  svg.html(defs + `<g id="root">
    <rect x="${-big}" y="${-big}" width="${big * 2 + G.width}" height="${big * 2 + G.height}" fill="url(#sea)"/>
    <rect x="${-big}" y="${-big}" width="${big * 2 + G.width}" height="${big * 2 + G.height}" fill="url(#waves)"/>
    <path d="${G.land}" fill="none" stroke="#f3ead6" stroke-opacity=".55" stroke-width="9" stroke-linejoin="round"/>
    <path d="${G.land}" fill="${PARCH}" stroke="#4a3420" stroke-width="1.4"/>
    <g id="provs">${G.provinces.map((p, i) => `<path class="prov" data-i="${i}" data-r="${p.r}" d="${p.d}" fill="${p.tone}"/>`).join('')}</g>
    <path d="${G.snow}" fill="${SNOW}" fill-opacity=".55" pointer-events="none"/>
    <g pointer-events="none">${G.regions.map(r => `<path class="reg-border" d="${r.d}"/>`).join('')}</g>
    <path d="${G.lakes}" fill="#6f98a8" stroke="#3f6474" stroke-width=".8" pointer-events="none"/>
    <path d="${G.rivers}" fill="none" stroke="#5c8ca0" stroke-width="1.6" stroke-linecap="round" pointer-events="none"/>
    <path d="${G.roads}" fill="none" stroke="#7b5b39" stroke-width="1.3" stroke-dasharray="5 5" stroke-opacity=".55" pointer-events="none"/>
    <g pointer-events="none">${G.sprites.map(s => `<use href="#${s[0]}" transform="translate(${s[1]},${s[2]}) scale(${s[3]})"/>`).join('')}</g>
    <path d="${G.wall}" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" pointer-events="none"/>
    <path d="${G.wall}" fill="none" stroke="#9fb4bd" stroke-width="2.5" pointer-events="none"/>
    <g id="labels">${labels}</g>
    <g id="dyn"></g>
  </g>`);
  root = svg.select('#root');
  zoom = d3.zoom().scaleExtent([0.18, 8]).on('zoom', ev => {
    root.attr('transform', ev.transform);
    kScale = ev.transform.k; root.select('#labels').attr('opacity', Math.max(.15, Math.min(1, 1.9 - kScale * .9))); root.selectAll('.place').attr('transform', function () { return `translate(${this.dataset.x},${this.dataset.y}) scale(${1 / kScale})`; });
  });
  svg.call(zoom).on('dblclick.zoom', null);
  fitBox([P(2, -10), P(28, 47)], 0);

  const tip = $('#tip'), wrap = $('.mapwrap');
  svg.on('mousemove', ev => {
    const t = ev.target, pr = t.closest?.('.prov'), pl = t.closest?.('.place');
    if (!pr && !pl) { tip.hidden = true; return; }
    let html;
    if (pl) { const p = C.places[pl.dataset.id], k = K.places.get(pl.dataset.id); html = `<b>${esc(p.name)}</b>${k ? `<i>Première mention : ${esc(k.first.label)}</i>` : ''}`; }
    else {
      const r = pr.dataset.r, c = K.control.get(r);
      html = `<b>${esc(regName(r))}</b>` + (c ? `${esc(houseCfg(c.house).name)}<br><i>${esc(c.text)} (${esc(c.ch.label)})</i>` : `<i>Rien n'est encore dit de qui tient cette région.</i>`);
    }
    tip.innerHTML = html; tip.hidden = false;
    const b = wrap.getBoundingClientRect(), x = ev.clientX - b.left + 14, y = ev.clientY - b.top + 14;
    tip.style.left = Math.min(x, b.width - 270) + 'px'; tip.style.top = Math.min(y, b.height - 90) + 'px';
  }).on('mouseleave', () => tip.hidden = true);
  svg.on('click', ev => { const pl = ev.target.closest?.('.place'); if (pl) flyTo([pl.dataset.id]); });
  $('#zin').onclick = () => svg.transition().duration(300).call(zoom.scaleBy, 1.5);
  $('#zout').onclick = () => svg.transition().duration(300).call(zoom.scaleBy, 1 / 1.5);
  $('#zfit').onclick = () => focusChapter();
  $('#loading').remove();
  $('#credit').textContent = G.attribution;
}

function fitBox(pts, dur = 900, maxK = 1.35) {
  const svg = d3.select('#map'), node = svg.node(), W = node.clientWidth, H = node.clientHeight;
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), pad = 60;
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const k = Math.min(maxK, (W - pad * 2) / Math.max(x1 - x0, 1), (H - pad * 2) / Math.max(y1 - y0, 1));
  const t = d3.zoomIdentity.translate(W / 2 - k * (x0 + x1) / 2, H / 2 - k * (y0 + y1) / 2).scale(k);
  (dur ? svg.transition().duration(dur).ease(d3.easeCubicInOut) : svg).call(zoom.transform, t);
}
function flyTo(ids) {
  const pts = []; for (const id of ids) { const p = C.places[id]; if (!p) continue; const r = (p.r || 40); pts.push([p.x - r, p.y - r], [p.x + r, p.y + r]); }
  if (pts.length) fitBox(pts);
}
function focusChapter() {
  const e = C.extractions[C.chapters[state.i].id];
  if (!e) return fitBox([P(2, -10), P(28, 47)]);
  const ids = e.locations.filter(l => l.role !== 'mentionné' && l.role !== 'souvenir').map(l => l.place_id);
  if (prevRoute) ids.push(prevRoute[0]);
  flyTo(ids.length ? ids : e.locations.map(l => l.place_id));
}

function paintMap() {
  const e = C.extractions[C.chapters[state.i].id];
  d3.selectAll('.prov').attr('fill', function () {
    const c = K.control.get(this.dataset.r), base = G.provinces[this.dataset.i].tone;
    return c ? d3.interpolateRgb(base, houseCfg(c.house).color)(.62) : base;
  });
  d3.selectAll('.rlabel').classed('known', function () { return K.control.has(this.dataset.r); });
  const now = new Set(e ? e.locations.map(l => l.place_id) : []);
  const seats = new Map(); for (const h of K.houses.values()) if (h.seat) seats.set(h.seat, h.id);
  let html = '';
  for (const [id] of K.places) {
    const p = C.places[id]; if (!p) continue;
    if (p.r) html += `<circle class="zone${now.has(id) ? ' now' : ''}" cx="${p.x}" cy="${p.y}" r="${p.r}"/>`;
  }
  // trajet : mouvement déclaré, sinon dernier lieu connu du même POV
  prevRoute = null;
  if (e) {
    const pov = e.characters.find(c => /^POV/.test(c.role || ''));
    const to = e.movement?.to || e.locations.find(l => l.role === 'principal')?.place_id;
    let from = e.movement?.from;
    if (!from && pov) { const prev = know(state.i - 1).povAt.get(pov.id); if (prev && prev.place !== to) from = prev.place; }
    if (from && to && C.places[from] && C.places[to]) prevRoute = [from, to];
  }
  if (prevRoute) {
    const a = C.places[prevRoute[0]], b = C.places[prevRoute[1]], mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, dx = b.x - a.x, dy = b.y - a.y;
    html += `<path id="route" class="route" d="M${a.x},${a.y}Q${mx - dy * .25},${my + dx * .25} ${b.x},${b.y}"/>`;
  }
  for (const [id] of K.places) {
    const p = C.places[id]; if (!p) continue;
    const sh = seats.get(id), cur = now.has(id);
    const mark = p.r ? '' : (sh ? `<use href="#shield" fill="${houseCfg(sh).color}" stroke="#f6efdf" stroke-width="1.5" transform="translate(0,-4) scale(1.15)"/>` : `<use href="#castle"/>`);
    html += `<g class="place${cur ? ' now' : ''}" data-id="${esc(id)}" data-x="${p.x}" data-y="${p.y}" transform="translate(${p.x},${p.y}) scale(${1 / kScale})">
      ${cur && !p.r ? '<circle class="pulse" r="12"/>' : ''}${mark}<text class="plabel" y="${p.r ? 5 : p.kind === 'mur' ? -12 : 26}" text-anchor="middle">${esc(p.name)}</text></g>`;
  }
  const dyn = root.select('#dyn').html(html);
  const route = dyn.select('#route').node();
  if (route && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const L = route.getTotalLength();
    d3.select(route).attr('stroke-dasharray', `${L} ${L}`).attr('stroke-dashoffset', L)
      .transition().delay(500).duration(1600).ease(d3.easeCubicOut).attr('stroke-dashoffset', 0)
      .on('end', function () { d3.select(this).attr('stroke-dasharray', null).attr('stroke-dashoffset', null); });
  }
  const pulse = () => dyn.selectAll('.pulse').attr('r', 8).attr('stroke-opacity', 1).transition().duration(1400).attr('r', 30).attr('stroke-opacity', 0).on('end', function (d, i) { if (i === 0) pulse(); });
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) pulse();
}

/* ---------- panneau ---------- */
const bookLine = ch => { const b = C.books[ch.book]; return `Livre ${ch.book} · ${b.title} · ${b.source}`; };
const factLi = (f, cur) => `<li title="${esc(f.quote ? '« ' + f.quote + ' »' : '')}"><span class="tag ${esc(f.type)}">${esc(f.type)}</span>${esc(f.text)} ${f.ch.id !== cur.id ? `<span class="from">${esc(f.ch.label)}</span>` : ''}</li>`;

function renderChap(ch, e) {
  let h = `<p class="where">${esc(bookLine(ch))}</p><h2>${esc(ch.label)}</h2>`;
  if (!e) {
    h += `<p class="empty">Ce chapitre n'est pas encore analysé.</p>`;
    if (K.last) h += `<p>La carte et les fiches montrent ce qu'on sait jusqu'à <b>${esc(K.last.label)}</b> (livre ${K.last.book}), sans rien au-delà.</p>`;
    return h;
  }
  h += `<p class="lead">${esc(e.summary_short)}</p><p>${esc(e.summary)}</p>`;
  h += `<h3>Lieux</h3><div class="chips">${e.locations.map(l => `<button class="chip" data-place="${esc(l.place_id)}">${esc(C.places[l.place_id]?.name || l.name)} <small>${esc(l.role)}</small></button>`).join('')}</div>`;
  const pres = e.characters.filter(c => c.present), ment = e.characters.filter(c => !c.present);
  h += `<h3>Présents</h3><div class="chips">${pres.map(c => `<button class="chip" data-char="${esc(c.id)}">${esc(c.name)}</button>`).join('')}</div>`;
  if (ment.length) h += `<h3>Mentionnés</h3><div class="chips">${ment.map(c => `<button class="chip" data-char="${esc(c.id)}">${esc(c.name)}</button>`).join('')}</div>`;
  if (state.omens && e.omens?.length) h += `<h3>Présages</h3>${e.omens.map(o => `<div class="note">${esc(o.text)}<q>${esc(o.quote)}</q></div>`).join('')}`;
  if (state.inf && e.reader_inferences?.length) h += `<h3>Déductions du lecteur</h3>${e.reader_inferences.map(r => `<div class="note inf">${esc(r.text)}</div>`).join('')}`;
  return h;
}

function renderPers(ch, e) {
  const q = (state.q || '').toLowerCase();
  const all = [...K.chars.values()].filter(c => !q || [...c.names].join(' ').toLowerCase().includes(q));
  const here = new Set(e ? e.characters.map(c => canon(c.id)) : []);
  const card = c => {
    const aka = [...c.names].filter(n => n !== c.name);
    const inf = state.inf && c.inf.length ? `<div class="note inf" style="margin:8px 12px">${c.inf.map(r => esc(r.text)).join('<br>')}</div>` : '';
    return `<details class="card" data-id="${esc(c.id)}" ${state.focus === c.id ? 'open' : ''}><summary><b>${esc(c.name)}</b><span>depuis ${esc(c.first.label)}</span></summary>
      ${aka.length ? `<p class="aka">Aussi : ${esc(aka.join(', '))}</p>` : ''}
      ${c.facts.length ? `<ul>${c.facts.map(f => factLi(f, ch)).join('')}</ul>` : `<p class="aka empty">Seulement mentionné : ${esc(c.role)}.</p>`}${inf}</details>`;
  };
  const pres = new Set(e ? e.characters.filter(c => c.present).map(c => canon(c.id)) : []);
  const grp = (t, list) => `<h3>${t}</h3>` + (list.map(card).join('') || '<p class="empty">Aucun.</p>');
  return `<input class="search" id="q" type="search" placeholder="Chercher un personnage" value="${esc(state.q || '')}" aria-label="Chercher un personnage">`
    + grp('Présents dans ce chapitre', all.filter(c => pres.has(c.id)))
    + grp('Mentionnés dans ce chapitre', all.filter(c => here.has(c.id) && !pres.has(c.id)))
    + grp('Rencontrés plus tôt', all.filter(c => !here.has(c.id)));
}

function renderMais(ch) {
  const king = K.control.get('royaume');
  let h = `<h3>Le royaume</h3>` + (king ? `<p>${esc(king.text)} <span class="from">${esc(king.ch.label)}</span></p>` : '<p class="empty">Rien encore.</p>');
  h += `<h3>Maisons connues</h3>`;
  h += [...K.houses.values()].map(k => {
    const cfg = houseCfg(k.id);
    const seat = k.seat ? `<p class="aka">Siège : ${esc(C.places[k.seat]?.name || k.seat)}</p>` : '';
    const regs = k.regions.length ? `<p class="aka">Tient : ${esc(k.regions.map(regName).join(', '))}</p>` : '';
    return `<details class="card"><summary><b><i class="sw" style="background:${esc(cfg.color)}"></i>${esc(cfg.name)}</b><span>depuis ${esc(k.first.label)}</span></summary>${seat}${regs}
      <ul>${k.facts.map(f => `<li title="${esc('« ' + f.quote + ' »')}">${esc(f.fact)} ${f.ch.id !== ch.id ? `<span class="from">${esc(f.ch.label)}</span>` : ''}</li>`).join('')}</ul></details>`;
  }).join('') || '<p class="empty">Aucune.</p>';
  return h;
}

function renderEvt(ch) {
  const ev = [...K.events].reverse();
  return `<h3>Ce qui s'est passé jusqu'ici</h3>` + (ev.length ? `<ul class="tl">${ev.map(f => `<li class="${f.ch.id === ch.id ? 'now' : ''}"><span class="when">${esc(f.ch.label)}</span><span><b>${esc(chName(f.subject))}</b> : ${esc(f.text)}</span></li>`).join('')}</ul>` : '<p class="empty">Rien encore.</p>');
}

function renderPane() {
  const ch = C.chapters[state.i], e = C.extractions[ch.id];
  const pane = $('#pane');
  pane.innerHTML = { chap: renderChap, pers: renderPers, mais: renderMais, evt: renderEvt }[state.tab](ch, e);
  document.querySelectorAll('.tab').forEach(t => t.setAttribute('aria-selected', t.dataset.t === state.tab));
  const q = $('#q'); if (q) q.oninput = () => { state.q = q.value; const pos = q.selectionStart; renderPane(); const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos); };
  if (state.focus) { const c = pane.querySelector(`.card[data-id="${CSS.escape(state.focus)}"]`); if (c) c.scrollIntoView({ block: 'start' }); state.focus = null; }
}

/* ---------- sélecteurs ---------- */
const locked = c => state.max !== null && c.i > state.max;
function fillSelectors() {
  const ch = C.chapters[state.i];
  const books = [...new Set(C.chapters.map(c => c.book))];
  $('#book').innerHTML = books.map(b => `<option value="${b}" ${b === ch.book ? 'selected' : ''}>${b}. ${esc(C.books[b].title)}</option>`).join('');
  $('#chap').innerHTML = C.chapters.filter(c => c.book === ch.book).map(c =>
    `<option value="${c.i}" ${c.i === ch.i ? 'selected' : ''} ${locked(c) ? 'disabled' : ''}>${c.n}. ${esc(c.label)}${C.extractions[c.id] ? '' : ' (non analysé)'}${locked(c) ? ' (verrouillé)' : ''}</option>`).join('');
  $('#prev').disabled = state.i === 0;
  $('#next').disabled = state.i >= C.chapters.length - 1 || locked(C.chapters[state.i + 1]);
}
function fillMax() {
  $('#optMax').innerHTML = `<option value="">Aucun verrou</option>` + [...new Set(C.chapters.map(c => c.book))].map(b =>
    `<optgroup label="Livre ${b}">${C.chapters.filter(c => c.book === b).map(c => `<option value="${c.i}" ${state.max === c.i ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</optgroup>`).join('');
}

function go(i, fly = true) {
  i = Math.max(0, Math.min(C.chapters.length - 1, i));
  if (locked(C.chapters[i])) i = state.max;
  state.i = i; K = know(i);
  const id = C.chapters[i].id; if (location.hash.slice(1) !== id) history.replaceState(null, '', '#' + id);
  store.set('last', i);
  fillSelectors(); paintMap(); renderPane(); if (fly) focusChapter();
}

function init() {
  drawMap(); fillMax();
  const fromHash = C.chapters.find(c => c.id === location.hash.slice(1));
  $('#book').onchange = ev => go(C.chapters.find(c => c.book === +ev.target.value).i);
  $('#chap').onchange = ev => go(+ev.target.value);
  $('#prev').onclick = () => go(state.i - 1);
  $('#next').onclick = () => go(state.i + 1);
  document.querySelectorAll('.tab').forEach(t => t.onclick = () => { state.tab = t.dataset.t; renderPane(); });
  $('#pane').onclick = ev => {
    const pl = ev.target.closest('[data-place]'), chr = ev.target.closest('[data-char]');
    if (pl) flyTo([pl.dataset.place]);
    if (chr) { state.focus = canon(chr.dataset.char); state.tab = 'pers'; renderPane(); }
  };
  const ob = $('#optBtn'), op = $('#opts');
  ob.onclick = () => { op.hidden = !op.hidden; ob.setAttribute('aria-expanded', !op.hidden); };
  document.addEventListener('pointerdown', ev => { if (!op.hidden && !op.contains(ev.target) && ev.target !== ob) { op.hidden = true; ob.setAttribute('aria-expanded', false); } });
  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape') { op.hidden = true; ob.setAttribute('aria-expanded', false); }
    if (ev.target.matches('input,select')) return;
    if (ev.key === 'ArrowLeft') go(state.i - 1); if (ev.key === 'ArrowRight' && !$('#next').disabled) go(state.i + 1);
  });
  $('#optOmens').checked = state.omens; $('#optInf').checked = state.inf;
  $('#optOmens').onchange = ev => { state.omens = ev.target.checked; store.set('omens', state.omens); renderPane(); };
  $('#optInf').onchange = ev => { state.inf = ev.target.checked; store.set('inf', state.inf); renderPane(); };
  $('#optMax').onchange = ev => { state.max = ev.target.value === '' ? null : +ev.target.value; store.set('max', state.max); go(state.i, false); };
  window.addEventListener('hashchange', () => { const c = C.chapters.find(x => x.id === location.hash.slice(1)); if (c && c.i !== state.i) go(c.i); });
  go(fromHash ? fromHash.i : store.get('last', 0));
}

Promise.all([fetch('data/geo.json').then(r => r.json()), fetch('data/companion.json').then(r => r.json())])
  .then(([g, c]) => { G = g; C = c; init(); })
  .catch(err => { $('#loading').textContent = 'Impossible de charger les données : ' + err.message; });
}
