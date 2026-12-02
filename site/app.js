{
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('asoiaf.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('asoiaf.' + k, JSON.stringify(v)); } catch (e) {} }
};

const PARCH = '#e8dbb9';
const SNOW = '#eef2f2';

const KIND_LABELS = {
  capitale: 'Capitale',
  ville: 'Cité / Ville',
  chateau: 'Château / Forteresse',
  zone: 'Zone géographique',
  edifice: 'Édifice',
  ile: 'Île',
  riviere: 'Rivière / Fleuve',
  village: 'Village / Hameau',
  quartier: 'Quartier',
  auberge: 'Auberge',
  camp: 'Campement',
  souterrain: 'Souterrain',
  mur: 'Le Mur',
  mer: 'Mer / Baie',
  montagne: 'Montagne',
  tour: 'Tour',
  lac: 'Lac',
  vallee: 'Vallée',
  route: 'Route',
  lieu: 'Lieu'
};

// Mots-clés militaires stricts (extraction 100% locale sur les faits <= chapitre courant, zéro spoiler)
const BATTLE_RE = /\b(bataille|si[èe]ge|assi[èe]g|assaut|embuscade|affrontement|escarmouche|mise [àa] sac|sac de|prise d[eu']|pill[ée]|pillage|razzia|incendie d[eu']|d[ée]route|massacre)\b/i;
const BATTLE_EXCL_RE = /\b(tournoi|joute|m[êe]l[ée]e du tournoi|exercice|entra[îi]nement|r[êe]ve|songe|flammes|vision|proph[ée]tie|annonce un|prochain|plan contre|pr[ée]voit|jadis|autrefois|il y a \d+ ans|r[ée]bellion)\b/i;

const state = {
  i: 0,
  tab: 'chap',
  omens: store.get('omens', true),
  inf: store.get('inf', false),
  max: store.get('max', null),
  showRoute: store.get('showRoute', true),
  showBattles: store.get('showBattles', true),
  showZones: store.get('showZones', true),
  showRegions: store.get('showRegions', true),
  useClusters: store.get('useClusters', true),
  trackedChar: null,      // id canonique d'un personnage épinglé (null = POV courant auto)
  inspect: null,          // { type: 'place'|'region'|'cluster', id, ids, title, focusBattle }
  evtMode: 'all',         // 'all' | 'battles'
  focusChar: null,
  q: ''
};

let G, C, K;
let zoom, root, kScale = 1, lastClusterK = 0, rafCluster = 0;
let mapPlaceById = new Map();
let renderedClusters = new Map();
let renderedSubMap = new Map();
let renderedBattleClusters = new Map();
let lastRenderedTrailKey = null;

/* ---------- Helpers géométrie & savoir ---------- */
const isTrueZone = p => Boolean(p && p.r && (p.kind === 'zone' || p.r >= 32));
const regName = id => G?.regions.find(r => r.id === id)?.name || id;
const houseCfg = id => C.houses[id] || { ...C.houses._default, name: 'Maison ' + id };

function houseShieldHtml(houseId) {
  const cfg = houseCfg(houseId);
  if (cfg.sigil) {
    return `<span class="house-shield"><img src="${esc(cfg.sigil)}" alt="${esc(cfg.name)}"></span>`;
  }
  return `<span class="house-shield"><svg viewBox="-10 -11 20 23" width="20" height="22" aria-hidden="true">
    <path d="M-8-9H8V-1Q8 7 0 11Q-8 7-8-1Z" fill="${esc(cfg.color)}" stroke="#d4a84f" stroke-width="1.4"/>
    <path d="M-5-6H5V-1Q5 4 0 7Q-5 4-5-1Z" fill="none" stroke="${esc(cfg.ink || '#fff')}" stroke-opacity=".35" stroke-width="1"/>
  </svg></span>`;
}

/* ---------- Savoir cumulé jusqu'au chapitre idx (strictement <= idx, zéro spoiler) ---------- */
function know(idx) {
  const R = {
    links: new Map(),
    chars: new Map(),
    houses: new Map(),
    control: new Map(),
    controlHistory: new Map(),
    places: new Map(),
    events: [],
    battles: [],              // liste chronologique des affrontements groupés (ch + place)
    battlesByPlace: new Map(),// place_id -> [battle, ...]
    trailsRaw: new Map(),     // raw char id -> [{ place, ch, isPov, role }]
    last: null,
    currentPovId: null,
    currentPovPlace: null
  };

  const getHouse = (id, ch) => {
    if (!R.houses.has(id)) R.houses.set(id, { id, facts: [], first: ch, seat: null, regions: [] });
    return R.houses.get(id);
  };
  const getPlace = (pid, ch) => {
    if (!R.places.has(pid)) {
      R.places.set(pid, {
        id: pid, first: ch, last: ch,
        mentions: [], events: [], visitors: new Set(), houses: new Set()
      });
    }
    const p = R.places.get(pid);
    p.last = ch;
    return p;
  };
  const pushTrail = (cid, place, ch, isPov) => {
    if (!place || !C.places[place]) return;
    if (!R.trailsRaw.has(cid)) R.trailsRaw.set(cid, []);
    R.trailsRaw.get(cid).push({ place, ch, isPov });
  };

  // Index des noms de lieux déjà découverts (mis à jour au fil de la boucle pour zéro spoiler!)
  const knownPlaceNames = []; // [{ id, low }]
  const knownPlaceSet = new Set();

  for (const ch of C.chapters) {
    if (ch.i > idx) break;
    const e = C.extractions[ch.id];
    if (!e) continue;
    R.last = ch;

    // 1. Lieux de ce chapitre
    const chLocs = e.locations || [];
    const principalLoc = e.movement?.to || chLocs.find(l => l.role === 'principal')?.place_id || chLocs[0]?.place_id || null;

    for (const l of chLocs) {
      if (!C.places[l.place_id]) continue;
      const kp = getPlace(l.place_id, ch);
      kp.mentions.push({ ch, role: l.role, name: l.name, note: l.note || '', quote: l.quote || '', precision: l.precision || '' });
      if (!knownPlaceSet.has(l.place_id)) {
        knownPlaceSet.add(l.place_id);
        const low = (C.places[l.place_id].name || '').toLowerCase();
        if (low.length >= 4) knownPlaceNames.push({ id: l.place_id, low });
      }
    }

    // 2. Personnages & trajectoires brutes
    const isProperName = s => /^[A-ZÀ-ÖØ-Þ]/.test(s || '') && !/^(Le |La |Les |L'|L’|Un |Une |Des |Son |Sa |Ses )/.test(s || '');
    const betterName = (cur, cand) => {
      if (!cur) return cand;
      const cp = isProperName(cur), np = isProperName(cand);
      if (np && !cp) return cand;
      if (cp && !np) return cur;
      // Entre deux noms propres, préférer le plus complet (sans titre excessif > 28 car.)
      if (cand.length <= 28 && cand.length > cur.length) return cand;
      if (cur.length > 28 && cand.length <= 28) return cand;
      return cur;
    };
    const povObj = e.characters.find(c => /^POV/.test(c.role || ''));
    for (const c of e.characters) {
      let k = R.chars.get(c.id);
      if (!k) {
        k = { id: c.id, name: c.name, names: new Set(), first: ch, facts: [], inf: [], isPov: false };
        R.chars.set(c.id, k);
      }
      k.names.add(c.name);
      k.name = betterName(k.name, c.name);
      k.last = ch;
      k.role = c.role;
      if (c.present) k.seen = ch;
      if (/^POV/.test(c.role || '')) k.isPov = true;

      if (povObj && c.id === povObj.id) {
        if (e.movement?.from && C.places[e.movement.from]) {
          pushTrail(c.id, e.movement.from, ch, true);
          getPlace(e.movement.from, ch).visitors.add(c.id);
        }
        if (principalLoc && C.places[principalLoc]) {
          pushTrail(c.id, principalLoc, ch, true);
          getPlace(principalLoc, ch).visitors.add(c.id);
        }
      } else if (c.present && principalLoc && C.places[principalLoc]) {
        pushTrail(c.id, principalLoc, ch, false);
        getPlace(principalLoc, ch).visitors.add(c.id);
      }
    }

    if (ch.i === idx) {
      R.currentPovId = povObj ? povObj.id : null;
      R.currentPovPlace = principalLoc && C.places[principalLoc] ? principalLoc : null;
    }

    // 3. Maisons & contrôle politique
    for (const h of e.houses || []) {
      const kh = getHouse(h.id, ch);
      kh.facts.push({ ...h, ch });
      if (h.seat && C.places[h.seat]) {
        kh.seat = h.seat;
        getPlace(h.seat, ch).houses.add(h.id);
      }
    }
    for (const l of e.identity_links || []) {
      R.links.set(l.from, { ...l, ch });
    }
    for (const c of e.control || []) {
      R.control.set(c.region, { ...c, ch });
      if (!R.controlHistory.has(c.region)) R.controlHistory.set(c.region, []);
      R.controlHistory.get(c.region).push({ ...c, ch });
      getHouse(c.house, ch);
    }

    // 4. Faits, événements liés aux lieux & détection des batailles
    const chBattleMap = new Map(); // placeId -> battleEntry
    const addBattleFact = (pid, factObj) => {
      if (!pid || !C.places[pid]) return;
      getPlace(pid, ch);
      let b = chBattleMap.get(pid);
      if (!b) {
        b = { id: `${ch.id}:${pid}`, placeId: pid, ch, facts: [], subjects: new Set() };
        chBattleMap.set(pid, b);
      }
      if (!b.facts.some(x => x.text === factObj.text)) {
        b.facts.push(factObj);
      }
      if (factObj.subject) b.subjects.add(factObj.subject);
    };

    // Vérifier aussi les notes de lieux mentionnant explicitement une bataille / embuscade / siège
    for (const l of chLocs) {
      if (!C.places[l.place_id] || l.role === 'souvenir') continue;
      const combined = `${l.name || ''} ${l.note || ''}`;
      if (BATTLE_RE.test(combined) && !BATTLE_EXCL_RE.test(combined)) {
        addBattleFact(l.place_id, {
          subject: povObj?.id || null,
          type: 'événement',
          text: l.note || `${l.name} (${l.role})`,
          quote: l.quote || '',
          ch
        });
      }
    }

    for (const f of e.facts || []) {
      const k = R.chars.get(f.subject);
      if (k) k.facts.push({ ...f, ch });

      if (f.type === 'événement') {
        const tl = `${f.text || ''} ${f.quote || ''}`.toLowerCase();

        // Résoudre le lieu le plus précis pour cet événement
        let evPlace = null;
        for (const l of chLocs) {
          if (!C.places[l.place_id] || l.role === 'souvenir') continue;
          const n1 = (l.name || '').toLowerCase();
          const n2 = (C.places[l.place_id].name || '').toLowerCase();
          if ((n1.length >= 4 && tl.includes(n1)) || (n2.length >= 4 && tl.includes(n2))) {
            evPlace = l.place_id;
            break;
          }
        }
        if (!evPlace) {
          // Chercher parmi les lieux déjà connus jusqu'ici (plus longs noms d'abord)
          let bestLen = 0;
          for (const kp of knownPlaceNames) {
            if (kp.low.length >= 5 && kp.low.length > bestLen && tl.includes(kp.low)) {
              evPlace = kp.id;
              bestLen = kp.low.length;
            }
          }
        }
        const isBattle = BATTLE_RE.test(f.text || '') && !BATTLE_EXCL_RE.test(f.text || '');
        const resolvedPlace = evPlace || principalLoc;

        const evRecord = { ...f, ch, placeId: resolvedPlace, isBattle };
        R.events.push(evRecord);

        if (resolvedPlace && C.places[resolvedPlace]) {
          getPlace(resolvedPlace, ch).events.push(evRecord);
        }
        if (isBattle && resolvedPlace && C.places[resolvedPlace]) {
          addBattleFact(resolvedPlace, evRecord);
        }
      }
    }

    for (const b of chBattleMap.values()) {
      R.battles.push(b);
      if (!R.battlesByPlace.has(b.placeId)) R.battlesByPlace.set(b.placeId, []);
      R.battlesByPlace.get(b.placeId).push(b);
    }

    for (const r of e.reader_inferences || []) {
      for (const s of r.subjects) {
        const k = R.chars.get(s);
        if (k) k.inf.push({ ...r, ch });
      }
    }
  }

  // Résoudre les liens d'identité (en chaîne si besoin)
  const resolveId = id => {
    let cur = id, guard = 0;
    while (R.links.has(cur) && guard++ < 8) cur = R.links.get(cur).to;
    return cur;
  };
  R.resolveId = resolveId;

  for (const [from, l] of R.links) {
    const target = resolveId(l.to);
    const a = R.chars.get(from), b = R.chars.get(target);
    if (!a || !b || a === b) continue;
    for (const n of a.names) b.names.add(n);
    b.facts.push(...a.facts, { type: 'identité', text: l.text, quote: l.quote, ch: l.ch });
    b.inf.push(...a.inf);
    if (a.first.i < b.first.i) b.first = a.first;
    if (a.isPov) b.isPov = true;
    R.chars.delete(from);
  }

  // Consolider les parcours par id canonique (déduplication des étapes consécutives identiques)
  R.trails = new Map();
  const mergedRaw = new Map();
  for (const [rawId, steps] of R.trailsRaw) {
    const cid = resolveId(rawId);
    if (!mergedRaw.has(cid)) mergedRaw.set(cid, []);
    mergedRaw.get(cid).push(...steps);
  }
  for (const [cid, steps] of mergedRaw) {
    steps.sort((a, b) => a.ch.i - b.ch.i);
    const stops = [];
    for (const st of steps) {
      const prev = stops[stops.length - 1];
      if (prev && prev.place === st.place) {
        prev.lastCh = st.ch;
        prev.count++;
        if (st.isPov) prev.isPov = true;
      } else {
        stops.push({ place: st.place, firstCh: st.ch, lastCh: st.ch, count: 1, isPov: st.isPov });
      }
    }
    R.trails.set(cid, stops);
  }

  // Normaliser les visiteurs de chaque lieu vers leurs ids canoniques
  for (const kp of R.places.values()) {
    const clean = new Set();
    for (const v of kp.visitors) clean.add(resolveId(v));
    kp.visitors = clean;
  }

  for (const [reg, c] of R.control) {
    if (reg !== 'royaume' && R.houses.has(c.house)) {
      R.houses.get(c.house).regions.push(reg);
    }
  }
  if (R.currentPovId) R.currentPovId = resolveId(R.currentPovId);
  return R;
}

const canon = id => K.resolveId ? K.resolveId(id) : id;
const chName = id => K.chars.get(canon(id))?.name || id;

/* ---------- Hiérarchie & icônes des lieux ---------- */
function getSeatsMap() {
  const seats = new Map();
  for (const h of K.houses.values()) {
    if (h.seat) seats.set(h.seat, h.id);
  }
  return seats;
}

function getPlaceTier(id, p, seats, nowSet) {
  const kingCtrl = K.control.get('royaume');
  const kingSeat = kingCtrl ? K.houses.get(kingCtrl.house)?.seat : null;
  const isCapital = id === 'port-real' || (kingSeat && id === kingSeat && id !== 'peyredragon');
  if (isCapital) return { tier: 0, isCapital: true, icon: 'capital', kindLabel: 'Capitale' };

  const sh = seats.get(id);
  const isGreatSeat = sh && (K.houses.get(sh)?.regions.length > 0 || ['stark', 'tully', 'arryn', 'lannister', 'baratheon', 'targaryen', 'greyjoy', 'martell', 'tyrell'].includes(sh));
  const isMajorCity = p.kind === 'ville' && !isTrueZone(p) && ((p.size || 0) >= 4 || ['braavos', 'pentos', 'volantis', 'qarth', 'vaes-dothrak', 'meereen', 'meeren', 'astapor', 'yunkai', 'yukai', 'villevieille', 'blancport', 'port-lannis', 'goeville', 'asshai', 'myr', 'lys', 'tyrosh', 'norvos', 'qohor', 'valyria'].includes(id));
  const isMajorCastle = (p.size || 0) >= 4 || ['winterfell', 'vivesaigues', 'castral-roc', 'hautjardin', 'accalmie', 'les-eyrie', 'lancehelion', 'pyk', 'peyredragon', 'chateaunoir', 'harrenhal', 'les-jumeaux', 'moat-cailin'].includes(id);

  let icon = 'nature';
  if (sh) icon = 'seat';
  else if (p.kind === 'ville') icon = 'city';
  else if (p.kind === 'chateau') icon = 'castle';
  else if (p.kind === 'mur') icon = 'wall';
  else if (p.kind === 'village') icon = 'village';
  else if (p.kind === 'auberge') icon = 'inn';
  else if (p.kind === 'camp') icon = 'camp';
  else if (['edifice', 'tour', 'quartier', 'souterrain'].includes(p.kind)) icon = 'building';

  const kindLabel = sh ? `Siège · ${houseCfg(sh).name}` : (KIND_LABELS[p.kind] || 'Lieu');

  if (isGreatSeat || isMajorCity || isMajorCastle || p.kind === 'mur') {
    return { tier: 1, isCapital: false, seat: sh, icon, kindLabel };
  }
  if (p.kind === 'chateau' || p.kind === 'ville' || p.kind === 'ile' || sh || nowSet.has(id) || K.battlesByPlace.has(id)) {
    return { tier: 2, isCapital: false, seat: sh, icon, kindLabel };
  }
  return { tier: 3, isCapital: false, seat: sh, icon, kindLabel };
}

/* ---------- Dessin statique de la carte ---------- */
function drawMap() {
  const svg = d3.select('#map');
  let seed = 11;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  G.provinces.forEach(p => {
    p.tone = d3.interpolateRgb(PARCH, rnd() < .5 ? '#d9c69e' : '#f2e8cf')(rnd() * .5);
  });

  const defs = `<defs>
    <radialGradient id="seaGrad" cx="42%" cy="45%" r="70%">
      <stop offset="0%" stop-color="#6e98a8"/>
      <stop offset="60%" stop-color="#4e7889"/>
      <stop offset="100%" stop-color="#355566"/>
    </radialGradient>
    <pattern id="waves" width="72" height="28" patternUnits="userSpaceOnUse">
      <path d="M0 14q18-7 36 0t36 0" fill="none" stroke="#ffffff" stroke-opacity=".09" stroke-width="1.3"/>
    </pattern>
    <pattern id="graticule" width="240" height="240" patternUnits="userSpaceOnUse">
      <path d="M240 0H0V240" fill="none" stroke="#ffffff" stroke-opacity=".05" stroke-width="1"/>
    </pattern>
    <filter id="landShadow" x="-5%" y="-5%" width="110%" height="110%">
      <feDropShadow dx="0" dy="2" stdDeviation="4" flood-color="#1b303a" flood-opacity=".45"/>
    </filter>

    <!-- Relief -->
    <g id="tree"><path d="M0-13L5.5-3H2.3L4.6 1H-4.6L-2.3-3H-5.5Z" fill="#4f7c46" opacity=".82"/><path d="M0-13L5.5-3H2.3L4.6 1H0Z" fill="#375c34" opacity=".82"/><rect x="-.7" y="1" width="1.4" height="2.2" fill="#5b3f26"/></g>
    <g id="mount"><path d="M-12 1L-1-16L10 1Z" fill="#a8906e" opacity=".85"/><path d="M-1-16L10 1H1Z" fill="#7c664a" opacity=".85"/><path d="M-1-16L-4.5-10.5L-1.8-11.5L1-8.8L3-12.5Z" fill="#f7f4ee" opacity=".88"/></g>
    <g id="reed" stroke="#5d7547" stroke-width="1.2" opacity=".8"><path d="M-3 0V-7M0 0V-9M3 0V-6"/></g>
    <g id="grass" stroke="#9e8747" stroke-width="1.1" fill="none" opacity=".7"><path d="M-4 0q2-5 3-6M0 0V-6M4 0q-2-5-3-6"/></g>

    <!-- Icônes sémantiques de lieux -->
    <g id="icon-capital">
      <circle r="13.5" fill="#24130d" stroke="#f2d894" stroke-width="2"/>
      <path d="M-8 6V-2H-5.5V-5H-3V-2H-1.5V-7L0-9.5L1.5-7V-2H3V-5H5.5V-2H8V6Z" fill="#f2d894"/>
      <path d="M-4.5-11.5L-2.5-9.5L0-12.5L2.5-9.5L4.5-11.5L3.8-8.2H-3.8Z" fill="#e03131" stroke="#f2d894" stroke-width=".7"/>
      <rect x="-1.5" y="1.5" width="3" height="4.5" fill="#24130d"/>
    </g>

    <g id="icon-city">
      <circle r="10.5" fill="#291c12" stroke="#e8dbb9" stroke-width="1.6"/>
      <path d="M-6.5 4.5V-2.5H-4V-5H-1.5V-1.5H1V-5.5H4V-2H6.5V4.5Z" fill="#e8dbb9"/>
      <rect x="-1.2" y="1" width="2.4" height="3.5" fill="#291c12"/>
    </g>

    <g id="icon-castle">
      <circle r="9.5" fill="#3a2617" stroke="#f6efdf" stroke-width="1.5"/>
      <path d="M-5.5 4.2V-3.8H-3.3V-1.8H-1.1V-3.8H1.1V-1.8H3.3V-3.8H5.5V4.2Z" fill="#f6efdf"/>
      <rect x="-1.3" y=".5" width="2.6" height="3.7" fill="#3a2617"/>
    </g>

    <g id="icon-wall">
      <rect x="-9" y="-6.5" width="18" height="13" rx="3" fill="#294657" stroke="#e4f2f8" stroke-width="1.5"/>
      <path d="M-6 3.5V-3H-3.5V-1H-1V-3H1V-1H3.5V-3H6V3.5Z" fill="#dff0f7"/>
    </g>

    <g id="icon-village">
      <circle r="7.5" fill="#4b3622" stroke="#f2e6cf" stroke-width="1.3"/>
      <path d="M-4 3V-1L0-4.2L4-1V3Z" fill="#f2e6cf"/>
    </g>

    <g id="icon-inn">
      <circle r="7.5" fill="#5e391b" stroke="#f4dfb3" stroke-width="1.3"/>
      <path d="M-3.8 3.2V-3.2H3.8V3.2M-4.5-3.2H4.5" fill="none" stroke="#f4dfb3" stroke-width="1.4" stroke-linecap="round"/>
      <circle cx="0" cy=".2" r="1.5" fill="#f4dfb3"/>
    </g>

    <g id="icon-camp">
      <circle r="7.5" fill="#4f291c" stroke="#f2dec0" stroke-width="1.3"/>
      <path d="M-4.5 3.2L0-3.8L4.5 3.2Z" fill="#f2dec0"/>
      <path d="M0-3.8V3.2" stroke="#4f291c" stroke-width="1"/>
    </g>

    <g id="icon-building">
      <circle r="6.8" fill="#36281e" stroke="#e6d6b8" stroke-width="1.2"/>
      <path d="M-3 3V-2.5L0-4L3-2.5V3Z" fill="#e6d6b8"/>
    </g>

    <g id="icon-nature">
      <circle r="6.2" fill="#2c4438" stroke="#e6dec8" stroke-width="1.2"/>
      <path d="M0-3.3L3.3 0L0 3.3L-3.3 0Z" fill="#e6dec8"/>
    </g>

    <path id="shield" d="M-8-10H8V-1Q8 7 0 11.5Q-8 7-8-1Z"/>

    <!-- Icône de bataille : deux épées croisées -->
    <g id="icon-battle">
      <circle class="battle-bg" r="11"/>
      <g stroke="#f5efe2" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" fill="none">
        <path d="M-5.5 5.5L5.2-5.2M5.2-5.2L5.5-2.5M5.2-5.2L2.5-5.5"/>
        <path d="M-5.8 2.2L-2.2 5.8"/>
        <path d="M5.5 5.5L-5.2-5.2M-5.2-5.2L-5.5-2.5M-5.2-5.2L-2.5-5.5"/>
        <path d="M5.8 2.2L2.2 5.8"/>
      </g>
    </g>

    <!-- Flèches de parcours -->
    <marker id="arr-hist" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M1 1.5L8.5 5L1 8.5Z" fill="#e2b44e"/>
    </marker>
    <marker id="arr-recent" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M0.5 1L9 5L0.5 9Z" fill="#e03131"/>
    </marker>
  </defs>`;

  const big = Math.max(G.width, G.height) * 2.5;
  const labels = G.regions.filter(r => !['nouveau-don', 'don-brandon'].includes(r.id)).map(r => {
    const w = Math.max(r.w, 95);
    const size = Math.max(18, Math.min(62, w / (r.name.length * .76)));
    return `<path id="arc-${r.id}" d="M${r.x - w / 2},${r.y + w * .04}Q${r.x},${r.y - w * .09} ${r.x + w / 2},${r.y + w * .04}" fill="none"/>
      <text class="rlabel" data-r="${r.id}" style="font-size:${size.toFixed(0)}px"><textPath href="#arc-${r.id}" startOffset="50%" text-anchor="middle">${esc(r.name.toUpperCase())}</textPath></text>`;
  }).join('');

  const seaLabels = (G.seas || []).map(s =>
    `<text class="sea-label" transform="translate(${s.x},${s.y}) rotate(${s.rot || 0})" text-anchor="middle" style="font-size:${s.size || 32}px">${esc(s.name)}</text>`
  ).join('');

  // Rose des vents dans la mer du Crépuscule
  const cx = Math.round(G.width * 0.055), cy = Math.round(G.height * 0.85);
  const compass = `<g transform="translate(${cx},${cy})" opacity=".35" pointer-events="none">
    <circle r="72" fill="none" stroke="#f5ecd7" stroke-width="1.5"/>
    <circle r="62" fill="none" stroke="#f5ecd7" stroke-width=".8" stroke-dasharray="4 4"/>
    <path d="M0-80L11-11L80 0L11 11L0 80L-11 11L-80 0L-11-11Z" fill="#f5ecd7"/>
    <path d="M0-80L11-11L0 0Z M80 0L11 11L0 0Z M0 80L-11 11L0 0Z M-80 0L-11-11L0 0Z" fill="#2c4b59"/>
    <text y="-88" text-anchor="middle" font-family="Cinzel,serif" font-weight="700" font-size="22" fill="#f5ecd7">N</text>
  </g>`;

  svg.html(defs + `<g id="root">
    <rect x="${-big}" y="${-big}" width="${big * 2 + G.width}" height="${big * 2 + G.height}" fill="url(#seaGrad)"/>
    <rect x="${-big}" y="${-big}" width="${big * 2 + G.width}" height="${big * 2 + G.height}" fill="url(#waves)"/>
    <rect x="${-big}" y="${-big}" width="${big * 2 + G.width}" height="${big * 2 + G.height}" fill="url(#graticule)"/>
    ${seaLabels}
    ${compass}
    <path d="${G.land}" fill="none" stroke="#f6edd8" stroke-opacity=".42" stroke-width="12" stroke-linejoin="round" filter="url(#landShadow)"/>
    <path d="${G.land}" fill="${PARCH}" stroke="#3e2a17" stroke-width="1.8"/>
    <g id="provs">${G.provinces.map((p, i) => `<path class="prov" data-i="${i}" data-r="${p.r}" d="${p.d}" fill="${p.tone}"/>`).join('')}</g>
    <path d="${G.snow}" fill="${SNOW}" fill-opacity=".55" pointer-events="none"/>
    <g pointer-events="none">${G.regions.map(r => `<path class="reg-border" d="${r.d}"/>`).join('')}</g>
    <path d="${G.lakes}" fill="#537d8f" stroke="#355666" stroke-width=".9" pointer-events="none"/>
    <path d="${G.rivers}" fill="none" stroke="#4f8096" stroke-width="1.8" stroke-linecap="round" pointer-events="none"/>
    <path d="${G.roads}" fill="none" stroke="#755330" stroke-width="1.4" stroke-dasharray="5 5" stroke-opacity=".55" pointer-events="none"/>
    <g pointer-events="none">${G.sprites.map(s => `<use href="#${s[0]}" transform="translate(${s[1]},${s[2]}) scale(${s[3]})"/>`).join('')}</g>
    <path d="${G.wall}" fill="none" stroke="#ffffff" stroke-width="7.5" stroke-linecap="round" pointer-events="none"/>
    <path d="${G.wall}" fill="none" stroke="#96b2bf" stroke-width="2.6" pointer-events="none"/>
    <g id="labels">${labels}</g>
    <g id="layer-zones"></g>
    <g id="layer-trail"></g>
    <g id="layer-places"></g>
    <g id="layer-battles"></g>
    <g id="layer-pov"></g>
  </g>`);

  root = svg.select('#root');
  zoom = d3.zoom().scaleExtent([0.16, 10]).on('zoom', ev => {
    root.attr('transform', ev.transform);
    kScale = ev.transform.k;
    root.select('#labels').attr('opacity', Math.max(.14, Math.min(1, 1.85 - kScale * .85)));
    // Mise à l'échelle instantanée des éléments non-scalés
    const inv = 1 / kScale;
    root.selectAll('.inv-scale').attr('transform', function () {
      return `translate(${this.dataset.x},${this.dataset.y}) scale(${inv})`;
    });
    // Recalculer clusters & anti-collision de labels quand le niveau de zoom varie sensiblement
    if (Math.abs(Math.log(kScale / (lastClusterK || 1))) > 0.14) {
      if (!rafCluster) {
        rafCluster = requestAnimationFrame(() => {
          rafCluster = 0;
          if (K) renderDynamicMarkers();
        });
      }
    }
  });
  svg.call(zoom).on('dblclick.zoom', null);
  fitWesteros(0);

  // Interactions souris (hover tooltip + clic)
  const tip = $('#tip'), wrap = $('.mapwrap');
  svg.on('mousemove', ev => {
    const t = ev.target;
    const povEl = t.closest?.('.pov-banner, .pov-beacon-core');
    const battleEl = t.closest?.('.battle-pin');
    const stopEl = t.closest?.('.trail-stop');
    const clEl = t.closest?.('.cluster');
    const plEl = t.closest?.('.place');
    const znEl = t.closest?.('.zone-hit');
    const prEl = t.closest?.('.prov');

    let html = '';
    if (povEl) {
      const pid = K.currentPovPlace;
      const p = C.places[pid];
      html = `<b>Position actuelle · ${esc(chName(K.currentPovId || ''))}</b>
        <span class="tip-sub">${esc(p?.name || '')} (${esc(C.chapters[state.i].label)})</span>
        <div class="tip-cta">Cliquer pour inspecter ce lieu</div>`;
    } else if (battleEl) {
      const bcid = battleEl.dataset.bcid;
      if (bcid && renderedBattleClusters.has(bcid)) {
        const bc = renderedBattleClusters.get(bcid);
        const names = bc.places.slice(0, 5).map(pid => `<li>${esc(C.places[pid]?.name || pid)} (${(K.battlesByPlace.get(pid) || []).length})</li>`).join('');
        const more = bc.places.length > 5 ? `<span class="tip-sub">+ ${bc.places.length - 5} autres sites</span>` : '';
        html = `<b>⚔ ${bc.total} affrontements (${bc.places.length} lieux)</b><ul>${names}</ul>${more}<div class="tip-cta">Cliquer pour zoomer sur ces batailles</div>`;
      } else {
        const pid = battleEl.dataset.place;
        const bs = K.battlesByPlace.get(pid) || [];
        const last = bs[bs.length - 1];
        html = `<b>⚔ ${esc(C.places[pid]?.name || pid)}</b>
          <span class="tip-sub">${bs.length} affrontement${bs.length > 1 ? 's' : ''} jusqu'ici · ${esc(bs.map(b => b.ch.label).join(', '))}</span>
          ${last?.facts[0] ? `<div class="tip-meta">${esc(last.facts[0].text)}</div>` : ''}
          <div class="tip-cta">Cliquer pour le détail de la bataille</div>`;
      }
    } else if (stopEl) {
      const pid = stopEl.dataset.place;
      const lbl = stopEl.dataset.ch;
      const idxStep = stopEl.dataset.step;
      html = `<b>Étape ${esc(idxStep)} · ${esc(C.places[pid]?.name || pid)}</b>
        <span class="tip-sub">${esc(lbl)}</span>
        <div class="tip-cta">Cliquer pour inspecter ce lieu</div>`;
    } else if (clEl) {
      const cl = renderedClusters.get(clEl.dataset.cid);
      if (cl) {
        const names = cl.items.slice(0, 6).map(it => `<li>${esc(it.p.name)}</li>`).join('');
        const more = cl.items.length > 6 ? `<span class="tip-sub">+ ${cl.items.length - 6} autres lieux</span>` : '';
        html = `<b>Groupe de ${cl.items.length} lieux</b><ul>${names}</ul>${more}<div class="tip-cta">Cliquer pour zoomer ou explorer</div>`;
      }
    } else if (plEl) {
      const id = plEl.dataset.id;
      const p = C.places[id];
      const kp = K.places.get(id);
      const sub = renderedSubMap.get(id);
      const bs = K.battlesByPlace.get(id);
      html = `<b>${esc(p.name)}</b>
        <span class="tip-sub">${esc(plEl.dataset.kind || '')}${kp ? ` · depuis ${esc(kp.first.label)}` : ''}</span>
        ${kp ? `<div class="tip-meta">${kp.mentions.length} mention${kp.mentions.length > 1 ? 's' : ''}${kp.events.length ? ` · ${kp.events.length} événement${kp.events.length > 1 ? 's' : ''}` : ''}${bs ? ` · ⚔ ${bs.length}` : ''}</div>` : ''}
        ${sub?.length ? `<div class="tip-sub">+ ${sub.length} lieu${sub.length > 1 ? 'x' : ''} rattaché${sub.length > 1 ? 's' : ''} ici</div>` : ''}
        <div class="tip-cta">Cliquer pour voir tout ce qu'on sait</div>`;
    } else if (znEl) {
      const id = znEl.dataset.id;
      const p = C.places[id];
      const kp = K.places.get(id);
      html = `<b>Zone · ${esc(p.name)}</b>
        <span class="tip-sub">${kp ? `Depuis ${esc(kp.first.label)} · ${kp.mentions.length} mention${kp.mentions.length > 1 ? 's' : ''}` : ''}</span>
        ${kp?.events.length ? `<div class="tip-meta">${kp.events.length} événement${kp.events.length > 1 ? 's' : ''} dans cette zone</div>` : ''}
        <div class="tip-cta">Cliquer pour explorer cette zone</div>`;
    } else if (prEl) {
      const r = prEl.dataset.r;
      const c = K.control.get(r);
      html = `<b>${esc(regName(r))}</b>`
        + (c ? `<span class="tip-sub">${esc(houseCfg(c.house).name)}</span><div class="tip-meta">${esc(c.text)} (${esc(c.ch.label)})</div>`
          : `<span class="tip-sub">Rien n'est encore dit de qui tient cette région.</span>`)
        + `<div class="tip-cta">Cliquer pour voir la fiche de la région</div>`;
    }

    if (!html) { tip.hidden = true; return; }
    tip.innerHTML = html;
    tip.hidden = false;
    const b = wrap.getBoundingClientRect();
    const x = ev.clientX - b.left + 16;
    const y = ev.clientY - b.top + 16;
    const tw = tip.offsetWidth || 260, th = tip.offsetHeight || 80;
    tip.style.left = Math.max(8, Math.min(x, b.width - tw - 12)) + 'px';
    tip.style.top = Math.max(8, Math.min(y, b.height - th - 12)) + 'px';
  }).on('mouseleave', () => { tip.hidden = true; });

  svg.on('click', ev => {
    const t = ev.target;
    const povEl = t.closest?.('.pov-banner, .pov-beacon-core');
    if (povEl && K.currentPovPlace) {
      openPlaceInspector(K.currentPovPlace);
      return;
    }
    const battleEl = t.closest?.('.battle-pin');
    if (battleEl) {
      const bcid = battleEl.dataset.bcid;
      if (bcid && renderedBattleClusters.has(bcid)) {
        const bc = renderedBattleClusters.get(bcid);
        const pts = bc.places.map(pid => C.places[pid]).filter(Boolean);
        const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
        const spread = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
        if (spread > 6 && kScale < 5.5) {
          fitBox(pts.map(p => [p.x, p.y]), 650, Math.min(8, Math.max(kScale * 2.1, 2.4)));
        } else {
          state.inspect = { type: 'cluster', ids: bc.places, title: `⚔ ${bc.total} affrontements (${bc.places.length} lieux)` };
          state.tab = 'lieu';
          renderPane();
        }
        return;
      }
      openPlaceInspector(battleEl.dataset.place, true);
      return;
    }
    const stopEl = t.closest?.('.trail-stop');
    if (stopEl) {
      openPlaceInspector(stopEl.dataset.place);
      return;
    }
    const clEl = t.closest?.('.cluster');
    if (clEl) {
      const cl = renderedClusters.get(clEl.dataset.cid);
      if (!cl) return;
      const xs = cl.items.map(i => i.p.x), ys = cl.items.map(i => i.p.y);
      const spread = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
      if (spread > 6 && kScale < 5.5) {
        fitBox(cl.items.map(i => [i.p.x, i.p.y]), 650, Math.min(8, Math.max(kScale * 2.1, 2.6)));
      } else {
        state.inspect = { type: 'cluster', ids: cl.items.map(i => i.id), title: `Groupe de ${cl.items.length} lieux` };
        state.tab = 'lieu';
        renderPane();
      }
      return;
    }
    const plEl = t.closest?.('.place');
    if (plEl) {
      openPlaceInspector(plEl.dataset.id);
      return;
    }
    const znEl = t.closest?.('.zone-hit');
    if (znEl) {
      openPlaceInspector(znEl.dataset.id);
      return;
    }
    const prEl = t.closest?.('.prov');
    if (prEl) {
      openRegionInspector(prEl.dataset.r);
    }
  });

  $('#zin').onclick = () => svg.transition().duration(280).call(zoom.scaleBy, 1.55);
  $('#zout').onclick = () => svg.transition().duration(280).call(zoom.scaleBy, 1 / 1.55);
  $('#zfit').onclick = () => focusChapter();
  $('#zworld').onclick = () => fitWorld();
  $('#loading').remove();
  $('#credit').textContent = G.attribution;
}

function fitBox(pts, dur = 800, maxK = 1.6) {
  const svg = d3.select('#map'), node = svg.node();
  const W = node.clientWidth || 900, H = node.clientHeight || 600;
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), pad = 75;
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const k = Math.max(0.2, Math.min(maxK, (W - pad * 2) / Math.max(x1 - x0, 60), (H - pad * 2) / Math.max(y1 - y0, 60)));
  const t = d3.zoomIdentity.translate(W / 2 - k * (x0 + x1) / 2, H / 2 - k * (y0 + y1) / 2).scale(k);
  (dur ? svg.transition().duration(dur).ease(d3.easeCubicInOut) : svg).call(zoom.transform, t);
}

function fitWesteros(dur = 700) {
  fitBox([[150, 120], [1480, 2600]], dur, 1.2);
}

function fitWorld(dur = 850) {
  fitBox([[80, 80], [G.width - 80, G.height - 80]], dur, 1.0);
}

function flyTo(ids, maxK = 2.0) {
  const pts = [];
  for (const id of ids) {
    const p = C.places[id];
    if (!p) continue;
    const r = isTrueZone(p) ? Math.min(p.r, 180) : 55;
    pts.push([p.x - r, p.y - r], [p.x + r, p.y + r]);
  }
  if (pts.length) fitBox(pts, 750, maxK);
}

function focusChapter() {
  const e = C.extractions[C.chapters[state.i].id];
  if (!e) return fitWesteros();
  const ids = [];
  if (K.currentPovPlace) ids.push(K.currentPovPlace);
  for (const l of e.locations) {
    if (l.role !== 'mentionné' && l.role !== 'souvenir' && C.places[l.place_id]) ids.push(l.place_id);
  }
  const activeTrailId = getActiveTrailCharId();
  if (state.showRoute && activeTrailId) {
    const trail = K.trails.get(activeTrailId);
    if (trail && trail.length >= 2) {
      ids.push(trail[trail.length - 2].place);
    }
  }
  if (ids.length) flyTo(ids, 1.5);
  else if (e.locations.length) flyTo(e.locations.map(l => l.place_id), 1.3);
  else fitWesteros();
}

function getActiveTrailCharId() {
  if (!state.showRoute) return null;
  if (state.trackedChar && K.chars.has(state.trackedChar)) return state.trackedChar;
  return K.currentPovId || null;
}

/* ---------- Rendu complet de la carte (provinces + parcours + zones + clusters + batailles + POV) ---------- */
function paintMap() {
  // 1. Coloration politique des provinces
  d3.selectAll('.prov').attr('fill', function () {
    const base = G.provinces[this.dataset.i].tone;
    if (!state.showRegions) return base;
    const c = K.control.get(this.dataset.r);
    return c ? d3.interpolateRgb(base, houseCfg(c.house).color)(.56) : base;
  });
  d3.selectAll('.rlabel').classed('known', function () { return state.showRegions && K.control.has(this.dataset.r); });

  // 2. Mise à jour des compteurs & badges HUD
  const uniqueBattlePlaces = K.battlesByPlace.size;
  $('#battleCount').textContent = uniqueBattlePlaces;
  updatePosBadge();
  fillTrackerSelect();

  // 3. Couches dynamiques
  renderTrailLayer();
  renderDynamicMarkers();
}

function updatePosBadge() {
  const badge = $('#posBadge');
  const pid = K.currentPovPlace;
  const p = pid ? C.places[pid] : null;
  if (!p) { badge.hidden = true; return; }
  const povLabel = K.currentPovId ? chName(K.currentPovId) : C.chapters[state.i].label;
  $('#posPov').textContent = `Position actuelle · ${povLabel}`;
  $('#posPlace').textContent = p.name;
  badge.hidden = false;
}

function fillTrackerSelect() {
  const sel = $('#trackSelect');
  const resetBtn = $('#trackReset');
  // Personnages ayant au moins 1 étape connue (POV d'abord, puis autres triés par nb d'étapes)
  const list = [...K.chars.values()]
    .map(c => ({ c, stops: K.trails.get(c.id)?.length || 0 }))
    .filter(x => x.stops >= 1)
    .sort((a, b) => (b.c.isPov - a.c.isPov) || (b.stops - a.stops) || a.c.name.localeCompare(b.c.name, 'fr'));

  const povLabel = K.currentPovId ? chName(K.currentPovId) : 'POV du chapitre';
  const pinned = state.trackedChar && K.chars.has(state.trackedChar) ? state.trackedChar : '';

  sel.innerHTML = `<option value="">Parcours auto : ${esc(povLabel)}</option>`
    + list.map(({ c, stops }) =>
      `<option value="${esc(c.id)}" ${pinned === c.id ? 'selected' : ''}>${c.isPov ? '★ ' : ''}${esc(c.name)} (${stops} étape${stops > 1 ? 's' : ''})</option>`
    ).join('');
  resetBtn.hidden = !pinned;
}

/* ---------- Couche Parcours permanent du personnage ---------- */
function renderTrailLayer() {
  const layer = root.select('#layer-trail');
  const cid = getActiveTrailCharId();
  if (!cid) { layer.html(''); lastRenderedTrailKey = null; return; }

  const stops = K.trails.get(cid);
  if (!stops || stops.length < 2) { layer.html(''); lastRenderedTrailKey = null; return; }

  const segCurve = (a, b, idx) => {
    const dx = b.x - a.x, dy = b.y - a.y;
    const dist = Math.hypot(dx, dy) || 1;
    const bend = Math.min(0.22, 30 / dist + 0.08) * (idx % 2 === 0 ? 1 : -1);
    const mx = (a.x + b.x) / 2 - dy * bend;
    const my = (a.y + b.y) / 2 + dx * bend;
    return `M${a.x},${a.y}Q${mx.toFixed(1)},${my.toFixed(1)} ${b.x},${b.y}`;
  };

  let html = '';
  const n = stops.length;
  for (let i = 0; i < n - 1; i++) {
    const a = C.places[stops[i].place];
    const b = C.places[stops[i + 1].place];
    if (!a || !b || (a.x === b.x && a.y === b.y)) continue;
    const d = segCurve(a, b, i);
    const isRecent = i === n - 2;
    if (isRecent) {
      html += `<path class="trail-halo" stroke-width="7.5" d="${d}"/>`;
      html += `<path id="trail-recent-seg" class="trail-recent" d="${d}" marker-end="url(#arr-recent)"/>`;
    } else {
      html += `<path class="trail-halo" stroke-width="5" d="${d}"/>`;
      html += `<path class="trail-hist" d="${d}" marker-end="url(#arr-hist)"/>`;
    }
  }

  // Points d'étapes numérotés avec anti-chevauchement à l'écran (départ & arrivée toujours conservés)
  const inv = 1 / kScale;
  const minStopDist = 18 / kScale;
  const keptStops = [];
  stops.forEach((st, idx) => {
    const p = C.places[st.place];
    if (!p) return;
    const isStart = idx === 0;
    const isEnd = idx === n - 1;
    if (!isStart && !isEnd) {
      const endP = C.places[stops[n - 1].place];
      if (endP && Math.hypot(endP.x - p.x, endP.y - p.y) < minStopDist) return;
      if (keptStops.some(kp => Math.hypot(kp.x - p.x, kp.y - p.y) < minStopDist)) return;
    }
    keptStops.push(p);
    const chSpan = st.firstCh.id === st.lastCh.id ? st.firstCh.label : `${st.firstCh.label} → ${st.lastCh.label}`;
    const cls = `trail-stop inv-scale${isStart ? ' is-start' : ''}${isEnd ? ' is-recent' : ''}`;
    html += `<g class="${cls}" data-place="${esc(st.place)}" data-step="${idx + 1}" data-ch="${esc(chSpan)}" data-x="${p.x}" data-y="${p.y}" transform="translate(${p.x},${p.y}) scale(${inv})">
      <circle r="${isEnd ? 8.5 : 6.8}"/>
      <text y="3.3" text-anchor="middle">${idx + 1}</text>
    </g>`;
  });

  layer.html(html);

  const trailKey = `${state.i}:${cid}:${n}`;
  if (trailKey !== lastRenderedTrailKey && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    lastRenderedTrailKey = trailKey;
    const rec = layer.select('#trail-recent-seg').node();
    if (rec) {
      const L = rec.getTotalLength();
      d3.select(rec).attr('stroke-dasharray', `${L} ${L}`).attr('stroke-dashoffset', L)
        .transition().delay(180).duration(1000).ease(d3.easeCubicOut).attr('stroke-dashoffset', 0)
        .on('end', function () { d3.select(this).attr('stroke-dasharray', null).attr('stroke-dashoffset', null); });
    }
  }
}

/* ---------- Couches dynamiques : Zones, Lieux + Clusters + Anti-collision, Batailles, Position POV ---------- */
function renderDynamicMarkers() {
  lastClusterK = kScale;
  const inv = 1 / kScale;
  const e = C.extractions[C.chapters[state.i].id];
  const nowSet = new Set(e ? e.locations.map(l => l.place_id) : []);
  const seats = getSeatsMap();
  const selPlaceId = state.inspect?.type === 'place' ? state.inspect.id : null;

  // Anti-collision globale des étiquettes (en pixels écran)
  const placedLabelBoxes = [];
  const labelFits = (sx, sy, text, fontSize) => {
    const w = text.length * fontSize * 0.57 + 12;
    const h = fontSize + 6;
    const x0 = sx - w / 2, x1 = sx + w / 2, y0 = sy - h / 2, y1 = sy + h / 2;
    for (const b of placedLabelBoxes) {
      if (x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]) return false;
    }
    placedLabelBoxes.push([x0, y0, x1, y1]);
    return true;
  };

  // Réserver en priorité absolue le bandeau de la position actuelle du POV
  if (K.currentPovPlace && C.places[K.currentPovPlace]) {
    const pp = C.places[K.currentPovPlace];
    placedLabelBoxes.push([pp.x * kScale - 102, pp.y * kScale - 66, pp.x * kScale + 102, pp.y * kScale + 14]);
  }

  // --- 1. Lieux ponctuels + Clustering intelligent par importance ---
  const points = [];
  for (const [id] of K.places) {
    const p = C.places[id];
    if (!p || isTrueZone(p)) continue;
    const meta = getPlaceTier(id, p, seats, nowSet);
    const isPovHere = id === K.currentPovPlace;
    const isSel = id === selPlaceId;
    const prio = (isPovHere ? 1000 : 0) + (isSel ? 500 : 0) + (meta.tier === 0 ? 400 : meta.tier === 1 ? 250 : meta.tier === 2 ? 120 : 40) + (nowSet.has(id) ? 90 : 0) + (K.battlesByPlace.has(id) ? 50 : 0);
    points.push({ id, p, meta, isPovHere, isSel, now: nowSet.has(id), prio });
  }
  points.sort((a, b) => b.prio - a.prio);

  const visibleMarkers = [];
  const clusters = [];
  renderedClusters = new Map();
  renderedSubMap = new Map();

  if (!state.useClusters) {
    visibleMarkers.push(...points);
  } else {
    const attachRadius = 36 / kScale;
    const clusterRadius = 48 / kScale;

    // Étape A : figer les lieux majeurs (Capitales Tier 0, Grandes cités & sièges Tier 1, position actuelle, lieu sélectionné)
    const pinned = [];
    const rest = [];
    for (const pt of points) {
      const keepPinned = pt.isPovHere || pt.isSel || pt.meta.tier === 0 || (pt.meta.tier === 1 && kScale >= 0.14);
      if (keepPinned) {
        const clash = pinned.find(a => !pt.isPovHere && !pt.isSel && Math.hypot(a.p.x - pt.p.x, a.p.y - pt.p.y) < (24 / kScale));
        if (clash) {
          if (!renderedSubMap.has(clash.id)) renderedSubMap.set(clash.id, []);
          renderedSubMap.get(clash.id).push(pt);
        } else {
          pinned.push(pt);
          visibleMarkers.push(pt);
        }
      } else {
        rest.push(pt);
      }
    }

    // Étape B : rattacher les lieux secondaires/édifices proches d'une cité épinglée
    const unattached = [];
    for (const pt of rest) {
      if (kScale < 3.4) {
        let host = null, bestD = attachRadius;
        for (const a of pinned) {
          const d = Math.hypot(a.p.x - pt.p.x, a.p.y - pt.p.y);
          if (d < bestD) { bestD = d; host = a; }
        }
        if (host) {
          if (!renderedSubMap.has(host.id)) renderedSubMap.set(host.id, []);
          renderedSubMap.get(host.id).push(pt);
          continue;
        }
      }
      unattached.push(pt);
    }

    // Étape C : regrouper le reste en clusters écran
    const used = new Set();
    for (let i = 0; i < unattached.length; i++) {
      const a = unattached[i];
      if (used.has(a.id)) continue;
      const grp = [a];
      used.add(a.id);
      for (let j = i + 1; j < unattached.length; j++) {
        const b = unattached[j];
        if (used.has(b.id)) continue;
        if (Math.hypot(a.p.x - b.p.x, a.p.y - b.p.y) < clusterRadius) {
          grp.push(b);
          used.add(b.id);
        }
      }
      if (grp.length === 1) {
        visibleMarkers.push(a);
      } else {
        const cx = grp.reduce((s, x) => s + x.p.x, 0) / grp.length;
        const cy = grp.reduce((s, x) => s + x.p.y, 0) / grp.length;
        const cid = `cl-${clusters.length}`;
        const clObj = {
          cid, x: cx, y: cy, items: grp,
          hasNow: grp.some(x => x.now),
          hasBattle: grp.some(x => K.battlesByPlace.has(x.id))
        };
        clusters.push(clObj);
        renderedClusters.set(cid, clObj);
      }
    }
  }

  let pHtml = '';
  for (const cl of clusters) {
    const r = Math.min(18, 12 + Math.log2(cl.items.length) * 2.3);
    const cls = `cluster inv-scale${cl.hasNow ? ' has-now' : ''}${cl.hasBattle ? ' has-battle' : ''}`;
    pHtml += `<g class="${cls}" data-cid="${cl.cid}" data-x="${cl.x.toFixed(1)}" data-y="${cl.y.toFixed(1)}" transform="translate(${cl.x.toFixed(1)},${cl.y.toFixed(1)}) scale(${inv})">
      <circle class="cluster-outer" r="${(r + 5).toFixed(1)}"/>
      <circle class="cluster-inner" r="${r.toFixed(1)}"/>
      <text class="cluster-txt" y="4.2" text-anchor="middle">${cl.items.length}</text>
    </g>`;
  }

  const labelVisibility = new Map();
  for (const m of visibleMarkers) {
    if (m.isPovHere) { labelVisibility.set(m.id, false); continue; }
    const fs = m.meta.tier === 0 ? 15 : m.meta.tier === 1 ? 14 : 13;
    const ly = m.p.y * kScale + (m.meta.tier === 0 ? 27 : 22);
    const show = m.isSel || labelFits(m.p.x * kScale, ly, m.p.name, fs);
    labelVisibility.set(m.id, show);
  }

  for (let i = visibleMarkers.length - 1; i >= 0; i--) {
    const m = visibleMarkers[i];
    const sub = renderedSubMap.get(m.id);
    const showLbl = labelVisibility.get(m.id);

    let iconSvg;
    if (m.meta.icon === 'seat' && m.meta.seat) {
      const cfg = houseCfg(m.meta.seat);
      iconSvg = `<use href="#shield" fill="${esc(cfg.color)}" stroke="#f6efdf" stroke-width="1.6" transform="translate(0,-1) scale(1.08)"/>
        <path d="M-4.5-6H4.5V-1Q4.5 3.5 0 6.5Q-4.5 3.5-4.5-1Z" fill="none" stroke="${esc(cfg.ink || '#fff')}" stroke-opacity=".42" stroke-width="1.1"/>`;
    } else {
      iconSvg = `<use href="#icon-${m.meta.icon}"/>`;
    }

    const subBadge = sub?.length ? `<g transform="translate(11,-11)">
      <rect class="sub-badge-bg" x="-9" y="-7.5" width="18" height="14" rx="7"/>
      <text class="sub-badge-txt" y="3" text-anchor="middle">+${sub.length}</text>
    </g>` : '';

    const selRing = m.isSel ? `<circle class="place-sel-ring" r="${m.meta.tier === 0 ? 18 : 14}"/>` : '';
    const yLbl = m.meta.tier === 0 ? 27 : m.meta.icon === 'wall' ? -12 : 22;

    pHtml += `<g class="place inv-scale tier-${m.meta.tier}${m.now ? ' now' : ''}${m.isSel ? ' selected' : ''}"
      data-id="${esc(m.id)}" data-kind="${esc(m.meta.kindLabel)}" data-x="${m.p.x}" data-y="${m.p.y}"
      transform="translate(${m.p.x},${m.p.y}) scale(${inv})">
      ${selRing}${iconSvg}${subBadge}
      ${showLbl ? `<text class="plabel" y="${yLbl}" text-anchor="middle">${esc(m.p.name)}</text>` : ''}
    </g>`;
  }
  root.select('#layer-places').html(pHtml);

  // --- 2. Zones géographiques interactives (anti-collision des étiquettes activée !) ---
  const zonesLayer = root.select('#layer-zones');
  if (state.showZones) {
    const zones = [];
    for (const [id] of K.places) {
      const p = C.places[id];
      if (!isTrueZone(p)) continue;
      zones.push({ id, p, now: nowSet.has(id) });
    }
    zones.sort((a, b) => (b.p.r || 0) - (a.p.r || 0));

    let zHtml = '';
    for (const z of zones) {
      const screenR = z.p.r * kScale;
      // À faible zoom, n'afficher que les grandes zones géographiques, les zones actives ou sélectionnées
      if (!z.now && z.id !== selPlaceId && (screenR < 22 || (kScale < 0.85 && z.p.r < 75))) continue;
      const cls = `zone-hit${z.now ? ' now' : ''}${z.id === selPlaceId ? ' selected' : ''}`;
      zHtml += `<circle class="${cls}" data-id="${esc(z.id)}" cx="${z.p.x}" cy="${z.p.y}" r="${z.p.r}"/>`;
      if ((screenR >= 36 || z.now || z.id === selPlaceId) && (z.id === selPlaceId || labelFits(z.p.x * kScale, z.p.y * kScale, z.p.name, 12.5))) {
        zHtml += `<g class="inv-scale" data-x="${z.p.x}" data-y="${z.p.y}" transform="translate(${z.p.x},${z.p.y}) scale(${inv})" pointer-events="none">
          <text class="zone-label" y="4" text-anchor="middle">${esc(z.p.name)}</text>
        </g>`;
      }
    }
    zonesLayer.html(zHtml);
  } else {
    zonesLayer.html('');
  }

  // --- 3. Couche Batailles (deux épées croisées + clustering au dézoom) ---
  const bLayer = root.select('#layer-battles');
  renderedBattleClusters = new Map();
  if (state.showBattles) {
    const bItems = [];
    for (const [pid, bs] of K.battlesByPlace.entries()) {
      const p = C.places[pid];
      if (!p) continue;
      const ox = isTrueZone(p) ? 0 : 14 / kScale;
      const oy = isTrueZone(p) ? 0 : -14 / kScale;
      bItems.push({ pid, bs, x: p.x + ox, y: p.y + oy, count: bs.length, isNow: bs.some(b => b.ch.i === state.i) });
    }
    bItems.sort((a, b) => (b.isNow - a.isNow) || (b.count - a.count));

    let bHtml = '';
    const bRadius = state.useClusters ? (30 / kScale) : 0;
    const usedB = new Set();
    let bcIdx = 0;

    for (let i = 0; i < bItems.length; i++) {
      const a = bItems[i];
      if (usedB.has(a.pid)) continue;
      usedB.add(a.pid);
      const grp = [a];
      if (bRadius > 0) {
        for (let j = i + 1; j < bItems.length; j++) {
          const b = bItems[j];
          if (usedB.has(b.pid)) continue;
          if (Math.hypot(a.x - b.x, a.y - b.y) < bRadius) {
            grp.push(b);
            usedB.add(b.pid);
          }
        }
      }
      if (grp.length === 1) {
        const bx = +a.x.toFixed(1), by = +a.y.toFixed(1);
        const countBadge = a.count > 1 ? `<circle cx="9" cy="-9" r="6.5" fill="#d93829" stroke="#fff" stroke-width="1"/><text class="battle-count" x="9" y="-5.8" text-anchor="middle">${a.count}</text>` : '';
        bHtml += `<g class="battle-pin inv-scale" data-place="${esc(a.pid)}" data-x="${bx}" data-y="${by}" transform="translate(${bx},${by}) scale(${inv})">
          <use href="#icon-battle"/>${countBadge}
        </g>`;
      } else {
        const bx = +(grp.reduce((s, x) => s + x.x, 0) / grp.length).toFixed(1);
        const by = +(grp.reduce((s, x) => s + x.y, 0) / grp.length).toFixed(1);
        const total = grp.reduce((s, x) => s + x.count, 0);
        const bcid = `bc-${bcIdx++}`;
        renderedBattleClusters.set(bcid, { bcid, places: grp.map(x => x.pid), total });
        bHtml += `<g class="battle-pin inv-scale" data-bcid="${bcid}" data-x="${bx}" data-y="${by}" transform="translate(${bx},${by}) scale(${inv})">
          <use href="#icon-battle"/>
          <circle cx="9.5" cy="-9.5" r="7.5" fill="#d93829" stroke="#f2d894" stroke-width="1.2"/>
          <text class="battle-count" x="9.5" y="-6.2" text-anchor="middle">${total}</text>
        </g>`;
      }
    }
    bLayer.html(bHtml);
  } else {
    bLayer.html('');
  }

  // --- 4. Couche Position Actuelle du POV (toujours visible au sommet!) ---
  const povLayer = root.select('#layer-pov');
  if (K.currentPovPlace && C.places[K.currentPovPlace]) {
    const p = C.places[K.currentPovPlace];
    const povText = (K.currentPovId ? chName(K.currentPovId) : C.chapters[state.i].label).toUpperCase();
    const locText = p.name;
    const bw = Math.max(122, Math.max(povText.length * 7.2, locText.length * 7.5) + 26);

    povLayer.html(`<g class="inv-scale" data-x="${p.x}" data-y="${p.y}" transform="translate(${p.x},${p.y}) scale(${inv})">
      <circle class="pov-beacon-ring" id="povRing1" r="14"/>
      <circle class="pov-beacon-ring" id="povRing2" r="14"/>
      <circle class="pov-beacon-core" r="6.5"/>
      <g class="pov-banner" transform="translate(0,-20)">
        <path d="M-7 0L0 8L7 0Z" fill="#e03131"/>
        <rect class="pov-banner-rect" x="${(-bw / 2).toFixed(1)}" y="-38" width="${bw.toFixed(1)}" height="38" rx="7"/>
        <text class="pov-banner-pov" y="-23" text-anchor="middle">${esc(povText)}</text>
        <text class="pov-banner-loc" y="-8" text-anchor="middle">${esc(locText)}</text>
      </g>
    </g>`);

    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const animRing = (sel, delay) => {
        const node = povLayer.select(sel);
        if (node.empty()) return;
        const loop = () => {
          node.attr('r', 8).attr('stroke-opacity', .95)
            .transition().delay(delay).duration(1800).ease(d3.easeCubicOut)
            .attr('r', 36).attr('stroke-opacity', 0)
            .on('end', () => { delay = 0; loop(); });
        };
        loop();
      };
      animRing('#povRing1', 0);
      animRing('#povRing2', 900);
    }
  } else {
    povLayer.html('');
  }

  // Mettre aussi à jour la densité des points d'étape du parcours au changement de zoom
  renderTrailLayer();
}

/* ---------- Ouverture des inspecteurs (Lieu / Zone / Bataille / Région) ---------- */
function openPlaceInspector(placeId, focusBattle = false) {
  if (!C.places[placeId]) return;
  state.inspect = { type: 'place', id: placeId, focusBattle };
  state.tab = 'lieu';
  renderDynamicMarkers();
  renderPane();
}

function openRegionInspector(regionId) {
  state.inspect = { type: 'region', id: regionId };
  state.tab = 'lieu';
  renderDynamicMarkers();
  renderPane();
}

/* ---------- Rendu des onglets du panneau latéral ---------- */
const bookLine = ch => { const b = C.books[ch.book]; return `Livre ${ch.book} · ${b.title}`; };
const chBtn = ch => `<button class="ch-link" data-goto="${ch.i}" title="Aller à ${esc(ch.label)}">${esc(ch.label)}</button>`;
const factLi = (f, cur) => `<li title="${esc(f.quote ? '« ' + f.quote + ' »' : '')}"><span class="tag ${esc(f.type)}">${esc(f.type)}</span>${esc(f.text)} ${f.ch.id !== cur.id ? chBtn(f.ch) : ''}</li>`;

function renderChap(ch, e) {
  let h = `<p class="where">${esc(bookLine(ch))} · ${esc(C.books[ch.book].source)}</p><h2>${esc(ch.label)}</h2>`;
  if (!e) {
    h += `<p class="empty">Ce chapitre n'est pas encore analysé.</p>`;
    if (K.last) h += `<p>La carte et les chroniques montrent ce qu'on sait jusqu'à <b>${esc(K.last.label)}</b> (livre ${K.last.book}), sans rien au-delà.</p>`;
    return h;
  }
  h += `<p class="lead">${esc(e.summary_short)}</p><p>${esc(e.summary)}</p>`;

  // Batailles survenues dans ce chapitre
  const chBattles = K.battles.filter(b => b.ch.id === ch.id);
  if (chBattles.length) {
    h += `<h3>⚔ Affrontements dans ce chapitre</h3>` + chBattles.map(b =>
      `<div class="battle-card">
        <div class="b-head">
          <span class="b-title">${esc(C.places[b.placeId]?.name || b.placeId)}</span>
          <button class="btn small" data-inspect-place="${esc(b.placeId)}">Voir sur la carte</button>
        </div>
        <ul>${b.facts.map(f => `<li title="${esc(f.quote ? '« ' + f.quote + ' »' : '')}">${esc(f.text)}</li>`).join('')}</ul>
      </div>`
    ).join('');
  }

  h += `<h3>Lieux du chapitre <small>cliquer pour explorer</small></h3><div class="chips">${e.locations.map(l => {
    const active = l.place_id === K.currentPovPlace;
    return `<button class="chip${active ? ' active-place' : ''}" data-inspect-place="${esc(l.place_id)}">${esc(C.places[l.place_id]?.name || l.name)} <small>${esc(l.role)}</small></button>`;
  }).join('')}</div>`;

  const pres = e.characters.filter(c => c.present), ment = e.characters.filter(c => !c.present);
  h += `<h3>Présents</h3><div class="chips">${pres.map(c => `<button class="chip" data-char="${esc(c.id)}">${esc(c.name)}</button>`).join('')}</div>`;
  if (ment.length) h += `<h3>Mentionnés</h3><div class="chips">${ment.map(c => `<button class="chip" data-char="${esc(c.id)}">${esc(c.name)}</button>`).join('')}</div>`;
  if (state.omens && e.omens?.length) h += `<h3>Présages &amp; prophéties</h3>${e.omens.map(o => `<div class="note">${esc(o.text)}<q>${esc(o.quote)}</q></div>`).join('')}`;
  if (state.inf && e.reader_inferences?.length) h += `<h3>Déductions du lecteur</h3>${e.reader_inferences.map(r => `<div class="note inf">${esc(r.text)}</div>`).join('')}`;
  return h;
}

function renderLieu(ch) {
  const ins = state.inspect;
  if (!ins) {
    // Par défaut, proposer le lieu actuel du chapitre ou un guide
    if (K.currentPovPlace) {
      state.inspect = { type: 'place', id: K.currentPovPlace };
      return renderLieu(ch);
    }
    return `<h2>Inspecteur de lieux</h2><p class="empty">Clique sur un château, une cité, une zone en pointillés, une région ou une icône de bataille (⚔) sur la carte pour voir tout ce qu'on en sait jusqu'à ce chapitre.</p>`;
  }

  if (ins.type === 'cluster') {
    const items = ins.ids.map(id => ({ id, p: C.places[id], kp: K.places.get(id), bs: K.battlesByPlace.get(id) })).filter(x => x.p);
    return `<div class="inspector-head">
        <p class="where">Groupe de lieux rapprochés</p>
        <h2>${esc(ins.title)}</h2>
        <div class="inspector-actions">
          <button class="btn small primary" data-fly="${esc(ins.ids.join(','))}">Zoomer sur ce groupe</button>
        </div>
      </div>
      <h3>Lieux dans ce groupe <small>${items.length}</small></h3>
      <div class="chips" style="flex-direction:column;align-items:stretch">${items.map(({ id, p, kp, bs }) =>
        `<button class="chip" style="justify-content:space-between;border-radius:7px;padding:8px 12px" data-inspect-place="${esc(id)}">
          <span><b>${esc(p.name)}</b> <small>· ${esc(KIND_LABELS[p.kind] || 'Lieu')}</small></span>
          <small>${bs ? `⚔ ${bs.length} · ` : ''}${kp ? `${kp.mentions.length} ment.` : ''}</small>
        </button>`
      ).join('')}</div>`;
  }

  if (ins.type === 'region') {
    const rId = ins.id;
    const ctrl = K.control.get(rId);
    const hist = K.controlHistory.get(rId) || [];
    const regPlaces = [...K.places.keys()].filter(id => C.places[id]?.region === rId);
    const regBattles = K.battles.filter(b => C.places[b.placeId]?.region === rId);
    const regHouses = [...K.houses.values()].filter(h => h.regions.includes(rId) || (h.seat && C.places[h.seat]?.region === rId));

    let h = `<div class="inspector-head">
      <p class="where">Région · Savoir jusqu'à ${esc(ch.label)}</p>
      <h2>${esc(regName(rId))}</h2>
      <div class="inspector-badges">
        ${ctrl ? `<span class="badge kind">${houseShieldHtml(ctrl.house)} Tenue par ${esc(houseCfg(ctrl.house).name)}</span>` : `<span class="badge">Contrôle non encore établi</span>`}
        <span class="badge">${regPlaces.length} lieu${regPlaces.length > 1 ? 'x' : ''} connu${regPlaces.length > 1 ? 's' : ''}</span>
        ${regBattles.length ? `<span class="badge battle">⚔ ${regBattles.length} affrontement${regBattles.length > 1 ? 's' : ''}</span>` : ''}
      </div>
    </div>`;

    if (hist.length) {
      h += `<h3>Contrôle politique</h3>` + [...hist].reverse().map(c =>
        `<div class="mention-item">
          <div class="m-head"><b>${esc(houseCfg(c.house).name)}</b> ${chBtn(c.ch)}</div>
          <p style="margin:0">${esc(c.text)}</p>
          ${c.quote ? `<q>${esc(c.quote)}</q>` : ''}
        </div>`
      ).join('');
    }
    if (regBattles.length) {
      h += `<h3>⚔ Batailles dans cette région</h3>` + [...regBattles].reverse().map(b =>
        `<div class="battle-card">
          <div class="b-head">
            <button class="chip" data-inspect-place="${esc(b.placeId)}">${esc(C.places[b.placeId]?.name || b.placeId)}</button>
            ${chBtn(b.ch)}
          </div>
          <ul>${b.facts.map(f => `<li>${esc(f.text)}</li>`).join('')}</ul>
        </div>`
      ).join('');
    }
    if (regHouses.length) {
      h += `<h3>Maisons liées</h3><div class="chips">${regHouses.map(mh =>
        `<span class="badge">${houseShieldHtml(mh.id)} ${esc(houseCfg(mh.id).name)}</span>`
      ).join('')}</div>`;
    }
    h += `<h3>Lieux &amp; zones connus <small>${regPlaces.length}</small></h3>`
      + (regPlaces.length ? `<div class="chips">${regPlaces.map(pid =>
        `<button class="chip" data-inspect-place="${esc(pid)}">${esc(C.places[pid].name)} <small>${esc(KIND_LABELS[C.places[pid].kind] || '')}</small></button>`
      ).join('')}</div>` : `<p class="empty">Aucun lieu connu dans cette région jusqu'ici.</p>`);
    return h;
  }

  // --- Inspecteur de Lieu ou Zone ---
  const pid = ins.id;
  const p = C.places[pid];
  const kp = K.places.get(pid);
  const seats = getSeatsMap();
  const sh = seats.get(pid);
  const ctrl = p.region ? K.control.get(p.region) : null;
  const battles = K.battlesByPlace.get(pid) || [];

  // Trouver les sous-lieux / lieux contenus dans la zone (ou très proches < 28px)
  const rad = isTrueZone(p) ? p.r : 26;
  const insidePlaces = [...K.places.keys()].filter(oid => {
    if (oid === pid) return false;
    const op = C.places[oid];
    if (!op) return false;
    return Math.hypot(op.x - p.x, op.y - p.y) <= rad;
  });

  // Si c'est une zone, agréger aussi les événements et batailles des lieux contenus dans la zone
  const zoneBattles = isTrueZone(p)
    ? [...battles, ...insidePlaces.flatMap(oid => K.battlesByPlace.get(oid) || [])]
    : battles;
  const seenBattleIds = new Set();
  const allBattles = zoneBattles.filter(b => !seenBattleIds.has(b.id) && seenBattleIds.add(b.id));

  let h = `<div class="inspector-head">
    <p class="where">${isTrueZone(p) ? 'Zone géographique' : 'Lieu'} · Savoir jusqu'à ${esc(ch.label)}</p>
    <h2>${esc(p.name)}</h2>
    <div class="inspector-badges">
      <span class="badge kind">${esc(KIND_LABELS[p.kind] || 'Lieu')}</span>
      ${p.region ? `<button class="badge" style="cursor:pointer" data-inspect-region="${esc(p.region)}">${esc(regName(p.region))}${ctrl ? ` · ${esc(houseCfg(ctrl.house).name)}` : ''}</button>` : ''}
      ${sh ? `<span class="badge kind">${houseShieldHtml(sh)} Siège : ${esc(houseCfg(sh).name)}</span>` : ''}
      ${kp ? `<span class="badge">Depuis ${esc(kp.first.label)}</span>` : ''}
      ${allBattles.length ? `<span class="badge battle">⚔ ${allBattles.length} affrontement${allBattles.length > 1 ? 's' : ''}</span>` : ''}
    </div>
    <div class="inspector-actions">
      <button class="btn small primary" data-fly="${esc(pid)}">Centrer sur la carte</button>
      ${kp ? `<button class="btn small" data-goto="${kp.last.i}">Dernier passage (${esc(kp.last.label)})</button>` : ''}
    </div>
  </div>`;

  if (!kp) {
    return h + `<p class="empty" style="margin-top:14px">Ce lieu n'a pas encore été mentionné jusqu'au chapitre ${esc(ch.label)}.</p>`;
  }

  // 1. Batailles & affrontements
  if (allBattles.length) {
    h += `<h3 id="battleSec">⚔ Batailles &amp; affrontements <small>${allBattles.length}</small></h3>`
      + [...allBattles].reverse().map(b =>
        `<div class="battle-card">
          <div class="b-head">
            <span class="b-title">${esc(C.places[b.placeId]?.name || b.placeId)}</span>
            ${chBtn(b.ch)}
          </div>
          <ul>${b.facts.map(f => `<li title="${esc(f.quote ? '« ' + f.quote + ' »' : '')}">${esc(f.text)}${f.quote ? `<br><small class="from">« ${esc(f.quote)} »</small>` : ''}</li>`).join('')}</ul>
        </div>`
      ).join('');
  }

  // 2. Événements survenus ici
  const nonBattleEvents = kp.events.filter(ev => !ev.isBattle);
  if (nonBattleEvents.length) {
    h += `<h3>Ce qui s'y est passé <small>${nonBattleEvents.length}</small></h3>
      <ul class="tl">${[...nonBattleEvents].reverse().slice(0, 25).map(f =>
        `<li class="${f.ch.id === ch.id ? 'now' : ''}">
          <span class="when">${chBtn(f.ch)}</span>
          <span title="${esc(f.quote ? '« ' + f.quote + ' »' : '')}"><b>${esc(chName(f.subject))}</b> : ${esc(f.text)}</span>
        </li>`
      ).join('')}</ul>`;
  }

  // 3. Mentions & ce que le texte en dit
  h += `<h3>Ce que le récit en dit <small>${kp.mentions.length} mention${kp.mentions.length > 1 ? 's' : ''}</small></h3>`;
  h += [...kp.mentions].reverse().map(m =>
    `<div class="mention-item">
      <div class="m-head">
        <span><span class="tag">${esc(m.role)}</span> <b>${esc(m.name)}</b></span>
        ${chBtn(m.ch)}
      </div>
      ${m.note ? `<p style="margin:2px 0 4px">${esc(m.note)}</p>` : ''}
      ${m.quote ? `<q>${esc(m.quote)}</q>` : ''}
    </div>`
  ).join('');

  // 4. Personnages passés ici
  const visitors = [...kp.visitors].map(id => K.chars.get(id)).filter(Boolean);
  if (visitors.length) {
    h += `<h3>Personnages passés ici <small>${visitors.length}</small></h3>
      <div class="chips">${visitors.map(c => `<button class="chip" data-char="${esc(c.id)}">${esc(c.name)}</button>`).join('')}</div>`;
  }

  // 5. Sous-lieux / lieux dans la zone
  if (insidePlaces.length) {
    h += `<h3>${isTrueZone(p) ? 'Lieux dans cette zone' : 'Lieux à proximité / intérieurs'} <small>${insidePlaces.length}</small></h3>
      <div class="chips">${insidePlaces.map(oid =>
        `<button class="chip" data-inspect-place="${esc(oid)}">${esc(C.places[oid].name)} <small>${esc(KIND_LABELS[C.places[oid].kind] || '')}</small></button>`
      ).join('')}</div>`;
  }

  return h;
}

function renderPers(ch, e) {
  const q = (state.q || '').toLowerCase();
  const all = [...K.chars.values()].filter(c => !q || [...c.names].join(' ').toLowerCase().includes(q));
  const here = new Set(e ? e.characters.map(c => canon(c.id)) : []);
  const pres = new Set(e ? e.characters.filter(c => c.present).map(c => canon(c.id)) : []);
  const activeTrail = getActiveTrailCharId();

  const card = c => {
    const aka = [...c.names].filter(n => n !== c.name);
    const stops = K.trails.get(c.id) || [];
    const isTracked = activeTrail === c.id && state.showRoute;
    const inf = state.inf && c.inf.length ? `<div class="note inf" style="margin:8px 12px">${c.inf.map(r => esc(r.text)).join('<br>')}</div>` : '';
    const lastStop = stops[stops.length - 1];

    return `<details class="card" data-id="${esc(c.id)}" ${state.focusChar === c.id ? 'open' : ''}>
      <summary><b>${esc(c.name)}</b><span class="meta-r">${stops.length > 1 ? `${stops.length} ét. · ` : ''}depuis ${esc(c.first.label)}</span></summary>
      <div class="card-actions">
        ${stops.length >= 1 ? `<button class="btn small ${isTracked ? 'active-route' : 'primary'}" data-track="${esc(c.id)}">${isTracked ? 'Parcours affiché ✓' : `Tracer le parcours (${stops.length} étape${stops.length > 1 ? 's' : ''})`}</button>` : ''}
        ${lastStop ? `<button class="btn small" data-inspect-place="${esc(lastStop.place)}">Dernier lieu : ${esc(C.places[lastStop.place]?.name || '')}</button>` : ''}
      </div>
      ${aka.length ? `<p class="aka">Aussi connu sous : ${esc(aka.join(', '))}</p>` : ''}
      ${c.facts.length ? `<ul>${c.facts.map(f => factLi(f, ch)).join('')}</ul>` : `<p class="aka empty">Seulement mentionné : ${esc(c.role)}.</p>`}
      ${inf}
    </details>`;
  };

  const grp = (t, list) => `<h3>${t} <small>${list.length}</small></h3>` + (list.map(card).join('') || '<p class="empty">Aucun.</p>');
  return `<input class="search" id="q" type="search" placeholder="Chercher un personnage…" value="${esc(state.q || '')}" aria-label="Chercher un personnage">`
    + grp('Présents dans ce chapitre', all.filter(c => pres.has(c.id)))
    + grp('Mentionnés dans ce chapitre', all.filter(c => here.has(c.id) && !pres.has(c.id)))
    + grp('Rencontrés plus tôt', all.filter(c => !here.has(c.id)));
}

function renderMais(ch) {
  const king = K.control.get('royaume');
  let h = `<h3>Le Trône de Fer</h3>`
    + (king ? `<p>${houseShieldHtml(king.house)} ${esc(king.text)} ${chBtn(king.ch)}</p>` : '<p class="empty">Rien encore établi.</p>');
  h += `<h3>Maisons connues <small>${K.houses.size}</small></h3>`;
  h += [...K.houses.values()].map(k => {
    const cfg = houseCfg(k.id);
    const seatBtn = k.seat && C.places[k.seat]
      ? `<p class="aka">Siège : <button class="ch-link" data-inspect-place="${esc(k.seat)}">${esc(C.places[k.seat].name)}</button></p>` : '';
    const regs = k.regions.length
      ? `<p class="aka">Tient : ${k.regions.map(r => `<button class="ch-link" data-inspect-region="${esc(r)}">${esc(regName(r))}</button>`).join(' ')}</p>` : '';
    return `<details class="card">
      <summary>${houseShieldHtml(k.id)}<b>${esc(cfg.name)}</b><span class="meta-r">depuis ${esc(k.first.label)}</span></summary>
      ${seatBtn}${regs}
      <ul>${k.facts.map(f => `<li title="${esc('« ' + f.quote + ' »')}">${esc(f.fact)} ${f.ch.id !== ch.id ? chBtn(f.ch) : ''}</li>`).join('')}</ul>
    </details>`;
  }).join('') || '<p class="empty">Aucune.</p>';
  return h;
}

function renderEvt(ch) {
  const battlesOnly = state.evtMode === 'battles';
  let h = `<div class="seg-bar">
    <button class="seg-btn${!battlesOnly ? ' active' : ''}" data-evt-mode="all">Toute la chronique (${K.events.length})</button>
    <button class="seg-btn${battlesOnly ? ' active' : ''}" data-evt-mode="battles">⚔ Batailles (${K.battles.length})</button>
  </div>`;

  if (battlesOnly) {
    const bs = [...K.battles].reverse();
    if (!bs.length) return h + `<p class="empty">Aucun affrontement militaire recensé jusqu'à ce chapitre.</p>`;
    return h + bs.map(b =>
      `<div class="battle-card">
        <div class="b-head">
          <button class="chip" data-inspect-place="${esc(b.placeId)}">⚔ ${esc(C.places[b.placeId]?.name || b.placeId)}</button>
          ${chBtn(b.ch)}
        </div>
        <ul>${b.facts.map(f => `<li title="${esc(f.quote ? '« ' + f.quote + ' »' : '')}">${esc(f.text)}</li>`).join('')}</ul>
      </div>`
    ).join('');
  }

  const ev = [...K.events].reverse();
  return h + (ev.length ? `<ul class="tl">${ev.map(f =>
    `<li class="${f.ch.id === ch.id ? 'now' : ''}${f.isBattle ? ' is-battle' : ''}">
      <span class="when">${chBtn(f.ch)}</span>
      <span title="${esc(f.quote ? '« ' + f.quote + ' »' : '')}">
        ${f.isBattle ? '<span class="tag bataille">⚔ bataille</span>' : ''}
        <b>${esc(chName(f.subject))}</b> : ${esc(f.text)}
        ${f.placeId && C.places[f.placeId] ? ` <button class="ch-link" data-inspect-place="${esc(f.placeId)}">${esc(C.places[f.placeId].name)}</button>` : ''}
      </span>
    </li>`
  ).join('')}</ul>` : '<p class="empty">Rien encore.</p>');
}

function renderPane() {
  const ch = C.chapters[state.i], e = C.extractions[ch.id];
  const pane = $('#pane');
  pane.innerHTML = { chap: renderChap, lieu: renderLieu, pers: renderPers, mais: renderMais, evt: renderEvt }[state.tab](ch, e);
  document.querySelectorAll('.tab').forEach(t => {
    t.setAttribute('aria-selected', t.dataset.t === state.tab);
    t.classList.toggle('has-alert', t.dataset.t === 'lieu' && Boolean(state.inspect) && state.tab !== 'lieu');
  });
  const q = $('#q');
  if (q) {
    q.oninput = () => {
      state.q = q.value;
      const pos = q.selectionStart;
      renderPane();
      const n = $('#q');
      n.focus();
      n.setSelectionRange(pos, pos);
    };
  }
  if (state.focusChar) {
    const c = pane.querySelector(`.card[data-id="${CSS.escape(state.focusChar)}"]`);
    if (c) c.scrollIntoView({ block: 'start' });
    state.focusChar = null;
  }
  if (state.inspect?.focusBattle) {
    const bSec = pane.querySelector('#battleSec');
    if (bSec) bSec.scrollIntoView({ block: 'start' });
    state.inspect.focusBattle = false;
  }
}

/* ---------- Sélecteurs & navigation ---------- */
const locked = c => state.max !== null && c.i > state.max;

function fillSelectors() {
  const ch = C.chapters[state.i];
  const books = [...new Set(C.chapters.map(c => c.book))];
  $('#book').innerHTML = books.map(b => `<option value="${b}" ${b === ch.book ? 'selected' : ''}>${b}. ${esc(C.books[b].title)}</option>`).join('');
  $('#chap').innerHTML = C.chapters.filter(c => c.book === ch.book).map(c =>
    `<option value="${c.i}" ${c.i === ch.i ? 'selected' : ''} ${locked(c) ? 'disabled' : ''}>${c.n}. ${esc(c.label)}${C.extractions[c.id] ? '' : ' (non analysé)'}${locked(c) ? ' 🔒' : ''}</option>`
  ).join('');
  $('#prev').disabled = state.i === 0;
  $('#next').disabled = state.i >= C.chapters.length - 1 || locked(C.chapters[state.i + 1]);

  const badge = $('#lockBadge');
  if (state.max !== null && C.chapters[state.max]) {
    badge.textContent = `🔒 Jusqu'à ${C.chapters[state.max].label}`;
    badge.hidden = false;
  } else {
    badge.hidden = true;
  }
}

function fillMax() {
  $('#optMax').innerHTML = `<option value="">Aucun verrou</option>` + [...new Set(C.chapters.map(c => c.book))].map(b =>
    `<optgroup label="Livre ${b}">${C.chapters.filter(c => c.book === b).map(c => `<option value="${c.i}" ${state.max === c.i ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</optgroup>`
  ).join('');
}

function syncLayerButtons() {
  $('#togRoute').classList.toggle('active', state.showRoute);
  $('#togBattles').classList.toggle('active', state.showBattles);
  $('#togZones').classList.toggle('active', state.showZones);
  $('#togRegions').classList.toggle('active', state.showRegions);
  $('#optRoute').checked = state.showRoute;
  $('#optBattles').checked = state.showBattles;
  $('#optZones').checked = state.showZones;
  $('#optRegions').checked = state.showRegions;
  $('#optClusters').checked = state.useClusters;
  $('#trackerBar').style.opacity = state.showRoute ? '1' : '.48';
}

function go(i, fly = true) {
  i = Math.max(0, Math.min(C.chapters.length - 1, i));
  if (locked(C.chapters[i])) i = state.max;
  state.i = i;
  K = know(i);
  const id = C.chapters[i].id;
  if (location.hash.slice(1) !== id) history.replaceState(null, '', '#' + id);
  store.set('last', i);
  fillSelectors();
  paintMap();
  renderPane();
  if (fly) focusChapter();
}

function init() {
  drawMap();
  fillMax();
  syncLayerButtons();

  const fromHash = C.chapters.find(c => c.id === location.hash.slice(1));
  $('#book').onchange = ev => go(C.chapters.find(c => c.book === +ev.target.value).i);
  $('#chap').onchange = ev => go(+ev.target.value);
  $('#prev').onclick = () => go(state.i - 1);
  $('#next').onclick = () => go(state.i + 1);

  document.querySelectorAll('.tab').forEach(t => {
    t.onclick = () => { state.tab = t.dataset.t; renderPane(); };
  });

  // Clic sur le badge Position Actuelle
  $('#posBadge').onclick = () => {
    if (K.currentPovPlace) {
      flyTo([K.currentPovPlace], 2.1);
      openPlaceInspector(K.currentPovPlace);
    }
  };

  // Contrôles de couches (barre flottante + options synchronisées)
  const setLayer = (key, val, repaintAll = false) => {
    state[key] = val;
    store.set(key, val);
    syncLayerButtons();
    if (repaintAll) paintMap();
    else { renderTrailLayer(); renderDynamicMarkers(); }
    if (state.tab === 'pers') renderPane();
  };
  $('#togRoute').onclick = () => setLayer('showRoute', !state.showRoute);
  $('#togBattles').onclick = () => setLayer('showBattles', !state.showBattles);
  $('#togZones').onclick = () => setLayer('showZones', !state.showZones);
  $('#togRegions').onclick = () => setLayer('showRegions', !state.showRegions, true);

  $('#optRoute').onchange = ev => setLayer('showRoute', ev.target.checked);
  $('#optBattles').onchange = ev => setLayer('showBattles', ev.target.checked);
  $('#optZones').onchange = ev => setLayer('showZones', ev.target.checked);
  $('#optRegions').onchange = ev => setLayer('showRegions', ev.target.checked, true);
  $('#optClusters').onchange = ev => setLayer('useClusters', ev.target.checked);

  // Sélecteur permanent de parcours personnage
  $('#trackSelect').onchange = ev => {
    const val = ev.target.value || null;
    state.trackedChar = val;
    if (val && !state.showRoute) { state.showRoute = true; store.set('showRoute', true); syncLayerButtons(); }
    $('#trackReset').hidden = !val;
    renderTrailLayer();
    if (val) {
      const stops = K.trails.get(val);
      if (stops?.length) flyTo(stops.map(s => s.place), 1.6);
    }
    if (state.tab === 'pers') renderPane();
  };
  $('#trackReset').onclick = () => {
    state.trackedChar = null;
    fillTrackerSelect();
    renderTrailLayer();
    if (state.tab === 'pers') renderPane();
  };

  // Délégation de clics dans le panneau latéral
  $('#pane').onclick = ev => {
    const flyEl = ev.target.closest('[data-fly]');
    if (flyEl) { flyTo(flyEl.dataset.fly.split(','), 2.2); return; }

    const insPlace = ev.target.closest('[data-inspect-place]');
    if (insPlace) {
      const pid = insPlace.dataset.inspectPlace;
      flyTo([pid], 2.0);
      openPlaceInspector(pid);
      return;
    }
    const insReg = ev.target.closest('[data-inspect-region]');
    if (insReg) { openRegionInspector(insReg.dataset.inspectRegion); return; }

    const gotoEl = ev.target.closest('[data-goto]');
    if (gotoEl) { go(+gotoEl.dataset.goto, true); return; }

    const trackEl = ev.target.closest('[data-track]');
    if (trackEl) {
      const cid = trackEl.dataset.track;
      if (state.trackedChar === cid && state.showRoute) {
        state.trackedChar = null;
      } else {
        state.trackedChar = cid;
        state.showRoute = true;
        store.set('showRoute', true);
      }
      syncLayerButtons();
      fillTrackerSelect();
      renderTrailLayer();
      const stops = K.trails.get(cid);
      if (state.trackedChar && stops?.length) flyTo(stops.map(s => s.place), 1.5);
      renderPane();
      return;
    }

    const chr = ev.target.closest('[data-char]');
    if (chr) {
      state.focusChar = canon(chr.dataset.char);
      state.tab = 'pers';
      renderPane();
      return;
    }

    const evtBtn = ev.target.closest('[data-evt-mode]');
    if (evtBtn) {
      state.evtMode = evtBtn.dataset.evtMode;
      renderPane();
    }
  };

  // Popover Options & Légende
  const ob = $('#optBtn'), op = $('#opts');
  const lb = $('#legendBtn'), lp = $('#legendPop');
  ob.onclick = () => { op.hidden = !op.hidden; ob.setAttribute('aria-expanded', !op.hidden); lp.hidden = true; lb.setAttribute('aria-expanded', false); };
  lb.onclick = () => { lp.hidden = !lp.hidden; lb.setAttribute('aria-expanded', !lp.hidden); op.hidden = true; ob.setAttribute('aria-expanded', false); };
  document.addEventListener('pointerdown', ev => {
    if (!op.hidden && !op.contains(ev.target) && !ob.contains(ev.target)) { op.hidden = true; ob.setAttribute('aria-expanded', false); }
    if (!lp.hidden && !lp.contains(ev.target) && !lb.contains(ev.target)) { lp.hidden = true; lb.setAttribute('aria-expanded', false); }
  });
  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape') { op.hidden = true; ob.setAttribute('aria-expanded', false); lp.hidden = true; lb.setAttribute('aria-expanded', false); }
    if (ev.target.matches('input,select')) return;
    if (ev.key === 'ArrowLeft') go(state.i - 1);
    if (ev.key === 'ArrowRight' && !$('#next').disabled) go(state.i + 1);
  });

  $('#optOmens').checked = state.omens;
  $('#optInf').checked = state.inf;
  $('#optOmens').onchange = ev => { state.omens = ev.target.checked; store.set('omens', state.omens); renderPane(); };
  $('#optInf').onchange = ev => { state.inf = ev.target.checked; store.set('inf', state.inf); renderPane(); };
  $('#optMax').onchange = ev => { state.max = ev.target.value === '' ? null : +ev.target.value; store.set('max', state.max); go(state.i, false); };

  window.addEventListener('hashchange', () => {
    const c = C.chapters.find(x => x.id === location.hash.slice(1));
    if (c && c.i !== state.i) go(c.i);
  });

  go(fromHash ? fromHash.i : store.get('last', 0));
}

Promise.all([fetch('data/geo.json').then(r => r.json()), fetch('data/companion.json').then(r => r.json())])
  .then(([g, c]) => { G = g; C = c; init(); })
  .catch(err => {
    const l = $('#loading');
    if (l) l.innerHTML = '<p>Impossible de charger les données : ' + esc(err.message) + '</p>';
  });
}
