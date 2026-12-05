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

const PROPER_START_RE = /^[A-ZÀ-ÖØ-Þ]/;
const ARTICLE_PREFIX_RE = /^(Le |La |Les |L'|L’|Un |Une |Des |Son |Sa |Ses )/;
const isProperName = s => PROPER_START_RE.test(s || '') && !ARTICLE_PREFIX_RE.test(s || '');
// Nom affiché : on préfère un vrai nom (« lord Eddard Stark ») à un titre seul (« Lady Stark ») ou à un mot de parenté (« Père »)
const TITLE_RE = /^(lord|lady|ser|sire|dame|mestre|septon|septa|le roi|la reine|le prince|la princesse|prince|princesse|roi|reine|khal|maître|mère|frère|sœur)\s+/i;
const GENERIC_NAME_RE = /^(p[èe]re|m[èe]re|fr[èe]re|s(œ|oe)ur|oncle|tante|grand-p[èe]re|grand-m[èe]re|m'dame|messire|monseigneur|(lord|lady|ser) [A-ZÀ-Ö][\wà-ÿ'-]+)$/i;
function nameScore(n) {
  if (!n) return -9;
  if (GENERIC_NAME_RE.test(n.trim())) return 0;
  const core = n.replace(TITLE_RE, '');
  let sc = isProperName(core) ? 2 : 0;
  if ((core.match(/\b[A-ZÀ-Ö][\wà-ÿ'’-]+/g) || []).length >= 2) sc += 1;
  if (typeof C !== 'undefined' && C?.houses) { const low = core.toLowerCase(); for (const h in C.houses) if (h.length > 3 && low.endsWith(' ' + h)) { sc += 1; break; } }
  return sc;
}
function betterName(cur, cand) {
  if (!cur) return cand;
  const a = nameScore(cur), b = nameScore(cand);
  if (b !== a) return b > a ? cand : cur;
  if (cand.length <= 28 && cand.length > cur.length) return cand;
  if (cur.length > 28 && cand.length <= 28) return cand;
  return cur;
}
const MAJOR_HOUSES_SET = new Set(['stark', 'tully', 'arryn', 'lannister', 'baratheon', 'targaryen', 'greyjoy', 'martell', 'tyrell']);
const MAJOR_CITIES_SET = new Set(['braavos', 'pentos', 'volantis', 'qarth', 'vaes-dothrak', 'meereen', 'meeren', 'astapor', 'yunkai', 'yukai', 'villevieille', 'blancport', 'port-lannis', 'goeville', 'asshai', 'myr', 'lys', 'tyrosh', 'norvos', 'qohor', 'valyria']);
const MAJOR_CASTLES_SET = new Set(['winterfell', 'vivesaigues', 'castral-roc', 'hautjardin', 'accalmie', 'les-eyrie', 'lancehelion', 'pyk', 'peyredragon', 'chateaunoir', 'harrenhal', 'les-jumeaux', 'moat-cailin']);
const BUILDING_KINDS_SET = new Set(['edifice', 'tour', 'quartier', 'souterrain']);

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
  animMap: store.get('animMap', true),
  trackedChar: null,      // id canonique d'un personnage épinglé (null = POV courant auto)
  inspect: null,          // { type: 'place'|'region'|'cluster', id, ids, title, focusBattle }
  evtMode: 'all',         // 'all' | 'battles'
  showAllEvents: false,
  showAllChars: false,
  openChars: new Set(),
  focusChar: null,
  q: ''
};

let G, C, K;
let zoom, root, labelsGroup;
let kScale = 1, lastClusterK = 0, rafCluster = 0;
let curTransform = d3.zoomIdentity;
let invScaleNodes = [];
let renderedClusters = new Map();
let renderedSubMap = new Map();
let renderedBattleClusters = new Map();
let lastRenderedTrailKey = null;

// État Canvas & Hit-test régional
let seaCanvas, seaCtx;
let mapCanvas, mapCtx, seaGradObj = null;
let canvasCssW = 900, canvasCssH = 600, canvasDpr = 1;
let wrapRect = { left: 0, top: 0, width: 900, height: 600 };
let baseCanvas = null, baseCtx = null, lastBaseSig = '';
let spriteAtlas = null, spriteMeta = null;
let geoPaths = null, hitCtx = null;
let idleCrispTimer = 0;

// Animation marine (vagues portulan sur #seaCanvas) & routage maritime
const reducedMotionMq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
let seaRaf = 0, lastSeaFrame = 0, seaPausedTime = 0;
const waveBuckets = [[], [], []];
const MARITIME_NOTE_RE = /\b(par mer|navigu|bateau|navire|gal[èe]re|voile|embarqu|flotte|drakkar|vaisseau)\b/i;
const SEA_CELL = 24;
let seaNav = null;
const seaRouteCache = new Map();

// Cache LRU pour know(idx)
const knowCache = new Map();
const KNOW_CACHE_MAX = 18;

/* ---------- Helpers géométrie & savoir ---------- */
const isTrueZone = p => Boolean(p && p.r && (p.kind === 'zone' || p.r >= 32));
const regName = id => G?.regionNameMap?.get(id) || G?.regions.find(r => r.id === id)?.name || id;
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

/* ---------- Pré-indexation unique au chargement (100% chronologique, zéro spoiler) ---------- */
function precompileExtractions() {
  const knownPlaceNames = []; // trié par longueur décroissante pour arrêt immédiat au plus long nom
  const knownPlaceSet = new Set();

  for (const ch of C.chapters) {
    const e = C.extractions[ch.id];
    if (!e || e._compiled) continue;

    const chLocs = e.locations || [];
    const movTo = e.movement?.to;
    const movToLoc = movTo ? chLocs.find(l => l.place_id === movTo) : null;
    const movToReached = Boolean(movTo && C.places[movTo] && (!movToLoc || movToLoc.role === 'principal'));
    const principalLoc = (movToReached ? movTo : null)
      || chLocs.find(l => l.role === 'principal' && C.places[l.place_id])?.place_id
      || (movTo && C.places[movTo] ? movTo : null)
      || chLocs.find(l => C.places[l.place_id])?.place_id
      || null;

    let addedPlace = false;
    const chLocLow = [];
    for (const l of chLocs) {
      const p = C.places[l.place_id];
      if (!p) continue;
      if (!knownPlaceSet.has(l.place_id)) {
        knownPlaceSet.add(l.place_id);
        const low = (p.name || '').toLowerCase();
        if (low.length >= 4) {
          knownPlaceNames.push({ id: l.place_id, low });
          addedPlace = true;
        }
      }
      if (l.role !== 'souvenir') {
        chLocLow.push({
          id: l.place_id,
          n1: (l.name || '').toLowerCase(),
          n2: (p.name || '').toLowerCase()
        });
      }
    }
    if (addedPlace) {
      knownPlaceNames.sort((a, b) => b.low.length - a.low.length);
    }

    const povObj = e.characters.find(c => /^POV/.test(c.role || ''));
    const locBattles = [];
    for (const l of chLocs) {
      if (!C.places[l.place_id] || l.role === 'souvenir') continue;
      const combined = `${l.name || ''} ${l.note || ''}`;
      if (BATTLE_RE.test(combined) && !BATTLE_EXCL_RE.test(combined)) {
        locBattles.push({
          placeId: l.place_id,
          subject: povObj?.id || null,
          text: l.note || `${l.name} (${l.role})`,
          quote: l.quote || ''
        });
      }
    }

    const compEvents = [];
    for (const f of e.facts || []) {
      if (f.type !== 'événement') continue;
      const tl = `${f.text || ''} ${f.quote || ''}`.toLowerCase();
      let evPlace = null;
      for (let j = 0; j < chLocLow.length; j++) {
        const cl = chLocLow[j];
        if ((cl.n1.length >= 4 && tl.includes(cl.n1)) || (cl.n2.length >= 4 && tl.includes(cl.n2))) {
          evPlace = cl.id;
          break;
        }
      }
      if (!evPlace) {
        for (let j = 0; j < knownPlaceNames.length; j++) {
          const kp = knownPlaceNames[j];
          if (kp.low.length < 5) break;
          if (tl.includes(kp.low)) {
            evPlace = kp.id;
            break; // trié du plus long au plus court : le premier match est optimal
          }
        }
      }
      const isBattle = BATTLE_RE.test(f.text || '') && !BATTLE_EXCL_RE.test(f.text || '');
      compEvents.push({ f, placeId: evPlace || principalLoc, isBattle });
    }

    e._compiled = { principalLoc, povId: povObj ? povObj.id : null, locBattles, compEvents };
  }
}

/* ---------- Savoir cumulé jusqu'au chapitre idx (strictement <= idx, zéro spoiler) ---------- */
function know(idx) {
  if (knowCache.has(idx)) return knowCache.get(idx);

  const R = {
    links: new Map(),
    chars: new Map(),
    houses: new Map(),
    control: new Map(),
    controlHistory: new Map(),
    places: new Map(),
    events: [],
    battles: [],
    battlesByPlace: new Map(),
    trailsRaw: new Map(),
    kin: [],
    deaths: new Map(),
    last: null,
    currentPovId: null,
    currentPovPlace: null
  };

  const getHouse = (id, ch) => {
    let h = R.houses.get(id);
    if (!h) {
      h = { id, facts: [], first: ch, seat: null, regions: [] };
      R.houses.set(id, h);
    }
    return h;
  };
  const getPlace = (pid, ch) => {
    let p = R.places.get(pid);
    if (!p) {
      p = { id: pid, first: ch, last: ch, mentions: [], events: [], visitors: new Set(), houses: new Set() };
      R.places.set(pid, p);
    }
    p.last = ch;
    return p;
  };
  const pushTrail = (cid, place, ch, isPov) => {
    if (!place || !C.places[place]) return;
    let arr = R.trailsRaw.get(cid);
    if (!arr) { arr = []; R.trailsRaw.set(cid, arr); }
    arr.push({ place, ch, isPov });
  };

  for (const ch of C.chapters) {
    if (ch.i > idx) break;
    const e = C.extractions[ch.id];
    if (!e) continue;
    R.last = ch;

    const comp = e._compiled;
    const chLocs = e.locations || [];
    const principalLoc = comp.principalLoc;
    const povId = comp.povId;

    // 1. Lieux de ce chapitre
    for (let j = 0; j < chLocs.length; j++) {
      const l = chLocs[j];
      if (!C.places[l.place_id]) continue;
      getPlace(l.place_id, ch).mentions.push({
        ch, role: l.role, name: l.name, note: l.note || '', quote: l.quote || '', precision: l.precision || ''
      });
    }

    // 2. Personnages & trajectoires brutes
    const chars = e.characters;
    for (let j = 0; j < chars.length; j++) {
      const c = chars[j];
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
      if (c.role && c.role.startsWith('POV')) k.isPov = true;

      if (povId && c.id === povId) {
        const mf = e.movement?.from;
        if (mf && C.places[mf]) {
          pushTrail(c.id, mf, ch, true);
          getPlace(mf, ch).visitors.add(c.id);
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
      R.currentPovId = povId;
      R.currentPovPlace = principalLoc && C.places[principalLoc] ? principalLoc : null;
    }

    // 3. Maisons & contrôle politique
    const houses = e.houses || [];
    for (let j = 0; j < houses.length; j++) {
      const h = houses[j];
      const kh = getHouse(h.id, ch);
      kh.facts.push({ ...h, ch });
      if (h.seat && C.places[h.seat]) {
        kh.seat = h.seat;
        getPlace(h.seat, ch).houses.add(h.id);
      }
    }
    const links = e.identity_links || [];
    for (let j = 0; j < links.length; j++) {
      const l = links[j];
      R.links.set(l.from, { ...l, ch });
    }
    const ctrls = e.control || [];
    for (let j = 0; j < ctrls.length; j++) {
      const c = ctrls[j];
      const entry = { ...c, ch };
      R.control.set(c.region, entry);
      let hist = R.controlHistory.get(c.region);
      if (!hist) { hist = []; R.controlHistory.set(c.region, hist); }
      hist.push(entry);
      getHouse(c.house, ch);
    }

    // 4. Faits & événements pré-indexés
    const chBattleMap = new Map();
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

    for (let j = 0; j < comp.locBattles.length; j++) {
      const lb = comp.locBattles[j];
      addBattleFact(lb.placeId, {
        subject: lb.subject, type: 'événement', text: lb.text, quote: lb.quote, ch
      });
    }

    const facts = e.facts || [];
    for (let j = 0; j < facts.length; j++) {
      const f = facts[j];
      const k = R.chars.get(f.subject);
      if (k) k.facts.push({ ...f, ch });
    }

    for (let j = 0; j < comp.compEvents.length; j++) {
      const ce = comp.compEvents[j];
      const evRecord = { ...ce.f, ch, placeId: ce.placeId, isBattle: ce.isBattle };
      R.events.push(evRecord);
      if (ce.placeId && C.places[ce.placeId]) {
        getPlace(ce.placeId, ch).events.push(evRecord);
        if (ce.isBattle) addBattleFact(ce.placeId, evRecord);
      }
    }

    for (const b of chBattleMap.values()) {
      R.battles.push(b);
      let list = R.battlesByPlace.get(b.placeId);
      if (!list) { list = []; R.battlesByPlace.set(b.placeId, list); }
      list.push(b);
    }

    const dths = e.deaths || [];
    for (let j = 0; j < dths.length; j++) { const d = dths[j]; if (!R.deaths.has(d.id) || (d.certain && !R.deaths.get(d.id).certain)) R.deaths.set(d.id, { ...d, ch }); }
    for (let j = 0; j < chars.length; j++) {
      const d = R.deaths.get(chars[j].id);
      if (d && !d.certain && chars[j].present && d.ch.i < ch.i && !dths.some(x => x.id === chars[j].id)) R.deaths.delete(chars[j].id);
    }
    const kins = e.kinship || [];
    for (let j = 0; j < kins.length; j++) R.kin.push({ ...kins[j], ch });

    const infs = e.reader_inferences || [];
    for (let j = 0; j < infs.length; j++) {
      const r = infs[j];
      const entry = { ...r, ch };
      for (let m = 0; m < r.subjects.length; m++) {
        const k = R.chars.get(r.subjects[m]);
        if (k) k.inf.push(entry);
      }
    }
  }

  const resolveId = id => {
    let cur = id, guard = 0;
    while (R.links.has(cur) && guard++ < 8) cur = R.links.get(cur).to;
    return cur;
  };
  R.resolveId = resolveId;
  if (R.links.size && R.deaths.size) {
    const dm = new Map();
    for (const [id, d] of R.deaths) { const c = resolveId(id); if (!dm.has(c) || (d.certain && !dm.get(c).certain)) dm.set(c, d); }
    R.deaths = dm;
  }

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

  R.trails = new Map();
  const mergedRaw = new Map();
  for (const [rawId, steps] of R.trailsRaw) {
    const cid = resolveId(rawId);
    let arr = mergedRaw.get(cid);
    if (!arr) { arr = []; mergedRaw.set(cid, arr); }
    arr.push(...steps);
  }
  for (const [cid, steps] of mergedRaw) {
    steps.sort((a, b) => a.ch.i - b.ch.i);
    const stops = [];
    for (let j = 0; j < steps.length; j++) {
      const st = steps[j];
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

  for (const kp of R.places.values()) {
    if (R.links.size > 0) {
      const clean = new Set();
      for (const v of kp.visitors) clean.add(resolveId(v));
      kp.visitors = clean;
    }
  }

  for (const [reg, c] of R.control) {
    if (reg !== 'royaume' && R.houses.has(c.house)) {
      R.houses.get(c.house).regions.push(reg);
    }
  }
  if (R.currentPovId) R.currentPovId = resolveId(R.currentPovId);

  if (knowCache.size >= KNOW_CACHE_MAX) {
    const oldest = knowCache.keys().next().value;
    knowCache.delete(oldest);
  }
  knowCache.set(idx, R);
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
  const isGreatSeat = sh && (K.houses.get(sh)?.regions.length > 0 || MAJOR_HOUSES_SET.has(sh));
  const isMajorCity = p.kind === 'ville' && !isTrueZone(p) && ((p.size || 0) >= 4 || MAJOR_CITIES_SET.has(id));
  const isMajorCastle = (p.size || 0) >= 4 || MAJOR_CASTLES_SET.has(id);

  let icon = 'nature';
  if (sh) icon = 'seat';
  else if (p.kind === 'ville') icon = 'city';
  else if (p.kind === 'chateau') icon = 'castle';
  else if (p.kind === 'mur') icon = 'wall';
  else if (p.kind === 'village') icon = 'village';
  else if (p.kind === 'auberge') icon = 'inn';
  else if (p.kind === 'camp') icon = 'camp';
  else if (BUILDING_KINDS_SET.has(p.kind)) icon = 'building';

  const kindLabel = sh ? `Siège · ${houseCfg(sh).name}` : (KIND_LABELS[p.kind] || 'Lieu');

  if (isGreatSeat || isMajorCity || isMajorCastle || p.kind === 'mur') {
    return { tier: 1, isCapital: false, seat: sh, icon, kindLabel };
  }
  if (p.kind === 'chateau' || p.kind === 'ville' || p.kind === 'ile' || sh || nowSet.has(id) || K.battlesByPlace.has(id)) {
    return { tier: 2, isCapital: false, seat: sh, icon, kindLabel };
  }
  return { tier: 3, isCapital: false, seat: sh, icon, kindLabel };
}

/* ---------- Moteur Canvas Hybride (Texture GPU 60fps + Passe Vectorielle Haute Définition) ---------- */
function buildSpriteAtlas() {
  const S = 3; // sur-échantillonnage 3x pour netteté parfaite jusqu'à fort zoom
  const CW = 32, CH = 24, OX = 16, OY = 20;
  const kinds = ['tree', 'mount', 'reed', 'grass'];
  const c = document.createElement('canvas');
  c.width = CW * S * kinds.length;
  c.height = CH * S;
  const ctx = c.getContext('2d');
  spriteMeta = { cw: CW, ch: CH, ox: OX, oy: OY, sw: CW * S, sh: CH * S, sx: {} };

  kinds.forEach((k, idx) => {
    const sx = idx * CW * S;
    spriteMeta.sx[k] = sx;
    ctx.save();
    ctx.translate(sx + OX * S, OY * S);
    ctx.scale(S, S);
    if (k === 'tree') {
      ctx.globalAlpha = 0.82;
      ctx.fillStyle = '#4f7c46';
      ctx.fill(new Path2D('M0-13L5.5-3H2.3L4.6 1H-4.6L-2.3-3H-5.5Z'));
      ctx.fillStyle = '#375c34';
      ctx.fill(new Path2D('M0-13L5.5-3H2.3L4.6 1H0Z'));
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#5b3f26';
      ctx.fillRect(-0.7, 1, 1.4, 2.2);
    } else if (k === 'mount') {
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = '#a8906e';
      ctx.fill(new Path2D('M-12 1L-1-16L10 1Z'));
      ctx.fillStyle = '#7c664a';
      ctx.fill(new Path2D('M-1-16L10 1H1Z'));
      ctx.globalAlpha = 0.88;
      ctx.fillStyle = '#f7f4ee';
      ctx.fill(new Path2D('M-1-16L-4.5-10.5L-1.8-11.5L1-8.8L3-12.5Z'));
    } else if (k === 'reed') {
      ctx.globalAlpha = 0.8;
      ctx.strokeStyle = '#5d7547';
      ctx.lineWidth = 1.2;
      ctx.stroke(new Path2D('M-3 0V-7M0 0V-9M3 0V-6'));
    } else if (k === 'grass') {
      ctx.globalAlpha = 0.7;
      ctx.strokeStyle = '#9e8747';
      ctx.lineWidth = 1.1;
      ctx.stroke(new Path2D('M-4 0q2-5 3-6M0 0V-6M4 0q-2-5-3-6'));
    }
    ctx.restore();
  });
  spriteAtlas = c;
}

function initGeoCanvas() {
  seaCanvas = $('#seaCanvas');
  seaCtx = seaCanvas.getContext('2d', { alpha: false });
  mapCanvas = $('#mapCanvas');
  mapCtx = mapCanvas.getContext('2d', { alpha: true });

  const hitCanvas = document.createElement('canvas');
  hitCanvas.width = 1;
  hitCanvas.height = 1;
  hitCtx = hitCanvas.getContext('2d');

  G.regionNameMap = new Map(G.regions.map(r => [r.id, r.name]));

  let seed = 11;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;

  const allProvStroke = new Path2D();
  const provinces = G.provinces.map(p => {
    const tone = d3.interpolateRgb(PARCH, rnd() < .5 ? '#d9c69e' : '#f2e8cf')(rnd() * .5);
    const p2d = new Path2D(p.d);
    allProvStroke.addPath(p2d);
    const b = p.b || [0, 0, G.width, G.height];
    return { r: p.r, tone, curFill: tone, bx0: b[0], by0: b[1], bx1: b[2], by1: b[3], path2d: p2d };
  });

  const allRegions = new Path2D();
  const regions = G.regions.map(r => {
    const p2d = new Path2D(r.d);
    allRegions.addPath(p2d);
    const b = r.b || [0, 0, G.width, G.height];
    return { id: r.id, name: r.name, bx0: b[0], by0: b[1], bx1: b[2], by1: b[3], path2d: p2d };
  });

  geoPaths = {
    land: new Path2D(G.land),
    snow: new Path2D(G.snow),
    lakes: new Path2D(G.lakes),
    rivers: new Path2D(G.rivers),
    roads: new Path2D(G.roads),
    wall: new Path2D(G.wall),
    allRegions,
    allProvStroke,
    regions,
    provinces
  };

  buildSpriteAtlas();
  buildSeaNavGrid();
  resizeMapCanvas();
}

function buildSeaNavGrid() {
  if (!geoPaths || !G) return;
  const w = Math.ceil(G.width / SEA_CELL);
  const h = Math.ceil(G.height / SEA_CELL);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.scale(1 / SEA_CELL, 1 / SEA_CELL);
  ctx.fillStyle = '#000';
  ctx.fill(geoPaths.land);

  const data = ctx.getImageData(0, 0, w, h).data;
  const n = w * h;
  const grid = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    grid[i] = data[i * 4 + 3] > 60 ? 1 : 0;
  }

  const coast = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (grid[idx] !== 0) continue;
      let nearLand = 0;
      for (let dy = -1; dy <= 1 && !nearLand; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx >= 0 && nx < w && grid[ny * w + nx]) { nearLand = 1; break; }
        }
      }
      coast[idx] = nearLand;
    }
  }

  const comp = new Int32Array(n);
  const queue = new Int32Array(n);
  let cid = 0;
  for (let i = 0; i < n; i++) {
    if (!grid[i] || comp[i]) continue;
    cid++;
    comp[i] = cid;
    let head = 0, tail = 0;
    queue[tail++] = i;
    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % w, cy = (cur - cx) / w;
      if (cx > 0 && grid[cur - 1] && !comp[cur - 1]) { comp[cur - 1] = cid; queue[tail++] = cur - 1; }
      if (cx + 1 < w && grid[cur + 1] && !comp[cur + 1]) { comp[cur + 1] = cid; queue[tail++] = cur + 1; }
      if (cy > 0 && grid[cur - w] && !comp[cur - w]) { comp[cur - w] = cid; queue[tail++] = cur - w; }
      if (cy + 1 < h && grid[cur + w] && !comp[cur + w]) { comp[cur + w] = cid; queue[tail++] = cur + w; }
    }
  }

  seaNav = { w, h, cell: SEA_CELL, grid, coast, comp };
  seaRouteCache.clear();
}

function resizeMapCanvas() {
  const wrap = $('.mapwrap');
  wrapRect = wrap.getBoundingClientRect();
  canvasCssW = Math.max(1, Math.round(wrapRect.width || 900));
  canvasCssH = Math.max(1, Math.round(wrapRect.height || 600));
  canvasDpr = Math.min(window.devicePixelRatio || 1, 1.5);
  mapCanvas.width = Math.round(canvasCssW * canvasDpr);
  mapCanvas.height = Math.round(canvasCssH * canvasDpr);
  if (seaCanvas) {
    seaCanvas.width = mapCanvas.width;
    seaCanvas.height = mapCanvas.height;
  }

  const r = Math.max(canvasCssW, canvasCssH) * 0.72;
  const grad = (seaCtx || mapCtx).createRadialGradient(
    canvasCssW * 0.42, canvasCssH * 0.45, 0,
    canvasCssW * 0.42, canvasCssH * 0.45, r
  );
  grad.addColorStop(0, '#6e98a8');
  grad.addColorStop(0.6, '#4e7889');
  grad.addColorStop(1, '#355566');
  seaGradObj = grad;
}

function getRegionAt(mx, my) {
  if (!geoPaths || mx < 0 || my < 0 || mx > G.width || my > G.height) return null;
  const regs = geoPaths.regions;
  for (let i = 0; i < regs.length; i++) {
    const r = regs[i];
    if (mx >= r.bx0 && mx <= r.bx1 && my >= r.by0 && my <= r.by1) {
      if (hitCtx.isPointInPath(r.path2d, mx, my)) return r.id;
    }
  }
  return null;
}

function updateProvinceColors() {
  const regCol = Object.create(null);
  if (state.showRegions && K) {
    for (const [reg, c] of K.control) {
      if (reg !== 'royaume') regCol[reg] = houseCfg(c.house).color;
    }
  }
  const provs = geoPaths.provinces;
  for (let i = 0; i < provs.length; i++) {
    const p = provs[i];
    const hc = regCol[p.r];
    p.curFill = hc ? d3.interpolateRgb(p.tone, hc)(0.56) : p.tone;
  }
}

function drawWorldVectorLayers(ctx, vx0, vy0, vx1, vy1, strokeScale) {
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Halo côtier (sans filtre de flou coûteux)
  ctx.strokeStyle = 'rgba(20, 38, 48, 0.34)';
  ctx.lineWidth = 15 * strokeScale;
  ctx.stroke(geoPaths.land);
  ctx.strokeStyle = 'rgba(246, 237, 216, 0.44)';
  ctx.lineWidth = 10 * strokeScale;
  ctx.stroke(geoPaths.land);

  // Fond parchemin
  ctx.fillStyle = PARCH;
  ctx.fill(geoPaths.land);

  // Découpe intérieure des terres
  ctx.save();
  ctx.clip(geoPaths.land);

  const provs = geoPaths.provinces;
  for (let i = 0; i < provs.length; i++) {
    const p = provs[i];
    if (p.bx1 < vx0 || p.bx0 > vx1 || p.by1 < vy0 || p.by0 > vy1) continue;
    ctx.fillStyle = p.curFill;
    ctx.fill(p.path2d);
  }

  ctx.strokeStyle = 'rgba(94, 71, 45, 0.22)';
  ctx.lineWidth = 0.65 * strokeScale;
  ctx.stroke(geoPaths.allProvStroke);

  ctx.fillStyle = 'rgba(238, 242, 242, 0.55)';
  ctx.fill(geoPaths.snow);

  ctx.strokeStyle = 'rgba(64, 43, 24, 0.52)';
  ctx.lineWidth = 1.6 * strokeScale;
  ctx.stroke(geoPaths.allRegions);

  ctx.fillStyle = '#537d8f';
  ctx.fill(geoPaths.lakes);
  ctx.strokeStyle = '#355666';
  ctx.lineWidth = 0.9 * strokeScale;
  ctx.stroke(geoPaths.lakes);

  ctx.strokeStyle = '#4f8096';
  ctx.lineWidth = 1.8 * Math.max(0.55, strokeScale);
  ctx.stroke(geoPaths.rivers);

  ctx.strokeStyle = 'rgba(117, 83, 48, 0.55)';
  ctx.lineWidth = 1.4 * Math.max(0.55, strokeScale);
  ctx.setLineDash([5 * strokeScale, 5 * strokeScale]);
  ctx.stroke(geoPaths.roads);
  ctx.setLineDash([]);

  ctx.restore();

  // Trait d'encre côtier
  ctx.strokeStyle = '#3e2a17';
  ctx.lineWidth = 1.8 * Math.max(0.5, strokeScale);
  ctx.stroke(geoPaths.land);

  // Sprites de relief (filtrés sur la fenêtre visible)
  const sprites = G.sprites;
  const { cw, ch, ox, oy, sw, sh, sx } = spriteMeta;
  const pad = 26;
  const sx0 = vx0 - pad, sy0 = vy0 - pad, sx1 = vx1 + pad, sy1 = vy1 + pad;
  for (let i = 0; i < sprites.length; i++) {
    const s = sprites[i];
    const x = s[1], y = s[2];
    if (x < sx0 || x > sx1 || y < sy0 || y > sy1) continue;
    const sc = s[3];
    ctx.drawImage(spriteAtlas, sx[s[0]], 0, sw, sh, x - ox * sc, y - oy * sc, cw * sc, ch * sc);
  }

  // Le Mur
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 7.5 * Math.max(0.55, strokeScale);
  ctx.stroke(geoPaths.wall);
  ctx.strokeStyle = '#96b2bf';
  ctx.lineWidth = 2.6 * Math.max(0.55, strokeScale);
  ctx.stroke(geoPaths.wall);
}

function ensureBaseCanvas() {
  const sig = state.showRegions && K
    ? [...K.control.entries()].filter(([r]) => r !== 'royaume').map(([r, c]) => `${r}:${c.house}`).sort().join('|')
    : 'off';
  if (baseCanvas && sig === lastBaseSig) return;
  lastBaseSig = sig;

  updateProvinceColors();

  const BASE_S = 0.5; // 2393 x 1620 (~15 Mo RGBA) : ultra rapide en texture GPU
  if (!baseCanvas) {
    baseCanvas = document.createElement('canvas');
    baseCanvas.width = Math.round(G.width * BASE_S);
    baseCanvas.height = Math.round(G.height * BASE_S);
    baseCtx = baseCanvas.getContext('2d');
  }
  baseCtx.setTransform(1, 0, 0, 1, 0, 0);
  baseCtx.clearRect(0, 0, baseCanvas.width, baseCanvas.height);
  baseCtx.save();
  baseCtx.scale(BASE_S, BASE_S);
  drawWorldVectorLayers(baseCtx, -50, -50, G.width + 50, G.height + 50, 1);
  baseCtx.restore();
}

function waveHash(gx, gy, seed) {
  let h = Math.imul(gx | 0, 374761393) ^ Math.imul(gy | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function emitScallopRow(ctx, x, y, hw, ah, count) {
  const w = (hw * 2) / count;
  const x0 = x - hw;
  ctx.moveTo(x0, y);
  for (let i = 0; i < count; i++) {
    const sx = x0 + i * w;
    ctx.quadraticCurveTo(sx + w * 0.5, y + ah, sx + w, y);
  }
}

function emitScallop(ctx, x, y, hw, ah, variant) {
  emitScallopRow(ctx, x, y, hw, ah, 3);
  if (variant === 2) emitScallopRow(ctx, x + hw * 0.08, y + 5.2, hw * 0.62, ah * 0.78, 2);
}

function renderSeaCanvas(nowMs) {
  if (!seaCtx) return;
  const { x: tx, y: ty, k } = curTransform;
  const t = (nowMs || 0) * 0.001;

  seaCtx.setTransform(canvasDpr, 0, 0, canvasDpr, 0, 0);
  seaCtx.fillStyle = seaGradObj || '#4e7889';
  seaCtx.fillRect(0, 0, canvasCssW, canvasCssH);

  // Reflets lents de houle diagonale
  for (let i = 0; i < 3; i++) {
    const cx = canvasCssW * (0.18 + i * 0.32) + Math.sin(t * 0.18 + i * 2.1) * (canvasCssW * 0.08);
    const w = canvasCssW * 0.24;
    seaCtx.fillStyle = 'rgba(196, 228, 235, 0.028)';
    seaCtx.beginPath();
    seaCtx.moveTo(cx - w * 0.5, 0);
    seaCtx.lineTo(cx + w * 0.5, 0);
    seaCtx.lineTo(cx + w * 0.15, canvasCssH);
    seaCtx.lineTo(cx - w * 0.85, canvasCssH);
    seaCtx.closePath();
    seaCtx.fill();
  }

  // Graticule léger en espace écran (coût quasi nul)
  const stepG = 240 * k;
  if (stepG >= 24) {
    seaCtx.beginPath();
    const ox = ((tx % stepG) + stepG) % stepG;
    const oy = ((ty % stepG) + stepG) % stepG;
    for (let x = ox; x < canvasCssW; x += stepG) {
      seaCtx.moveTo(x, 0);
      seaCtx.lineTo(x, canvasCssH);
    }
    for (let y = oy; y < canvasCssH; y += stepG) {
      seaCtx.moveTo(0, y);
      seaCtx.lineTo(canvasCssW, y);
    }
    seaCtx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
    seaCtx.lineWidth = 1;
    seaCtx.stroke();
  }

  // Vaguelettes cartographiques médiévales en 2 octaves (fondu fluide au zoom)
  const targetScreen = Math.max(86, Math.min(120, Math.hypot(canvasCssW, canvasCssH) / 13.5));
  const ideal = Math.max(28, targetScreen / Math.max(k, 0.12));
  const oct = Math.log2(ideal);
  const level = Math.floor(oct);
  const frac = oct - level;

  waveBuckets[0].length = 0;
  waveBuckets[1].length = 0;
  waveBuckets[2].length = 0;

  for (let o = 0; o < 2; o++) {
    const weight = o === 0 ? 1 - frac : frac;
    if (weight < 0.08) continue;
    const step = Math.pow(2, level + o);
    const vx0 = -tx / k - step;
    const vy0 = -ty / k - step;
    const vx1 = (canvasCssW - tx) / k + step;
    const vy1 = (canvasCssH - ty) / k + step;
    const gx0 = Math.floor(vx0 / step);
    const gx1 = Math.ceil(vx1 / step);
    const gy0 = Math.floor(vy0 / step);
    const gy1 = Math.ceil(vy1 / step);
    const seed = (level + o) * 131 + 17;
    const octaveScale = 0.86 + 0.14 * weight;

    for (let gy = gy0; gy <= gy1; gy++) {
      for (let gx = gx0; gx <= gx1; gx++) {
        const h0 = waveHash(gx, gy, seed);
        if (h0 < 0.34) continue;
        const h1 = waveHash(gx, gy, seed + 1);
        const h2 = waveHash(gx, gy, seed + 2);
        const h3 = waveHash(gx, gy, seed + 3);
        const h4 = waveHash(gx, gy, seed + 4);
        const h5 = waveHash(gx, gy, seed + 5);

        const wx = (gx + 0.16 + h0 * 0.68) * step;
        const wy = (gy + 0.16 + h1 * 0.68) * step;
        const phi = h2 * Math.PI * 2;
        const spd = 0.55 + h3 * 0.45;
        const variant = h4 > 0.54 ? 2 : 1;
        const hw = (11.5 + h5 * 6.5) * octaveScale;
        const ah = 2.6 + h5 * 1.35;

        const dx = Math.sin(t * spd + phi) * 6.5;
        const dy = Math.cos(t * spd * 1.2 + phi * 1.3) * 1.8;
        const sx = wx * k + tx + dx;
        const sy = wy * k + ty + dy;
        if (sx < -30 || sx > canvasCssW + 30 || sy < -20 || sy > canvasCssH + 20) continue;

        const pulse = 0.24 + 0.76 * (0.5 + 0.5 * Math.sin(t * (0.65 + h3 * 0.45) + phi));
        const alpha = pulse * weight;
        const bIdx = alpha < 0.38 ? 0 : (alpha < 0.68 ? 1 : 2);
        waveBuckets[bIdx].push(sx, sy, hw, ah, variant);
      }
    }
  }

  seaCtx.lineCap = 'round';
  seaCtx.lineJoin = 'round';

  // Creux d'ombre sous les vaguelettes moyennes et lumineuses
  if (waveBuckets[1].length || waveBuckets[2].length) {
    seaCtx.beginPath();
    for (let b = 1; b <= 2; b++) {
      const arr = waveBuckets[b];
      for (let i = 0; i < arr.length; i += 5) {
        emitScallop(seaCtx, arr[i], arr[i + 1] + 1.35, arr[i + 2], arr[i + 3], arr[i + 4]);
      }
    }
    seaCtx.strokeStyle = 'rgba(18, 42, 54, 0.24)';
    seaCtx.lineWidth = 1.5;
    seaCtx.stroke();
  }

  // Crêtes en 3 passes d'opacité
  const crestColors = ['rgba(226, 241, 244, 0.11)', 'rgba(226, 241, 244, 0.21)', 'rgba(226, 241, 244, 0.33)'];
  const crestWidths = [1.15, 1.25, 1.35];
  for (let b = 0; b < 3; b++) {
    const arr = waveBuckets[b];
    if (!arr.length) continue;
    seaCtx.beginPath();
    for (let i = 0; i < arr.length; i += 5) {
      emitScallop(seaCtx, arr[i], arr[i + 1], arr[i + 2], arr[i + 3], arr[i + 4]);
    }
    seaCtx.strokeStyle = crestColors[b];
    seaCtx.lineWidth = crestWidths[b];
    seaCtx.stroke();
  }

  // Éclat d'écume sur les crêtes les plus vives
  const bright = waveBuckets[2];
  if (bright.length) {
    seaCtx.beginPath();
    for (let i = 0; i < bright.length; i += 5) {
      const x = bright[i], y = bright[i + 1], ah = bright[i + 3];
      seaCtx.moveTo(x - 2.5, y + ah * 0.55);
      seaCtx.quadraticCurveTo(x, y + ah * 0.9, x + 2.5, y + ah * 0.55);
    }
    seaCtx.strokeStyle = 'rgba(246, 253, 254, 0.38)';
    seaCtx.lineWidth = 1.1;
    seaCtx.stroke();
  }
}

function shouldAnimateSea() {
  return Boolean(seaCtx && state.animMap && !document.hidden && !state.treeKey && !(reducedMotionMq && reducedMotionMq.matches));
}

function seaAnimTick(ts) {
  seaRaf = 0;
  if (!shouldAnimateSea()) return;
  if (ts - lastSeaFrame >= 40) {
    lastSeaFrame = ts;
    seaPausedTime = ts;
    renderSeaCanvas(ts);
  }
  seaRaf = requestAnimationFrame(seaAnimTick);
}

function syncSeaAnim() {
  const disabled = !state.animMap || Boolean(reducedMotionMq && reducedMotionMq.matches);
  document.body.classList.toggle('no-anim', disabled);
  if (shouldAnimateSea()) {
    if (!seaRaf) seaRaf = requestAnimationFrame(seaAnimTick);
  } else {
    if (seaRaf) { cancelAnimationFrame(seaRaf); seaRaf = 0; }
    renderSeaCanvas(seaPausedTime);
  }
}

function renderMapCanvas(highDetail = false) {
  if (!mapCtx || !geoPaths) return;
  const { x: tx, y: ty, k } = curTransform;

  mapCtx.setTransform(canvasDpr, 0, 0, canvasDpr, 0, 0);
  mapCtx.clearRect(0, 0, canvasCssW, canvasCssH);

  ensureBaseCanvas();
  mapCtx.setTransform(canvasDpr * k, 0, 0, canvasDpr * k, canvasDpr * tx, canvasDpr * ty);

  if (!highDetail || k <= 0.85) {
    mapCtx.drawImage(baseCanvas, 0, 0, G.width, G.height);
  } else {
    const vx0 = -tx / k - 32;
    const vy0 = -ty / k - 32;
    const vx1 = (canvasCssW - tx) / k + 32;
    const vy1 = (canvasCssH - ty) / k + 32;
    const strokeScale = Math.max(0.32, 1 / Math.pow(k, 0.55));
    drawWorldVectorLayers(mapCtx, vx0, vy0, vx1, vy1, strokeScale);
  }
}

function refreshInvScaleNodes() {
  if (!root) return;
  invScaleNodes = Array.from(root.node().querySelectorAll('.inv-scale'));
}

/* ---------- Dessin de la surcouche SVG interactive ---------- */
function drawMap() {
  initGeoCanvas();

  const svg = d3.select('#map');
  const defs = `<defs>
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
    <marker id="arr-sea" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M1 1.5L8.5 5L1 8.5Z" fill="#74d4e8"/>
    </marker>
    <marker id="arr-sea-recent" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M0.5 1L9 5L0.5 9Z" fill="#3cc8e8"/>
    </marker>
  </defs>`;

  const labels = G.regions.filter(r => !['nouveau-don', 'don-brandon'].includes(r.id)).map(r => {
    const w = Math.max(r.w, 95);
    const size = Math.max(18, Math.min(62, w / (r.name.length * .76)));
    return `<path id="arc-${r.id}" d="M${r.x - w / 2},${r.y + w * .04}Q${r.x},${r.y - w * .09} ${r.x + w / 2},${r.y + w * .04}" fill="none"/>
      <text class="rlabel" data-r="${r.id}" style="font-size:${size.toFixed(0)}px"><textPath href="#arc-${r.id}" startOffset="50%" text-anchor="middle">${esc(r.name.toUpperCase())}</textPath></text>`;
  }).join('');

  const seaLabels = (G.seas || []).map(s =>
    `<text class="sea-label" transform="translate(${s.x},${s.y}) rotate(${s.rot || 0})" text-anchor="middle" style="font-size:${s.size || 32}px">${esc(s.name)}</text>`
  ).join('');

  const cx = Math.round(G.width * 0.055), cy = Math.round(G.height * 0.85);
  const compass = `<g transform="translate(${cx},${cy})" opacity=".35" pointer-events="none">
    <circle r="72" fill="none" stroke="#f5ecd7" stroke-width="1.5"/>
    <circle r="62" fill="none" stroke="#f5ecd7" stroke-width=".8" stroke-dasharray="4 4"/>
    <g class="compass-needle">
      <path d="M0-80L11-11L80 0L11 11L0 80L-11 11L-80 0L-11-11Z" fill="#f5ecd7"/>
      <path d="M0-80L11-11L0 0Z M80 0L11 11L0 0Z M0 80L-11 11L0 0Z M-80 0L-11-11L0 0Z" fill="#2c4b59"/>
    </g>
    <text y="-88" text-anchor="middle" font-family="Cinzel,serif" font-weight="700" font-size="22" fill="#f5ecd7">N</text>
  </g>`;

  svg.html(defs + `<g id="root">
    ${seaLabels}
    ${compass}
    <g id="labels">${labels}</g>
    <g id="layer-zones"></g>
    <g id="layer-trail"></g>
    <g id="layer-places"></g>
    <g id="layer-battles"></g>
    <g id="layer-pov"></g>
  </g>`);

  root = svg.select('#root');
  labelsGroup = root.select('#labels');

  zoom = d3.zoom().scaleExtent([0.16, 10]).on('zoom', ev => {
    curTransform = ev.transform;
    root.attr('transform', ev.transform);

    const now = performance.now();
    lastSeaFrame = now;
    seaPausedTime = now;
    renderSeaCanvas(now);
    renderMapCanvas(false);
    if (idleCrispTimer) clearTimeout(idleCrispTimer);
    if (ev.transform.k > 0.85) {
      idleCrispTimer = setTimeout(() => {
        idleCrispTimer = 0;
        renderMapCanvas(true);
      }, 95);
    }

    // Ne recalculer l'échelle inverse des marqueurs que si le facteur de zoom a réellement changé
    if (Math.abs(ev.transform.k - kScale) > 1e-4) {
      kScale = ev.transform.k;
      labelsGroup.attr('opacity', Math.max(.14, Math.min(1, 1.85 - kScale * .85)));
      const inv = 1 / kScale;
      for (let i = 0; i < invScaleNodes.length; i++) {
        const el = invScaleNodes[i];
        el.setAttribute('transform', `translate(${el.dataset.x},${el.dataset.y}) scale(${inv})`);
      }
      if (Math.abs(Math.log(kScale / (lastClusterK || 1))) > 0.14 && !rafCluster) {
        rafCluster = requestAnimationFrame(() => {
          rafCluster = 0;
          if (K) renderDynamicMarkers();
        });
      }
    }
  });
  svg.call(zoom).on('dblclick.zoom', null);

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => {
      resizeMapCanvas();
      renderSeaCanvas(seaPausedTime);
      renderMapCanvas(kScale > 0.85);
    }).observe($('.mapwrap'));
  } else {
    window.addEventListener('resize', () => {
      resizeMapCanvas();
      renderSeaCanvas(seaPausedTime);
      renderMapCanvas(kScale > 0.85);
    });
  }

  fitWesteros(0);

  // Interactions souris optimisées (rAF + cache d'infobulle sans reflow inutile)
  const tip = $('#tip'), svgNode = svg.node();
  let lastHoverKey = '';
  let tipW = 240, tipH = 72;
  let rafMove = 0, pendingMoveEv = null;

  const INTERACTIVE_SEL = '.pov-banner, .pov-beacon-core, .battle-pin, .trail-stop, .cluster, .place, .zone-hit';

  const processHover = ev => {
    if (!K) return;
    const t = ev.target;
    const hit = t.closest ? t.closest(INTERACTIVE_SEL) : null;
    const sx = ev.clientX - wrapRect.left;
    const sy = ev.clientY - wrapRect.top;

    let hoverKey = '';
    let regHit = null;

    if (hit) {
      if (hit.classList.contains('pov-banner') || hit.classList.contains('pov-beacon-core')) {
        hoverKey = `pov:${state.i}:${K.currentPovPlace}`;
      } else if (hit.classList.contains('battle-pin')) {
        hoverKey = hit.dataset.bcid ? `bc:${hit.dataset.bcid}` : `bp:${state.i}:${hit.dataset.place}`;
      } else if (hit.classList.contains('trail-stop')) {
        hoverKey = `ts:${hit.dataset.place}:${hit.dataset.step}:${hit.dataset.ch}`;
      } else if (hit.classList.contains('cluster')) {
        hoverKey = `cl:${hit.dataset.cid}`;
      } else if (hit.classList.contains('place')) {
        hoverKey = `pl:${state.i}:${hit.dataset.id}`;
      } else if (hit.classList.contains('zone-hit')) {
        hoverKey = `zn:${state.i}:${hit.dataset.id}`;
      }
    } else {
      const mx = (sx - curTransform.x) / curTransform.k;
      const my = (sy - curTransform.y) / curTransform.k;
      regHit = getRegionAt(mx, my);
      if (regHit) hoverKey = `reg:${state.i}:${regHit}`;
    }

    svgNode.style.cursor = hoverKey ? 'pointer' : '';

    if (!hoverKey) {
      if (!tip.hidden) tip.hidden = true;
      lastHoverKey = '';
      return;
    }

    if (hoverKey !== lastHoverKey) {
      lastHoverKey = hoverKey;
      let html = '';
      if (hoverKey.startsWith('pov:')) {
        const pid = K.currentPovPlace;
        const p = C.places[pid];
        html = `<b>Position actuelle · ${esc(chName(K.currentPovId || ''))}</b>
          <span class="tip-sub">${esc(p?.name || '')} (${esc(C.chapters[state.i].label)})</span>
          <div class="tip-cta">Cliquer pour inspecter ce lieu</div>`;
      } else if (hoverKey.startsWith('bc:')) {
        const bc = renderedBattleClusters.get(hit.dataset.bcid);
        if (bc) {
          const names = bc.places.slice(0, 5).map(pid => `<li>${esc(C.places[pid]?.name || pid)} (${(K.battlesByPlace.get(pid) || []).length})</li>`).join('');
          const more = bc.places.length > 5 ? `<span class="tip-sub">+ ${bc.places.length - 5} autres sites</span>` : '';
          html = `<b>⚔ ${bc.total} affrontements (${bc.places.length} lieux)</b><ul>${names}</ul>${more}<div class="tip-cta">Cliquer pour zoomer sur ces batailles</div>`;
        }
      } else if (hoverKey.startsWith('bp:')) {
        const pid = hit.dataset.place;
        const bs = K.battlesByPlace.get(pid) || [];
        const last = bs[bs.length - 1];
        html = `<b>⚔ ${esc(C.places[pid]?.name || pid)}</b>
          <span class="tip-sub">${bs.length} affrontement${bs.length > 1 ? 's' : ''} jusqu'ici · ${esc(bs.map(b => b.ch.label).join(', '))}</span>
          ${last?.facts[0] ? `<div class="tip-meta">${esc(last.facts[0].text)}</div>` : ''}
          <div class="tip-cta">Cliquer pour le détail de la bataille</div>`;
      } else if (hoverKey.startsWith('ts:')) {
        const pid = hit.dataset.place;
        html = `<b>Étape ${esc(hit.dataset.step)} · ${esc(C.places[pid]?.name || pid)}</b>
          <span class="tip-sub">${esc(hit.dataset.ch)}</span>
          <div class="tip-cta">Cliquer pour inspecter ce lieu</div>`;
      } else if (hoverKey.startsWith('cl:')) {
        const cl = renderedClusters.get(hit.dataset.cid);
        if (cl) {
          const names = cl.items.slice(0, 6).map(it => `<li>${esc(it.p.name)}</li>`).join('');
          const more = cl.items.length > 6 ? `<span class="tip-sub">+ ${cl.items.length - 6} autres lieux</span>` : '';
          html = `<b>Groupe de ${cl.items.length} lieux</b><ul>${names}</ul>${more}<div class="tip-cta">Cliquer pour zoomer ou explorer</div>`;
        }
      } else if (hoverKey.startsWith('pl:')) {
        const id = hit.dataset.id;
        const p = C.places[id];
        const kp = K.places.get(id);
        const sub = renderedSubMap.get(id);
        const bs = K.battlesByPlace.get(id);
        html = `<b>${esc(p.name)}</b>
          <span class="tip-sub">${esc(hit.dataset.kind || '')}${kp ? ` · depuis ${esc(kp.first.label)}` : ''}</span>
          ${kp ? `<div class="tip-meta">${kp.mentions.length} mention${kp.mentions.length > 1 ? 's' : ''}${kp.events.length ? ` · ${kp.events.length} événement${kp.events.length > 1 ? 's' : ''}` : ''}${bs ? ` · ⚔ ${bs.length}` : ''}</div>` : ''}
          ${sub?.length ? `<div class="tip-sub">+ ${sub.length} lieu${sub.length > 1 ? 'x' : ''} rattaché${sub.length > 1 ? 's' : ''} ici</div>` : ''}
          <div class="tip-cta">Cliquer pour voir tout ce qu'on sait</div>`;
      } else if (hoverKey.startsWith('zn:')) {
        const id = hit.dataset.id;
        const p = C.places[id];
        const kp = K.places.get(id);
        html = `<b>Zone · ${esc(p.name)}</b>
          <span class="tip-sub">${kp ? `Depuis ${esc(kp.first.label)} · ${kp.mentions.length} mention${kp.mentions.length > 1 ? 's' : ''}` : ''}</span>
          ${kp?.events.length ? `<div class="tip-meta">${kp.events.length} événement${kp.events.length > 1 ? 's' : ''} dans cette zone</div>` : ''}
          <div class="tip-cta">Cliquer pour explorer cette zone</div>`;
      } else if (regHit) {
        const c = K.control.get(regHit);
        html = `<b>${esc(regName(regHit))}</b>`
          + (c ? `<span class="tip-sub">${esc(houseCfg(c.house).name)}</span><div class="tip-meta">${esc(c.text)} (${esc(c.ch.label)})</div>`
            : `<span class="tip-sub">Rien n'est encore dit de qui tient cette région.</span>`)
          + `<div class="tip-cta">Cliquer pour voir la fiche de la région</div>`;
      }

      if (!html) {
        tip.hidden = true;
        return;
      }
      tip.innerHTML = html;
      tip.hidden = false;
      tipW = tip.offsetWidth || 250;
      tipH = tip.offsetHeight || 76;
    } else if (tip.hidden) {
      tip.hidden = false;
    }

    const tx = Math.max(8, Math.min(sx + 16, canvasCssW - tipW - 12));
    const ty = Math.max(8, Math.min(sy + 16, canvasCssH - tipH - 12));
    tip.style.transform = `translate3d(${tx}px,${ty}px,0)`;
  };

  svg.on('mousemove', ev => {
    pendingMoveEv = ev;
    if (!rafMove) {
      rafMove = requestAnimationFrame(() => {
        rafMove = 0;
        if (pendingMoveEv) processHover(pendingMoveEv);
      });
    }
  }).on('mouseleave', () => {
    pendingMoveEv = null;
    tip.hidden = true;
    lastHoverKey = '';
  });

  svg.on('click', ev => {
    const t = ev.target;
    const hit = t.closest ? t.closest(INTERACTIVE_SEL) : null;
    if (hit) {
      if ((hit.classList.contains('pov-banner') || hit.classList.contains('pov-beacon-core')) && K.currentPovPlace) {
        openPlaceInspector(K.currentPovPlace);
        return;
      }
      if (hit.classList.contains('battle-pin')) {
        const bcid = hit.dataset.bcid;
        if (bcid && renderedBattleClusters.has(bcid)) {
          const bc = renderedBattleClusters.get(bcid);
          const pts = bc.places.map(pid => C.places[pid]).filter(Boolean);
          const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
          const spread = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
          if (spread > 6 && kScale < 5.5) {
            fitBox(pts.map(p => [p.x, p.y]), 520, Math.min(8, Math.max(kScale * 2.1, 2.4)));
          } else {
            state.inspect = { type: 'cluster', ids: bc.places, title: `⚔ ${bc.total} affrontements (${bc.places.length} lieux)` };
            state.tab = 'lieu';
            renderPane();
          }
          return;
        }
        openPlaceInspector(hit.dataset.place, true);
        return;
      }
      if (hit.classList.contains('trail-stop')) {
        openPlaceInspector(hit.dataset.place);
        return;
      }
      if (hit.classList.contains('cluster')) {
        const cl = renderedClusters.get(hit.dataset.cid);
        if (!cl) return;
        const xs = cl.items.map(i => i.p.x), ys = cl.items.map(i => i.p.y);
        const spread = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
        if (spread > 6 && kScale < 5.5) {
          fitBox(cl.items.map(i => [i.p.x, i.p.y]), 520, Math.min(8, Math.max(kScale * 2.1, 2.6)));
        } else {
          state.inspect = { type: 'cluster', ids: cl.items.map(i => i.id), title: `Groupe de ${cl.items.length} lieux` };
          state.tab = 'lieu';
          renderPane();
        }
        return;
      }
      if (hit.classList.contains('place') || hit.classList.contains('zone-hit')) {
        openPlaceInspector(hit.dataset.id);
        return;
      }
    }

    const sx = ev.clientX - wrapRect.left;
    const sy = ev.clientY - wrapRect.top;
    const mx = (sx - curTransform.x) / curTransform.k;
    const my = (sy - curTransform.y) / curTransform.k;
    const rId = getRegionAt(mx, my);
    if (rId) openRegionInspector(rId);
  });

  $('#zin').onclick = () => svg.transition().duration(240).call(zoom.scaleBy, 1.55);
  $('#zout').onclick = () => svg.transition().duration(240).call(zoom.scaleBy, 1 / 1.55);
  $('#zfit').onclick = () => focusChapter();
  $('#zworld').onclick = () => fitWorld();
  $('#loading').remove();
  $('#credit').textContent = G.attribution;
}

function fitBox(pts, dur = 600, maxK = 1.6, anchor = null) {
  const svg = d3.select('#map');
  const mapEl = document.querySelector('.mapwrap');
  const W = mapEl?.clientWidth || canvasCssW || 900, H = mapEl?.clientHeight || canvasCssH || 600;
  const phone = matchMedia('(max-width: 760px)').matches;
  // sur téléphone : marges pour les étiquettes, les boutons du haut et le tiroir du panneau
  const top = phone ? 64 : 0, bottom = phone ? (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sheet-h')) || 168) : 0;
  const padX = phone ? 90 : 75, padY = phone ? 46 : 75;
  const vH = Math.max(160, H - top - bottom);
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  let k = Math.max(0.2, Math.min(maxK, (W - padX * 2) / Math.max(x1 - x0, 60), (vH - padY * 2) / Math.max(y1 - y0, 60)));
  let cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  // téléphone : si tout ne tient pas lisiblement, on centre sur la position du POV
  if (phone && anchor && (k * (x1 - x0) > W - padX || k * (y1 - y0) > vH - padY)) {
    k = Math.max(k, 0.32);
    [cx, cy] = anchor;
  }
  const t = d3.zoomIdentity.translate(W / 2 - k * cx, top + vH / 2 - k * cy).scale(k);
  (dur ? svg.transition().duration(dur).ease(d3.easeCubicOut) : svg).call(zoom.transform, t);
}

function fitWesteros(dur = 550) {
  fitBox([[150, 120], [1480, 2600]], dur, 1.2);
}

function fitWorld(dur = 650) {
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
  const a = K.currentPovPlace && ids.includes(K.currentPovPlace) ? C.places[K.currentPovPlace] : null;
  if (pts.length) fitBox(pts, 580, maxK, a ? [a.x, a.y] : null);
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

/* ---------- Rendu complet de la carte ---------- */
function paintMap() {
  // 1. Fond Canvas (recalculé seulement si le contrôle politique régional a changé)
  ensureBaseCanvas();
  renderMapCanvas(kScale > 0.85);
  d3.selectAll('.rlabel').classed('known', function () { return state.showRegions && K.control.has(this.dataset.r); });

  // 2. Mise à jour des compteurs & badges HUD
  $('#battleCount').textContent = K.battlesByPlace.size;
  updatePosBadge();
  fillTrackerSelect();

  // 3. Couches dynamiques SVG (inclut la mise à jour unique du parcours)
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

/* ---------- Routage maritime A* sur la grille océanique ---------- */
function isPointInSea(x, y) {
  if (!seaNav) return false;
  const gx = Math.floor(x / SEA_CELL), gy = Math.floor(y / SEA_CELL);
  if (gx < 0 || gx >= seaNav.w || gy < 0 || gy >= seaNav.h) return true;
  return seaNav.grid[gy * seaNav.w + gx] === 0;
}

function getLandComp(x, y) {
  if (!seaNav) return 0;
  const gx0 = Math.max(0, Math.min(seaNav.w - 1, Math.floor(x / SEA_CELL)));
  const gy0 = Math.max(0, Math.min(seaNav.h - 1, Math.floor(y / SEA_CELL)));
  const direct = seaNav.comp[gy0 * seaNav.w + gx0];
  if (direct) return direct;
  for (let dy = -1; dy <= 1; dy++) {
    const ny = gy0 + dy;
    if (ny < 0 || ny >= seaNav.h) continue;
    for (let dx = -1; dx <= 1; dx++) {
      const nx = gx0 + dx;
      if (nx >= 0 && nx < seaNav.w && seaNav.comp[ny * seaNav.w + nx]) {
        return seaNav.comp[ny * seaNav.w + nx];
      }
    }
  }
  return 0;
}

function findNearestSeaCell(x, y, maxR = 4) {
  if (!seaNav) return null;
  const { w, h, grid } = seaNav;
  const gx0 = Math.max(0, Math.min(w - 1, Math.floor(x / SEA_CELL)));
  const gy0 = Math.max(0, Math.min(h - 1, Math.floor(y / SEA_CELL)));
  let best = null, bd = Infinity;
  for (let r = 0; r <= maxR; r++) {
    for (let dy = -r; dy <= r; dy++) {
      const ny = gy0 + dy;
      if (ny < 0 || ny >= h) continue;
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
        const nx = gx0 + dx;
        if (nx < 0 || nx >= w || grid[ny * w + nx] !== 0) continue;
        const wx = (nx + 0.5) * SEA_CELL - x;
        const wy = (ny + 0.5) * SEA_CELL - y;
        const d = wx * wx + wy * wy;
        if (d < bd) { bd = d; best = { gx: nx, gy: ny }; }
      }
    }
    if (best) return best;
  }
  return null;
}

function isMaritimeSegment(stA, stB, a, b) {
  if (!seaNav || Math.hypot(b.x - a.x, b.y - a.y) < 42) return false;
  const sA = findNearestSeaCell(a.x, a.y, 4);
  const sB = findNearestSeaCell(b.x, b.y, 4);
  if (!sA || !sB) return false;

  if (a.kind === 'mer' || b.kind === 'mer' || isPointInSea(a.x, a.y) || isPointInSea(b.x, b.y)) {
    return true;
  }
  const cA = getLandComp(a.x, a.y);
  const cB = getLandComp(b.x, b.y);
  if (cA && cB && cA !== cB) return true;

  const noteB = C.extractions[stB.firstCh?.id]?.movement?.note || '';
  if (MARITIME_NOTE_RE.test(noteB)) return true;
  if (stA.lastCh && stA.lastCh.i === stB.firstCh?.i) {
    const noteA = C.extractions[stA.lastCh.id]?.movement?.note || '';
    if (MARITIME_NOTE_RE.test(noteA)) return true;
  }
  return false;
}

function hasSeaLOS(x0, y0, x1, y1) {
  const { w, h, grid } = seaNav;
  const dx = x1 - x0, dy = y1 - y0;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 0.45));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const gx = Math.floor(x0 + dx * t + 0.5);
    const gy = Math.floor(y0 + dy * t + 0.5);
    if (gx < 0 || gx >= w || gy < 0 || gy >= h || grid[gy * w + gx] !== 0) return false;
  }
  return true;
}

const SEA_DIRS = [
  [-1, 0, 1], [1, 0, 1], [0, -1, 1], [0, 1, 1],
  [-1, -1, 1.4142], [1, -1, 1.4142], [-1, 1, 1.4142], [1, 1, 1.4142]
];

function computeSeaRoutePath(placeA, placeB, a, b) {
  const key = `${placeA}|${placeB}`;
  if (seaRouteCache.has(key)) return seaRouteCache.get(key);

  const s = findNearestSeaCell(a.x, a.y, 5);
  const t = findNearestSeaCell(b.x, b.y, 5);
  if (!s || !t) { seaRouteCache.set(key, null); return null; }

  const { w, h, grid, coast } = seaNav;
  const n = w * h;
  const startIdx = s.gy * w + s.gx;
  const targetIdx = t.gy * w + t.gx;

  const gScore = new Float32Array(n);
  gScore.fill(1e9);
  const cameFrom = new Int32Array(n);
  cameFrom.fill(-1);
  const closed = new Uint8Array(n);

  const heapNode = new Int32Array(n);
  const heapF = new Float32Array(n);
  let heapLen = 0;

  const pushHeap = (idx, f) => {
    let i = heapLen++;
    heapNode[i] = idx;
    heapF[i] = f;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapF[p] <= heapF[i]) break;
      const tn = heapNode[p], tf = heapF[p];
      heapNode[p] = heapNode[i]; heapF[p] = heapF[i];
      heapNode[i] = tn; heapF[i] = tf;
      i = p;
    }
  };
  const popHeap = () => {
    const top = heapNode[0];
    heapLen--;
    if (heapLen > 0) {
      heapNode[0] = heapNode[heapLen];
      heapF[0] = heapF[heapLen];
      let i = 0;
      while (true) {
        const l = i * 2 + 1, r = l + 1;
        let sm = i;
        if (l < heapLen && heapF[l] < heapF[sm]) sm = l;
        if (r < heapLen && heapF[r] < heapF[sm]) sm = r;
        if (sm === i) break;
        const tn = heapNode[i], tf = heapF[i];
        heapNode[i] = heapNode[sm]; heapF[i] = heapF[sm];
        heapNode[sm] = tn; heapF[sm] = tf;
        i = sm;
      }
    }
    return top;
  };

  gScore[startIdx] = 0;
  pushHeap(startIdx, Math.hypot(t.gx - s.gx, t.gy - s.gy));

  let found = false;
  let iters = 0;
  while (heapLen > 0 && iters++ < 18000) {
    const cur = popHeap();
    if (cur === targetIdx) { found = true; break; }
    if (closed[cur]) continue;
    closed[cur] = 1;

    const ux = cur % w, uy = (cur - ux) / w;
    const gCur = gScore[cur];
    for (let d = 0; d < 8; d++) {
      const dx = SEA_DIRS[d][0], dy = SEA_DIRS[d][1];
      const nx = ux + dx, ny = uy + dy;
      if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
      const nIdx = ny * w + nx;
      if (closed[nIdx] || grid[nIdx] !== 0) continue;
      if (dx && dy && (grid[uy * w + nx] || grid[ny * w + ux])) continue;
      const ng = gCur + SEA_DIRS[d][2] + (coast[nIdx] ? 0.65 : 0);
      if (ng < gScore[nIdx]) {
        gScore[nIdx] = ng;
        cameFrom[nIdx] = cur;
        pushHeap(nIdx, ng + Math.hypot(nx - t.gx, ny - t.gy));
      }
    }
  }

  if (!found) { seaRouteCache.set(key, null); return null; }

  const rawCells = [];
  let c = targetIdx;
  while (c !== -1) {
    const cx = c % w, cy = (c - cx) / w;
    rawCells.push([cx, cy]);
    if (c === startIdx) break;
    c = cameFrom[c];
  }
  rawCells.reverse();

  // Simplification par ligne de vue maritime (string-pulling)
  const pulled = [rawCells[0]];
  let anchor = 0;
  while (anchor < rawCells.length - 1) {
    let bestJ = anchor + 1;
    for (let j = rawCells.length - 1; j > anchor + 1; j--) {
      if (hasSeaLOS(rawCells[anchor][0], rawCells[anchor][1], rawCells[j][0], rawCells[j][1])) {
        bestJ = j;
        break;
      }
    }
    pulled.push(rawCells[bestJ]);
    anchor = bestJ;
  }

  const pts = [[a.x, a.y]];
  for (let i = 0; i < pulled.length; i++) {
    const wx = (pulled[i][0] + 0.5) * SEA_CELL;
    const wy = (pulled[i][1] + 0.5) * SEA_CELL;
    const prev = pts[pts.length - 1];
    if (Math.hypot(wx - prev[0], wy - prev[1]) >= 14) pts.push([wx, wy]);
  }
  const last = pts[pts.length - 1];
  if (Math.hypot(b.x - last[0], b.y - last[1]) < 14 && pts.length > 1) {
    pts[pts.length - 1] = [b.x, b.y];
  } else {
    pts.push([b.x, b.y]);
  }

  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let k = 0; k < pts.length - 1; k++) {
    const p0 = pts[Math.max(0, k - 1)];
    const p1 = pts[k];
    const p2 = pts[k + 1];
    const p3 = pts[Math.min(pts.length - 1, k + 2)];
    const c1x = p1[0] + (p2[0] - p0[0]) / 8;
    const c1y = p1[1] + (p2[1] - p0[1]) / 8;
    const c2x = p2[0] - (p3[0] - p1[0]) / 8;
    const c2y = p2[1] - (p3[1] - p1[1]) / 8;
    d += `C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }

  seaRouteCache.set(key, d);
  return d;
}

/* ---------- Couche Parcours permanent du personnage ---------- */
function renderTrailLayer(refreshCache = true) {
  const layer = root.select('#layer-trail');
  const cid = getActiveTrailCharId();
  if (!cid) {
    layer.html('');
    lastRenderedTrailKey = null;
    if (refreshCache) refreshInvScaleNodes();
    return;
  }

  const stops = K.trails.get(cid);
  if (!stops || stops.length < 2) {
    layer.html('');
    lastRenderedTrailKey = null;
    if (refreshCache) refreshInvScaleNodes();
    return;
  }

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
    const stA = stops[i], stB = stops[i + 1];
    const a = C.places[stA.place];
    const b = C.places[stB.place];
    if (!a || !b || (a.x === b.x && a.y === b.y)) continue;
    const isSea = isMaritimeSegment(stA, stB, a, b);
    const d = (isSea && computeSeaRoutePath(stA.place, stB.place, a, b)) || segCurve(a, b, i);
    const seaCls = isSea ? ' is-sea' : '';
    const isRecent = i === n - 2;
    if (isRecent) {
      html += `<path class="trail-halo${seaCls}" stroke-width="7.5" d="${d}"/>`;
      html += `<path id="trail-recent-seg" class="trail-recent${seaCls}" d="${d}" marker-end="url(#${isSea ? 'arr-sea-recent' : 'arr-recent'})"/>`;
    } else {
      html += `<path class="trail-halo${seaCls}" stroke-width="5" d="${d}"/>`;
      html += `<path class="trail-hist${seaCls}" d="${d}" marker-end="url(#${isSea ? 'arr-sea' : 'arr-hist'})"/>`;
    }
  }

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
  if (refreshCache) refreshInvScaleNodes();

  const trailKey = `${state.i}:${cid}:${n}`;
  if (trailKey !== lastRenderedTrailKey && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    lastRenderedTrailKey = trailKey;
    const rec = layer.select('#trail-recent-seg').node();
    if (rec) {
      const L = rec.getTotalLength();
      d3.select(rec).attr('stroke-dasharray', `${L} ${L}`).attr('stroke-dashoffset', L)
        .transition().delay(140).duration(750).ease(d3.easeCubicOut).attr('stroke-dashoffset', 0)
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

  const placedLabelBoxes = [];
  const labelFits = (sx, sy, text, fontSize) => {
    const w = text.length * fontSize * 0.57 + 12;
    const h = fontSize + 6;
    const x0 = sx - w / 2, x1 = sx + w / 2, y0 = sy - h / 2, y1 = sy + h / 2;
    for (let i = 0; i < placedLabelBoxes.length; i++) {
      const b = placedLabelBoxes[i];
      if (x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]) return false;
    }
    placedLabelBoxes.push([x0, y0, x1, y1]);
    return true;
  };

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

    const pinned = [];
    const rest = [];
    for (let i = 0; i < points.length; i++) {
      const pt = points[i];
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

    const unattached = [];
    for (let i = 0; i < rest.length; i++) {
      const pt = rest[i];
      if (kScale < 3.4) {
        let host = null, bestD = attachRadius;
        for (let j = 0; j < pinned.length; j++) {
          const a = pinned[j];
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
  for (let i = 0; i < clusters.length; i++) {
    const cl = clusters[i];
    const r = Math.min(18, 12 + Math.log2(cl.items.length) * 2.3);
    const cls = `cluster inv-scale${cl.hasNow ? ' has-now' : ''}${cl.hasBattle ? ' has-battle' : ''}`;
    pHtml += `<g class="${cls}" data-cid="${cl.cid}" data-x="${cl.x.toFixed(1)}" data-y="${cl.y.toFixed(1)}" transform="translate(${cl.x.toFixed(1)},${cl.y.toFixed(1)}) scale(${inv})">
      <circle class="cluster-outer" r="${(r + 5).toFixed(1)}"/>
      <circle class="cluster-inner" r="${r.toFixed(1)}"/>
      <text class="cluster-txt" y="4.2" text-anchor="middle">${cl.items.length}</text>
    </g>`;
  }

  const labelVisibility = new Map();
  for (let i = 0; i < visibleMarkers.length; i++) {
    const m = visibleMarkers[i];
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

  // --- 2. Zones géographiques interactives ---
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
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      const screenR = z.p.r * kScale;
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

  // --- 4. Couche Position Actuelle du POV (animation CSS GPU légère sans boucle JS) ---
  const povLayer = root.select('#layer-pov');
  if (K.currentPovPlace && C.places[K.currentPovPlace]) {
    const p = C.places[K.currentPovPlace];
    const povText = (K.currentPovId ? chName(K.currentPovId) : C.chapters[state.i].label).toUpperCase();
    const locText = p.name;
    const bw = Math.max(122, Math.max(povText.length * 7.2, locText.length * 7.5) + 26);
    const bx = (-bw / 2).toFixed(1), bwf = bw.toFixed(1);

    povLayer.html(`<g class="inv-scale" data-x="${p.x}" data-y="${p.y}" transform="translate(${p.x},${p.y}) scale(${inv})">
      <circle class="pov-beacon-ring" r="14"/>
      <circle class="pov-beacon-core" r="6.5"/>
      <g class="pov-banner" transform="translate(0,-20)">
        <rect class="pov-banner-shadow" x="${bx}" y="-35.5" width="${bwf}" height="38" rx="7"/>
        <path d="M-7 0L0 8L7 0Z" fill="#e03131"/>
        <rect class="pov-banner-rect" x="${bx}" y="-38" width="${bwf}" height="38" rx="7"/>
        <text class="pov-banner-pov" y="-23" text-anchor="middle">${esc(povText)}</text>
        <text class="pov-banner-loc" y="-8" text-anchor="middle">${esc(locText)}</text>
      </g>
    </g>`);
  } else {
    povLayer.html('');
  }

  // Mettre à jour la densité des points d'étape du parcours et rafraîchir le cache .inv-scale une seule fois
  renderTrailLayer(false);
  refreshInvScaleNodes();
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

/* ---------- Rendu des onglets du panneau latéral (avec chargement paresseux) ---------- */
const bookLine = ch => { const b = C.books[ch.book]; return `Livre ${ch.book} · ${b.title}`; };
const chBtn = ch => `<button class="ch-link" data-goto="${ch.i}" title="Aller à ${esc(ch.label)}">${esc(ch.label)}</button>`;
const factLi = (f, cur) => `<li title="${esc(f.quote ? '« ' + f.quote + ' »' : '')}"><span class="tag ${esc(f.type)}">${esc(f.type)}</span>${esc(f.text)} ${f.ch.id !== cur.id ? chBtn(f.ch) : ''}</li>`;

function renderChap(ch, e) {
  const chBattles = e ? K.battles.filter(b => b.ch.id === ch.id) : [];
  const mainPlace = K.currentPovPlace && C.places[K.currentPovPlace] ? C.places[K.currentPovPlace] : null;
  let h = `<div class="chap-header">
    <p class="where">${esc(bookLine(ch))} · ${esc(C.books[ch.book].source)}</p>
    <h2>${esc(ch.label)}</h2>`;
  if (e) {
    const omensCount = state.omens && e.omens?.length ? e.omens.length : 0;
    h += `<div class="chap-meta">
      ${mainPlace ? `<button class="badge kind" style="cursor:pointer" data-inspect-place="${esc(K.currentPovPlace)}">⚑ ${esc(mainPlace.name)}</button>` : ''}
      ${chBattles.length ? `<span class="badge battle">⚔ ${chBattles.length} affrontement${chBattles.length > 1 ? 's' : ''}</span>` : ''}
      ${omensCount ? `<span class="badge">✧ ${omensCount} présage${omensCount > 1 ? 's' : ''}</span>` : ''}
    </div>`;
  }
  h += `</div><div class="ornament" aria-hidden="true"><span>❖</span></div>`;
  if (!e) {
    h += `<p class="empty">Ce chapitre n'est pas encore analysé.</p>`;
    if (K.last) h += `<p>La carte et les chroniques montrent ce qu'on sait jusqu'à <b>${esc(K.last.label)}</b> (livre ${K.last.book}), sans rien au-delà.</p>`;
    return h;
  }
  h += `<p class="lead">${esc(e.summary_short)}</p><p class="chap-body">${esc(e.summary)}</p>`;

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

  const rad = isTrueZone(p) ? p.r : 26;
  const insidePlaces = [...K.places.keys()].filter(oid => {
    if (oid === pid) return false;
    const op = C.places[oid];
    if (!op) return false;
    return Math.hypot(op.x - p.x, op.y - p.y) <= rad;
  });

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

  const mentionsRev = [...kp.mentions].reverse();
  h += `<h3>Ce que le récit en dit <small>${mentionsRev.length} mention${mentionsRev.length > 1 ? 's' : ''}</small></h3>`;
  h += mentionsRev.slice(0, 60).map(m =>
    `<div class="mention-item">
      <div class="m-head">
        <span><span class="tag">${esc(m.role)}</span> <b>${esc(m.name)}</b></span>
        ${chBtn(m.ch)}
      </div>
      ${m.note ? `<p style="margin:2px 0 4px">${esc(m.note)}</p>` : ''}
      ${m.quote ? `<q>${esc(m.quote)}</q>` : ''}
    </div>`
  ).join('');

  const visitors = [...kp.visitors].map(id => K.chars.get(id)).filter(Boolean);
  if (visitors.length) {
    h += `<h3>Personnages passés ici <small>${visitors.length}</small></h3>
      <div class="chips">${visitors.map(c => `<button class="chip" data-char="${esc(c.id)}">${esc(c.name)}</button>`).join('')}</div>`;
  }

  if (insidePlaces.length) {
    h += `<h3>${isTrueZone(p) ? 'Lieux dans cette zone' : 'Lieux à proximité / intérieurs'} <small>${insidePlaces.length}</small></h3>
      <div class="chips">${insidePlaces.map(oid =>
        `<button class="chip" data-inspect-place="${esc(oid)}">${esc(C.places[oid].name)} <small>${esc(KIND_LABELS[C.places[oid].kind] || '')}</small></button>`
      ).join('')}</div>`;
  }

  return h;
}

function renderCharBody(c, ch) {
  const dth = K.deaths?.get(c.id);
  const deadLine = dth ? `<p class="aka kin-deadline">${dth.certain ? '† Mort' : '† Mort annoncée, non confirmée'} : ${esc(dth.text || '')} ${chBtn(dth.ch)}</p>` : '';
  const aka = [...c.names].filter(n => n !== c.name);
  const stops = K.trails.get(c.id) || [];
  const activeTrail = getActiveTrailCharId();
  const isTracked = activeTrail === c.id && state.showRoute;
  const inf = state.inf && c.inf.length ? `<div class="note inf" style="margin:8px 12px">${c.inf.map(r => esc(r.text)).join('<br>')}</div>` : '';
  const lastStop = stops[stops.length - 1];

  return `${deadLine}<div class="card-actions">
      ${stops.length >= 1 ? `<button class="btn small ${isTracked ? 'active-route' : 'primary'}" data-track="${esc(c.id)}">${isTracked ? 'Parcours affiché ✓' : `Tracer le parcours (${stops.length} étape${stops.length > 1 ? 's' : ''})`}</button>` : ''}
      ${lastStop ? `<button class="btn small" data-inspect-place="${esc(lastStop.place)}">Dernier lieu : ${esc(C.places[lastStop.place]?.name || '')}</button>` : ''}
    </div>
    ${aka.length ? `<p class="aka">Aussi connu sous : ${esc(aka.join(', '))}</p>` : ''}
    ${c.facts.length ? `<ul>${c.facts.map(f => factLi(f, ch)).join('')}</ul>` : `<p class="aka empty">Seulement mentionné : ${esc(c.role)}.</p>`}
    ${inf}`;
}

function renderPersGroups(ch, e) {
  const q = (state.q || '').trim().toLowerCase();
  const all = [];
  for (const c of K.chars.values()) {
    if (!q) {
      all.push(c);
    } else {
      let match = c.name.toLowerCase().includes(q);
      if (!match) {
        for (const n of c.names) {
          if (n.toLowerCase().includes(q)) { match = true; break; }
        }
      }
      if (match) all.push(c);
    }
  }

  const here = new Set(e ? e.characters.map(c => canon(c.id)) : []);
  const pres = new Set(e ? e.characters.filter(c => c.present).map(c => canon(c.id)) : []);

  const cardShell = c => {
    const stopsLen = K.trails.get(c.id)?.length || 0;
    const isOpen = state.focusChar === c.id || state.openChars.has(c.id);
    const dead = K.deaths?.get(c.id);
    const povTag = c.isPov ? '<span class="pov-star" title="Personnage POV">★</span>' : '';
    const deadTag = dead ? `<span class="dead-mark" title="${dead.certain ? 'Décédé' : 'Mort annoncée'}">${dead.certain ? '†' : '†?'}</span>` : '';
    return `<details class="card" data-id="${esc(c.id)}" data-char-card="${esc(c.id)}" ${isOpen ? 'open data-loaded="1"' : ''}>
      <summary>${povTag}<b>${esc(c.name)}</b>${deadTag}<span class="meta-r">${stopsLen > 1 ? `${stopsLen} ét. · ` : ''}depuis ${esc(c.first.label)}</span></summary>
      ${isOpen ? renderCharBody(c, ch) : ''}
    </details>`;
  };

  const grp = (t, list, limit = 0) => {
    const shown = limit > 0 && list.length > limit ? list.slice(0, limit) : list;
    const extra = list.length - shown.length;
    return `<h3>${t} <small>${list.length}</small></h3>`
      + (shown.map(cardShell).join('') || '<p class="empty">Aucun.</p>')
      + (extra > 0 ? `<button class="btn small load-more-btn" data-more-chars="1">Afficher les ${extra} autres personnages</button>` : '');
  };

  const earlier = all.filter(c => !here.has(c.id));
  const earlierLimit = (!q && !state.showAllChars && !state.focusChar) ? 100 : 0;

  return grp('Présents dans ce chapitre', all.filter(c => pres.has(c.id)))
    + grp('Mentionnés dans ce chapitre', all.filter(c => here.has(c.id) && !pres.has(c.id)))
    + grp('Rencontrés plus tôt', earlier, earlierLimit);
}

function renderPers(ch, e) {
  return `<input class="search" id="q" type="search" placeholder="Chercher un personnage…" value="${esc(state.q || '')}" aria-label="Chercher un personnage">`
    + `<div id="persGroups">${renderPersGroups(ch, e)}</div>`;
}

function renderHouseBody(k, ch) {
  const seatBtn = k.seat && C.places[k.seat]
    ? `<p class="aka">Siège : <button class="ch-link" data-inspect-place="${esc(k.seat)}">${esc(C.places[k.seat].name)}</button></p>` : '';
  const regs = k.regions.length
    ? `<p class="aka">Tient : ${k.regions.map(r => `<button class="ch-link" data-inspect-region="${esc(r)}">${esc(regName(r))}</button>`).join(' ')}</p>` : '';
  const fam = computeFamilies().find(f => f.house === k.id);
  const treeBtn = fam ? `<p><button class="btn small" data-tree="${esc(fam.key)}">Voir l'arbre généalogique (${fam.core.size})</button></p>` : '';
  return `${seatBtn}${regs}${treeBtn}
    <ul>${k.facts.map(f => `<li title="${esc('« ' + f.quote + ' »')}">${esc(f.fact)} ${f.ch.id !== ch.id ? chBtn(f.ch) : ''}</li>`).join('')}</ul>`;
}

function renderMais() {
  const king = K.control.get('royaume');
  let h = `<h3>Le Trône de Fer</h3>`
    + (king ? `<p>${houseShieldHtml(king.house)} ${esc(king.text)} ${chBtn(king.ch)}</p>` : '<p class="empty">Rien encore établi.</p>');
  h += renderTreesSection();
  h += `<h3>Maisons connues <small>${K.houses.size}</small></h3>`;
  h += [...K.houses.values()].map(k => {
    const cfg = houseCfg(k.id);
    return `<details class="card" data-house-card="${esc(k.id)}">
      <summary>${houseShieldHtml(k.id)}<b>${esc(cfg.name)}</b><span class="meta-r">depuis ${esc(k.first.label)}</span></summary>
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

  const total = K.events.length;
  if (!total) return h + '<p class="empty">Rien encore.</p>';

  const limit = state.showAllEvents ? total : Math.min(total, 180);
  const items = [];
  for (let idx = total - 1; idx >= total - limit; idx--) {
    const f = K.events[idx];
    items.push(`<li class="${f.ch.id === ch.id ? 'now' : ''}${f.isBattle ? ' is-battle' : ''}">
      <span class="when">${chBtn(f.ch)}</span>
      <span title="${esc(f.quote ? '« ' + f.quote + ' »' : '')}">
        ${f.isBattle ? '<span class="tag bataille">⚔ bataille</span>' : ''}
        <b>${esc(chName(f.subject))}</b> : ${esc(f.text)}
        ${f.placeId && C.places[f.placeId] ? ` <button class="ch-link" data-inspect-place="${esc(f.placeId)}">${esc(C.places[f.placeId].name)}</button>` : ''}
      </span>
    </li>`);
  }
  const extra = total - limit;
  return h + `<ul class="tl">${items.join('')}</ul>`
    + (extra > 0 ? `<button class="btn small load-more-btn" data-more-evts="1">Afficher les ${extra} événements plus anciens</button>` : '');
}

/* ---------- Arbres généalogiques (uniquement les liens établis jusqu'au chapitre choisi) ---------- */
const KIN_W = 156, KIN_H = 44, KIN_GAP = 22, KIN_COUPLE = 14, KIN_ROW = 104;

function houseOfId(id) {
  const parts = id.split('-');
  for (let n = 1; n <= 2 && n < parts.length; n++) {
    const h = parts.slice(-n).join('-');
    if (C.houses[h] || K.houses.has(h)) return h;
  }
  return null;
}

function kinGraph() {
  if (K._kin) return K._kin;
  const links = [], seen = new Set();
  for (const l of K.kin) {
    const a = canon(l.a), b = canon(l.b);
    if (a === b) continue;
    const key = l.rel === 'parent' ? `parent|${a}|${b}` : [l.rel, ...[a, b].sort()].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    links.push({ ...l, a, b });
  }
  const parents = new Map(), spouses = new Map(), sibs = new Map();
  const push = (m, k, v) => { if (!m.has(k)) m.set(k, new Set()); m.get(k).add(v); };
  for (const l of links) {
    if (l.rel === 'parent') push(parents, l.b, l.a);
    else if (l.rel === 'fratrie') { push(sibs, l.a, l.b); push(sibs, l.b, l.a); }
    else { push(spouses, l.a, l.b); push(spouses, l.b, l.a); }
  }
  // maison de chacun : nom, sinon parent, sinon frère ou sœur, sinon conjoint
  const people = new Set(links.flatMap(l => [l.a, l.b]));
  const house = new Map();
  for (const p of people) { const h = houseOfId(p); if (h) house.set(p, h); }
  for (const src of [parents, sibs, spouses]) {
    for (let it = 0; it < 4; it++) for (const p of people) {
      if (house.has(p)) continue;
      const h = [...(src.get(p) || [])].map(q => house.get(q)).find(Boolean);
      if (h) house.set(p, h);
    }
  }
  K._kin = { links, parents, spouses, sibs, people, house };
  return K._kin;
}

function computeFamilies() {
  if (K._families) return K._families;
  const G = kinGraph();
  const byHouse = new Map();
  for (const p of G.people) {
    const h = G.house.get(p) || `~${p}`;
    if (!byHouse.has(h)) byHouse.set(h, new Set());
    byHouse.get(h).add(p);
  }
  // personnes sans maison : regroupées par composante connexe
  const loose = [...byHouse.keys()].filter(k => k.startsWith('~'));
  const up = new Map(loose.map(k => [k, k]));
  const find = x => { while (up.get(x) !== x) x = up.get(x); return x; };
  for (const l of G.links) {
    const ha = G.house.get(l.a) ? null : `~${l.a}`, hb = G.house.get(l.b) ? null : `~${l.b}`;
    if (ha && hb) up.set(find(ha), find(hb));
  }
  for (const k of loose) {
    const r = find(k);
    if (r !== k) { for (const p of byHouse.get(k)) byHouse.get(r).add(p); byHouse.delete(k); }
  }
  const fams = [];
  for (const [h, core] of byHouse) {
    const members = new Set(core);
    for (const p of core) for (const s of G.spouses.get(p) || []) members.add(s);
    const links = G.links.filter(l => members.has(l.a) && members.has(l.b)
      && (core.has(l.a) || core.has(l.b)) && !(l.rel === 'parent' && !core.has(l.b) && !core.has(l.a)));
    if (members.size < 2 || !links.length) continue;
    const isHouse = !h.startsWith('~');
    const hub = [...core].sort((a, b) => nameScore(K.chars.get(b)?.name) - nameScore(K.chars.get(a)?.name))[0];
    fams.push({
      key: isHouse ? h : hub, house: isHouse ? h : null,
      label: isHouse ? 'Famille ' + (C.houses[h]?.name ? C.houses[h].name.replace(/^Maison /, '') : h.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join('-')) : `Famille de ${chName(hub)}`,
      core, members, links, newHere: links.filter(l => l.ch.i === state.i).length
    });
  }
  fams.sort((a, b) => b.core.size - a.core.size);
  K._families = fams;
  return fams;
}

function layoutFamily(fam) {
  const core = fam.core;
  const parents = new Map(), meta = new Map(), sib = [], spouseLinks = [];
  const P = id => { if (!parents.has(id)) parents.set(id, new Set()); return parents.get(id); };
  for (const l of fam.links) {
    if (l.rel === 'parent') { P(l.b).add(l.a); meta.set(`${l.a}>${l.b}`, l); }
    else if (l.rel === 'fratrie') sib.push(l);
    else spouseLinks.push(l);
  }
  // fratries : mêmes parents (sauf demi) ; sans parent connu, un parent invisible les regroupe
  const su = new Map(), sf = x => { while (su.get(x) !== x) x = su.get(x); return x; };
  for (const l of sib) { for (const x of [l.a, l.b]) if (!su.has(x)) su.set(x, x); if (l.note !== 'demi') su.set(sf(l.a), sf(l.b)); }
  const groups = new Map();
  for (const x of su.keys()) { const r = sf(x); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(x); }
  const phantoms = new Set();
  for (const [r, grp] of groups) {
    if (grp.length < 2) continue;
    const shared = new Set(); grp.forEach(x => (parents.get(x) || []).forEach(p => shared.add(p)));
    if (!shared.size) { const ph = `∅${r}`; phantoms.add(ph); shared.add(ph); }
    grp.forEach(x => shared.forEach(p => P(x).add(p)));
  }
  for (const l of sib) {
    if (l.note !== 'demi') continue;
    const pa = parents.get(l.a), pb = parents.get(l.b);
    if (!(pa?.size) && pb?.size === 1) P(l.a).add([...pb][0]);
    else if (!(pb?.size) && pa?.size === 1) P(l.b).add([...pa][0]);
  }
  // enfant légitime dont un seul parent est connu : on le place sous le couple de ce parent (conjoint unique)
  const conj = new Map();
  for (const l of spouseLinks) if (l.rel === 'conjoint' && !l.rumeur) { (conj.get(l.a) || conj.set(l.a, []).get(l.a)).push(l.b); (conj.get(l.b) || conj.set(l.b, []).get(l.b)).push(l.a); }
  for (const [c, ps] of parents) {
    if (ps.size !== 1) continue;
    const p = [...ps][0], m = meta.get(`${p}>${c}`);
    if (m && (m.rumeur || /b[âa]tard/i.test(m.note || ''))) continue;
    if (conj.get(p)?.length === 1) ps.add(conj.get(p)[0]);
  }
  // nœuds : chaque membre de la maison une fois ; un conjoint d'une autre maison est dessiné à côté de CHAQUE partenaire
  const nodes = new Map();                     // instance -> personne
  const isCore = p => core.has(p) || phantoms.has(p);
  for (const p of core) nodes.set(p, p);
  for (const p of phantoms) nodes.set(p, p);
  const inst = (person, partner) => { const k = `${person}@${partner}`; nodes.set(k, person); return k; };
  const uu = new Map(), uf = x => { if (!uu.has(x)) uu.set(x, x); while (uu.get(x) !== x) x = uu.get(x); return x; };
  for (const n of nodes.keys()) uf(n);
  const coreSpouseCount = new Map();
  for (const l of spouseLinks) if (l.rel === 'conjoint' && core.has(l.a) && core.has(l.b)) for (const x of [l.a, l.b]) coreSpouseCount.set(x, (coreSpouseCount.get(x) || 0) + 1);
  const couples = [];
  for (const l of spouseLinks) {
    if (core.has(l.a) && core.has(l.b)) {
      if (l.rel === 'conjoint' && (coreSpouseCount.get(l.a) || 0) <= 1 && (coreSpouseCount.get(l.b) || 0) <= 1) uu.set(uf(l.a), uf(l.b));
      couples.push({ x: l.a, y: l.b, l });
    } else {
      const c = core.has(l.a) ? l.a : l.b, g = c === l.a ? l.b : l.a;
      const k = inst(g, c); uu.set(uf(k), uf(c));
      couples.push({ x: c, y: k, l });
    }
  }
  // parent d'une autre maison sans lien de couple : posé à côté du parent de la maison
  const instOfParent = (q, child) => {
    if (nodes.has(q) && nodes.get(q) === q) return q;
    const coreParent = [...(parents.get(child) || [])].find(p => core.has(p));
    if (coreParent) { const k = `${q}@${coreParent}`; if (!nodes.has(k)) { nodes.set(k, q); uu.set(uf(k), uf(coreParent)); } return k; }
    const k = `${q}@${child}`; if (!nodes.has(k)) { nodes.set(k, q); uf(k); } return k;
  };
  const kidParents = new Map();
  for (const [c, ps] of parents) if (isCore(c)) kidParents.set(c, [...ps].map(q => instOfParent(q, c)));
  const units = new Map();
  for (const n of nodes.keys()) { const r = uf(n); if (!units.has(r)) units.set(r, { id: r, members: [], kids: [], parentUnit: null }); units.get(r).members.push(n); }
  const unitOf = n => units.get(uf(n));
  for (const u of units.values()) {
    const blood = u.members.filter(m => isCore(m) && kidParents.get(m)?.length)[0];
    if (!blood) continue;
    const pu = unitOf(kidParents.get(blood).find(i => isCore(nodes.get(i))) || kidParents.get(blood)[0]);
    if (pu && pu !== u) { u.parentUnit = pu; u.blood = blood; pu.kids.push(u); }
  }
  for (const u of units.values()) { let p = u.parentUnit, g = 0; while (p && g++ < 60) { if (p === u) { u.parentUnit.kids = u.parentUnit.kids.filter(k => k !== u); u.parentUnit = null; break; } p = p.parentUnit; } }
  const W = n => (phantoms.has(n) ? 0 : KIN_W);
  const ownW = u => u.members.reduce((s, m) => s + W(m), 0) + Math.max(0, u.members.filter(m => !phantoms.has(m)).length - 1) * KIN_COUPLE;
  const first = u => Math.min(...u.members.map(m => K.chars.get(nodes.get(m))?.first?.i ?? 1e9));
  const width = u => (u._w ??= Math.max(ownW(u), u.kids.sort((a, b) => first(a) - first(b)).reduce((s, k) => s + width(k), 0) + Math.max(0, u.kids.length - 1) * KIN_GAP));
  const X = new Map(), D = new Map();
  let maxDepth = 0;
  const place = (u, left, depth) => {
    maxDepth = Math.max(maxDepth, depth);
    const w = width(u);
    let cx = left;
    for (const k of u.kids) { place(k, cx, depth + 1); cx += width(k) + KIN_GAP; }
    // membre de sang au centre-gauche, ses conjoints à droite
    const ms = [...u.members].sort((a, b) => (a === u.blood ? -1 : b === u.blood ? 1 : (isCore(b) ? 1 : 0) - (isCore(a) ? 1 : 0)));
    let x = left + (w - ownW(u)) / 2;
    for (const m of ms) { X.set(m, x + W(m) / 2); D.set(m, depth); x += W(m) + (phantoms.has(m) ? 0 : KIN_COUPLE); }
  };
  const roots = [...units.values()].filter(u => !u.parentUnit).sort((a, b) => width(b) - width(a));
  let left = 30;
  for (const r of roots) { place(r, left, 0); left += width(r) + KIN_GAP * 2; }
  return { units, nodes, kidParents, meta, couples, phantoms, X, D, width: left, height: 60 + (maxDepth + 1) * KIN_ROW };
}

function renderTreeSvg(fam) {
  const L = layoutFamily(fam), now = state.i;
  const Y = n => 30 + L.D.get(n) * KIN_ROW;
  const deaths = K.deaths || new Map();
  let edges = '', nodes = '';
  for (const { x, y, l } of L.couples) {
    if (!L.X.has(x) || !L.X.has(y)) continue;
    if (L.D.get(x) !== L.D.get(y) || Math.abs(L.X.get(x) - L.X.get(y)) > KIN_W * 3) continue;
    const [a, b] = L.X.get(x) < L.X.get(y) ? [x, y] : [y, x];
    const cls = `kin-couple${l.rel === 'fiance' ? ' fiance' : ''}${l.rumeur ? ' rumeur' : ''}${l.ch.i === now ? ' fresh' : ''}`;
    const yy = Y(a) + KIN_H / 2;
    edges += `<path class="${cls}" d="M${L.X.get(a) + KIN_W / 2},${yy}${Y(a) === Y(b) ? `H${L.X.get(b) - KIN_W / 2}` : `L${L.X.get(b)},${Y(b)}`}"><title>${esc(l.text || '')} (${esc(l.ch.label)})${l.rumeur ? ' · rumeur' : ''}</title></path>`;
  }
  for (const u of L.units.values()) {
    for (const k of u.kids) {
      const b = k.blood, ps = (L.kidParents.get(b) || []).filter(i => L.X.has(i) && L.units.get([...L.units.keys()].find(r => L.units.get(r).members.includes(i))) === u);
      const vis = ps.filter(i => !L.phantoms.has(L.nodes.get(i)));
      const busY = Y(b) - 26;
      if (vis.length) {
        const sx = vis.reduce((s, i) => s + L.X.get(i), 0) / vis.length;
        const sy = Y(vis[0]) + (vis.length > 1 ? KIN_H / 2 : KIN_H);
        edges += `<path class="kin-stem" d="M${sx},${sy}V${busY}H${L.X.get(b)}"/>`;
      } else if (ps.length) {
        const sx = L.X.get(ps[0]);
        edges += `<path class="kin-stem" d="M${sx},${busY}H${L.X.get(b)}"/>`;
      }
      const ms = [...(parents_of(L, b))].map(p => L.meta.get(`${p}>${b}`)).filter(Boolean);
      const dashed = ms.some(m => m.rumeur || /b[âa]tard/i.test(m.note || ''));
      const fresh = ms.some(m => m.ch.i === now);
      const tip = ms.map(m => `${m.text || ''} (${m.ch.label})${m.rumeur ? ' · rumeur' : ''}`).join('\n') || 'Frères et sœurs';
      edges += `<path class="kin-child${dashed ? ' rumeur' : ''}${fresh ? ' fresh' : ''}" d="M${L.X.get(b)},${busY}V${Y(b)}"><title>${esc(tip)}</title></path>`;
    }
  }
  for (const [n, id] of L.nodes) {
    if (L.phantoms.has(id) || !L.X.has(n)) continue;
    const c = K.chars.get(id);
    const h = kinGraph().house.get(id);
    const col = h ? houseCfg(h).color : '#8b7355';
    const name = c?.name || id;
    const short = name.length > 22 ? name.slice(0, 21) + '…' : name;
    const fresh = fam.links.some(l => (l.a === id || l.b === id) && l.ch.i === now);
    const guest = !fam.core.has(id);
    const dead = deaths.get(id);
    const sub = dead ? `${dead.certain ? '†' : '† ?'} ${dead.ch.label}` : guest && h ? houseCfg(h).name : c ? 'depuis ' + c.first.label : '';
    const tipDead = dead ? ` · ${dead.certain ? 'mort' : 'mort annoncée, non confirmée'} (${dead.ch.label}) : ${dead.text || ''}` : '';
    nodes += `<g class="kin-node${fresh ? ' fresh' : ''}${c?.isPov ? ' pov' : ''}${guest ? ' guest' : ''}${dead ? (dead.certain ? ' dead' : ' dead-unsure') : ''}${dead && dead.ch.i === now ? ' died-now' : ''}" data-kin-char="${esc(id)}" transform="translate(${L.X.get(n) - KIN_W / 2},${Y(n)})">
      <title>${esc(name)}${c ? ` · depuis ${esc(c.first.label)}` : ''}${guest && h ? ` · ${esc(houseCfg(h).name)}` : ''}${esc(tipDead)}</title>
      <rect width="${KIN_W}" height="${KIN_H}" rx="7"/>
      <rect class="kin-band" width="6" height="${KIN_H}" rx="3" fill="${esc(col)}"/>
      <text x="14" y="19" class="kin-name">${esc(short)}</text>
      <text x="14" y="34" class="kin-sub">${esc(sub)}</text>
    </g>`;
  }
  return `<svg class="kin-svg"><g class="kin-zoom">${edges}${nodes}</g></svg>`;
}
const parents_of = (L, b) => (L.kidParents.get(b) || []).map(i => L.nodes.get(i));

function openTree(key) {
  const fam = computeFamilies().find(f => f.key === key);
  if (!fam) return;
  state.treeKey = key;
  let ov = $('#treeOverlay');
  if (!ov) {
    ov = document.createElement('div');
    ov.id = 'treeOverlay';
    ov.className = 'kin-overlay';
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-modal', 'true');
    (matchMedia('(max-width: 760px)').matches ? document.body : $('.mapwrap')).appendChild(ov);
    document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && state.treeKey) closeTree(); });
    ov.addEventListener('click', ev => {
      if (ev.target.closest('[data-kin-close]')) { closeTree(); return; }
      const fam2 = ev.target.closest('[data-tree]');
      if (fam2) { openTree(fam2.dataset.tree); return; }
      const n = ev.target.closest('[data-kin-char]');
      if (n) { state.focusChar = n.dataset.kinChar; state.tab = 'pers'; renderPane(); }
    });
  }
  const wantParent = matchMedia('(max-width: 760px)').matches ? document.body : $('.mapwrap');
  if (ov.parentNode !== wantParent) wantParent.appendChild(ov);
  const fams = computeFamilies();
  const ch = C.chapters[state.i];
  ov.innerHTML = `<div class="kin-head">
      <div><h2>${houseShieldHtml(fam.house || '_default')} ${esc(fam.label)}</h2>
      <p>${fam.core.size} membres${fam.members.size > fam.core.size ? ` et ${fam.members.size - fam.core.size} conjoint(s)` : ''} · ce qu'on sait à ${esc(ch.label)} (livre ${ch.book})${fam.newHere ? ` · <b>${fam.newHere} lien(s) appris dans ce chapitre</b>` : ''}</p></div>
      <select class="kin-pick" aria-label="Choisir une famille">${fams.slice(0, 80).map(f => `<option value="${esc(f.key)}" ${f.key === key ? 'selected' : ''}>${esc(f.label)} (${f.core.size})</option>`).join('')}</select>
      <button class="btn" data-kin-close aria-label="Fermer l'arbre">Fermer</button>
    </div>
    <div class="kin-legend"><span><i class="lg-parent"></i>parent</span><span><i class="lg-couple"></i>marié</span><span><i class="lg-fiance"></i>promis</span><span><i class="lg-rumeur"></i>bâtard ou rumeur</span><span><i class="lg-fresh"></i>appris dans ce chapitre</span><span><b class="lg-dead">†</b>mort (chapitre)</span><span><b class="lg-dead">† ?</b>mort annoncée, non confirmée</span></div>
    <div class="kin-stage">${renderTreeSvg(fam)}</div>`;
  ov.querySelector('.kin-pick').onchange = ev => openTree(ev.target.value);
  ov.hidden = false;
  syncSeaAnim();
  const svg = d3.select(ov.querySelector('.kin-svg'));
  const stage = ov.querySelector('.kin-stage');
  svg.attr('width', stage.clientWidth).attr('height', stage.clientHeight).attr('viewBox', null);
  const g = svg.select('.kin-zoom');
  const zb = d3.zoom().scaleExtent([0.2, 2.5]).on('zoom', ev => g.attr('transform', ev.transform));
  svg.call(zb);
  const bb = g.node().getBBox();
  const fitK = Math.min(1.1, (stage.clientWidth - 40) / bb.width, (stage.clientHeight - 40) / bb.height);
  const k = matchMedia('(max-width: 760px)').matches ? Math.max(fitK, 0.62) : fitK;
  svg.call(zb.transform, d3.zoomIdentity.translate((stage.clientWidth - bb.width * k) / 2 - bb.x * k, 20 - bb.y * k).scale(k));
}

function closeTree() {
  state.treeKey = null;
  const ov = $('#treeOverlay');
  if (ov) ov.hidden = true;
  syncSeaAnim();
}

function renderTreesSection() {
  const fams = computeFamilies();
  if (!fams.length) return `<h3>Arbres généalogiques</h3><p class="empty">Aucun lien de parenté établi jusqu'ici.</p>`;
  const top = fams.filter(f => f.house || f.core.size >= 3).slice(0, 30);
  const rest = fams.length - top.length;
  return `<h3>Arbres généalogiques <small>${fams.length}</small></h3>
    <div class="chips">${top.map(f => `<button class="chip${f.newHere ? ' kin-new' : ''}" data-tree="${esc(f.key)}">${houseShieldHtml(f.house || '_default')} ${esc(f.label)} <small>${f.core.size}</small></button>`).join('')}</div>
    ${rest > 0 ? `<p class="aka">${rest} autres petites familles accessibles depuis l'arbre.</p>` : ''}`;
}

let searchDebounce = 0;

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
      if (searchDebounce) clearTimeout(searchDebounce);
      searchDebounce = setTimeout(() => {
        searchDebounce = 0;
        const box = $('#persGroups');
        if (box) box.innerHTML = renderPersGroups(C.chapters[state.i], C.extractions[C.chapters[state.i].id]);
      }, 85);
    };
  }
  if (state.focusChar) {
    state.openChars.add(state.focusChar);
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
  const bookChaps = C.chapters.filter(c => c.book === ch.book);
  const shortBook = matchMedia('(max-width: 760px)').matches;
  $('#book').innerHTML = books.map(b => `<option value="${b}" ${b === ch.book ? 'selected' : ''}>${shortBook ? `L${b}` : `${b}. ${esc(C.books[b].title)}`}</option>`).join('');
  $('#chap').innerHTML = bookChaps.map(c =>
    `<option value="${c.i}" ${c.i === ch.i ? 'selected' : ''} ${locked(c) ? 'disabled' : ''}>${shortBook ? '' : `${c.n}. `}${esc(c.label)}${C.extractions[c.id] ? '' : ' (non analysé)'}${locked(c) ? ' 🔒' : ''}</option>`
  ).join('');
  $('#prev').disabled = state.i === 0;
  $('#next').disabled = state.i >= C.chapters.length - 1 || locked(C.chapters[state.i + 1]);

  const posInBook = Math.max(0, bookChaps.findIndex(c => c.i === ch.i));
  const pct = bookChaps.length > 1 ? ((posInBook + 1) / bookChaps.length) * 100 : 100;
  const prog = $('#chapProgressFill');
  if (prog) prog.style.width = pct.toFixed(1) + '%';

  const badge = $('#lockBadge');
  if (state.max !== null && C.chapters[state.max]) {
    badge.textContent = `🔒 Jusqu'à ${C.chapters[state.max].label}`;
    badge.hidden = false;
  } else {
    badge.hidden = true;
  }

  const lockBtn = $('#lockHereBtn');
  if (lockBtn) {
    const isHere = state.max === state.i;
    lockBtn.classList.toggle('is-locked', isHere);
    lockBtn.setAttribute('aria-pressed', isHere);
    const lbl = lockBtn.querySelector('span');
    if (lbl) lbl.textContent = isHere ? 'Déverrouiller' : 'Verrouiller ici';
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
  const optAnim = $('#optAnim');
  if (optAnim) optAnim.checked = state.animMap;
  $('#trackerBar').style.opacity = state.showRoute ? '1' : '.48';
}

function go(i, fly = true) {
  i = Math.max(0, Math.min(C.chapters.length - 1, i));
  if (locked(C.chapters[i])) i = state.max;
  state.i = i;
  state.showAllEvents = false;
  K = know(i);
  const id = C.chapters[i].id;
  if (location.hash.slice(1) !== id) history.replaceState(null, '', '#' + id);
  store.set('last', i);
  fillSelectors();
  paintMap();
  renderPane();
  if (state.treeKey) {
    if (computeFamilies().some(f => f.key === state.treeKey)) openTree(state.treeKey); else closeTree();
  }
  if (fly) focusChapter();
}

function init() {
  precompileExtractions();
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

  $('#posBadge').onclick = () => {
    if (K.currentPovPlace) {
      flyTo([K.currentPovPlace], 2.1);
      openPlaceInspector(K.currentPovPlace);
    }
  };

  const setLayer = (key, val, repaintAll = false) => {
    state[key] = val;
    store.set(key, val);
    syncLayerButtons();
    if (repaintAll) paintMap();
    else renderDynamicMarkers();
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
  const optAnim = $('#optAnim');
  if (optAnim) {
    optAnim.onchange = ev => {
      state.animMap = ev.target.checked;
      store.set('animMap', state.animMap);
      syncSeaAnim();
    };
  }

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

  const pane = $('#pane');

  // Hydratation paresseuse du contenu d'une fiche personnage ou maison dès son ouverture (<details> toggle en capture)
  pane.addEventListener('toggle', ev => {
    const det = ev.target;
    if (!det.matches) return;
    if (det.matches('details[data-char-card]')) {
      const cid = det.dataset.charCard;
      if (det.open) {
        state.openChars.add(cid);
        if (!det.dataset.loaded) {
          const c = K.chars.get(cid);
          if (c) det.insertAdjacentHTML('beforeend', renderCharBody(c, C.chapters[state.i]));
          det.dataset.loaded = '1';
        }
      } else {
        state.openChars.delete(cid);
      }
    } else if (det.matches('details[data-house-card]')) {
      if (det.open && !det.dataset.loaded) {
        const hk = K.houses.get(det.dataset.houseCard);
        if (hk) det.insertAdjacentHTML('beforeend', renderHouseBody(hk, C.chapters[state.i]));
        det.dataset.loaded = '1';
      }
    }
  }, true);

  // Délégation de clics dans le panneau latéral
  pane.onclick = ev => {
    const moreChars = ev.target.closest('[data-more-chars]');
    if (moreChars) {
      state.showAllChars = true;
      const box = $('#persGroups');
      if (box) box.innerHTML = renderPersGroups(C.chapters[state.i], C.extractions[C.chapters[state.i].id]);
      return;
    }

    const moreEvts = ev.target.closest('[data-more-evts]');
    if (moreEvts) {
      state.showAllEvents = true;
      renderPane();
      return;
    }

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

    const treeEl = ev.target.closest('[data-tree]');
    if (treeEl) { openTree(treeEl.dataset.tree); return; }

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

  // Sceau rapide de verrouillage anti-spoiler + fermoir et largeur du grimoire
  const appShell = $('#appShell');
  const pToggle = $('#panelToggle');
  const pWide = $('#panelWide');
  const syncShellLayout = () => {
    if (!appShell) return;
    const collapsed = Boolean(store.get('panelCollapsed', false));
    const wide = Boolean(store.get('panelWide', false));
    appShell.classList.toggle('panel-collapsed', collapsed);
    appShell.classList.toggle('panel-wide', wide && !collapsed);
    if (pToggle) pToggle.setAttribute('aria-expanded', !collapsed);
    if (pWide) pWide.setAttribute('aria-pressed', wide);
  };
  syncShellLayout();

  const togglePanelCollapsed = () => {
    const next = !store.get('panelCollapsed', false);
    store.set('panelCollapsed', next);
    syncShellLayout();
    setTimeout(() => { resizeMapCanvas(); renderSeaCanvas(seaPausedTime); renderMapCanvas(kScale > 0.85); }, 230);
  };
  if (pToggle) pToggle.onclick = togglePanelCollapsed;
  if (pWide) {
    pWide.onclick = () => {
      const next = !store.get('panelWide', false);
      store.set('panelWide', next);
      store.set('panelCollapsed', false);
      syncShellLayout();
      setTimeout(() => { resizeMapCanvas(); renderSeaCanvas(seaPausedTime); renderMapCanvas(kScale > 0.85); }, 230);
    };
  }

  /* ---------- Téléphone : tiroir du panneau et couches repliées ---------- */
  const mqPhone = matchMedia('(max-width: 760px)');
  const panelEl = document.querySelector('.panel');
  const handle = $('#sheetHandle');
  const SHEET = ['peek', 'half', 'full'];
  const sheetPx = st => {
    const top = document.querySelector('.topbar')?.offsetHeight || 58;
    const vh = window.innerHeight;
    return st === 'full' ? vh - top - 6 : st === 'half' ? Math.round(vh * 0.52) : Math.min(168, Math.round(vh * 0.24));
  };
  let sheetState = 'peek';
  const setSheet = (st, px) => {
    if (!mqPhone.matches) { document.documentElement.style.removeProperty('--sheet-h'); return; }
    sheetState = st || sheetState;
    const h = px ?? sheetPx(sheetState);
    document.documentElement.style.setProperty('--sheet-h', h + 'px');
    handle?.setAttribute('aria-expanded', sheetState !== 'peek');
  };
  if (handle && panelEl) {
    let y0 = null, h0 = 0, moved = false;
    const start = ev => { if (!mqPhone.matches) return; y0 = ev.clientY; h0 = panelEl.offsetHeight; moved = false; panelEl.classList.add('dragging'); handle.setPointerCapture?.(ev.pointerId); };
    const move = ev => {
      if (y0 === null) return;
      const dy = y0 - ev.clientY;
      if (Math.abs(dy) > 6) moved = true;
      const h = Math.max(110, Math.min(sheetPx('full'), h0 + dy));
      document.documentElement.style.setProperty('--sheet-h', h + 'px');
    };
    const end = () => {
      if (y0 === null) return;
      panelEl.classList.remove('dragging');
      const h = panelEl.offsetHeight;
      y0 = null;
      if (!moved) { setSheet(SHEET[(SHEET.indexOf(sheetState) + 1) % SHEET.length]); return; }
      const best = SHEET.map(st => [st, Math.abs(sheetPx(st) - h)]).sort((a, b) => a[1] - b[1])[0][0];
      setSheet(best);
    };
    handle.addEventListener('pointerdown', start);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    // la barre d'onglets sert aussi de poignée quand on la fait glisser
    const bar = panelEl.querySelector('.panel-bar');
    if (bar) {
      let by = null;
      bar.addEventListener('touchstart', ev => { by = ev.touches[0].clientY; }, { passive: true });
      bar.addEventListener('touchend', ev => {
        if (by === null || !mqPhone.matches) return;
        const dy = by - ev.changedTouches[0].clientY; by = null;
        if (dy > 40) setSheet(sheetState === 'peek' ? 'half' : 'full');
        else if (dy < -40) setSheet(sheetState === 'full' ? 'half' : 'peek');
      }, { passive: true });
    }
  }
  // un onglet touché en mode réduit ouvre le tiroir ; centrer un lieu le referme pour voir la carte
  document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => { if (mqPhone.matches && sheetState === 'peek') setSheet('half'); }));
  $('#pane').addEventListener('click', ev => { if (mqPhone.matches && ev.target.closest('[data-fly],[data-place]')) setSheet('peek'); }, true);
  const hudBtn = $('#hudToggle');
  if (hudBtn) hudBtn.onclick = () => {
    const open = document.querySelector('.mapwrap').classList.toggle('hud-open');
    hudBtn.setAttribute('aria-expanded', open);
  };
  const onPhoneChange = () => { setSheet(mqPhone.matches ? 'peek' : null); fillSelectors(); setTimeout(() => { resizeMapCanvas(); renderSeaCanvas(seaPausedTime); renderMapCanvas(kScale > 0.85); }, 60); };
  mqPhone.addEventListener?.('change', onPhoneChange);
  window.addEventListener('resize', () => { if (mqPhone.matches) setSheet(); });
  setSheet('peek');

  const lockHereBtn = $('#lockHereBtn');
  if (lockHereBtn) {
    lockHereBtn.onclick = () => {
      state.max = state.max === state.i ? null : state.i;
      store.set('max', state.max);
      $('#optMax').value = state.max === null ? '' : String(state.max);
      go(state.i, false);
    };
  }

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
    if ((ev.key === 'g' || ev.key === 'G') && !ev.ctrlKey && !ev.metaKey && !ev.altKey) togglePanelCollapsed();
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

  document.addEventListener('visibilitychange', syncSeaAnim);
  if (reducedMotionMq && reducedMotionMq.addEventListener) {
    reducedMotionMq.addEventListener('change', syncSeaAnim);
  }

  go(fromHash ? fromHash.i : store.get('last', 0));
  syncSeaAnim();
}

Promise.all([fetch('data/geo.json').then(r => r.json()), fetch('data/companion.json').then(r => r.json())])
  .then(([g, c]) => { G = g; C = c; init(); })
  .catch(err => {
    const l = $('#loading');
    if (l) l.innerHTML = '<p>Impossible de charger les données : ' + esc(err.message) + '</p>';
  });
}
