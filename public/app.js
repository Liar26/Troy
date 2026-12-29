// TROY frontend: vanilla JS, no build step. Sections: helpers, state, data, views, modal, boot.
(() => {
  'use strict';

  /* ---------- helpers ---------- */
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
  };
  const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
  const reduceMotion = motionPreference.matches;
  const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 >> 3) ^ 1 && n % 10 < 4 ? n % 10 : 0]);
  const centuryOf = (y) => (y > 0 ? Math.ceil(y / 100) : null);
  const plainClick = (e) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

  const dateKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  // Keep the original five attributions. Advance only when a new document
  // first shows Home, never on a timer or when returning from another route.
  const QUOTES = [
    ['Every child is an artist. The problem is how to remain an artist once we grow up.', 'Pablo Picasso (attributed)'],
    ['Art is not what you see, but what you make others see.', 'Edgar Degas (attributed)'],
    ['I dream my painting and then I paint my dream.', 'Vincent van Gogh (attributed)'],
    ['Creativity takes courage.', 'Henri Matisse (attributed)'],
    ['Painting is poetry that is seen rather than felt.', 'Leonardo da Vinci (attributed)'],
  ];

  function nextInTab(key, choices) {
    let index = Math.floor(Math.random() * choices.length);
    try {
      const previous = parseInt(sessionStorage.getItem(key), 10);
      if (previous >= 0 && previous < choices.length) index = (previous + 1) % choices.length;
      sessionStorage.setItem(key, String(index));
    } catch { /* Storage is optional. */ }
    return choices[index];
  }
  let homeQuote, galleryWash;

  /* ---------- state ---------- */
  const state = {
    paintings: [], byId: new Map(), error: false,
    saves: new Set(store.get('troy.saves', [])),
    filters: { q: '', century: '', nat: '', region: '', museum: '', masters: false, savedOnly: false, sort: '', colour: '' },
    cols: store.get('troy.cols', []), col: 'saves',
    ctx: [], cur: null, zoom: null, show: null, refresh: null,
    limits: {}, indexQuery: '',
    bgPath: null, title: 'TROY', cleanup: null, modalId: null, lastFocus: null,
  };
  // TROY: archived IDs resolve to the one original artwork.
  const paintingAliases = new Map();
  const canonicalPaintingId = id => paintingAliases.get(id) ?? id;
  const canonicalPaintingIds = ids => [...new Set(ids.map(canonicalPaintingId))];
  const view = $('#view');
  const modalRoot = $('#modal-root');

  /* ---------- saves ---------- */
  const isSaved = (id) => state.saves.has(id);
  function toggleSave(id) {
    state.saves.has(id) ? state.saves.delete(id) : state.saves.add(id);
    store.set('troy.saves', [...state.saves]);
    syncSaves();
    if (!state.modalId && (state.bgPath === '/saves' || state.filters.savedOnly)) state.refresh?.();
  }
  function syncSaves() {
    document.querySelectorAll('[data-save]').forEach((b) => {
      const on = isSaved(+b.dataset.save);
      b.setAttribute('aria-pressed', on);
      const l = $('.lbl', b); if (l) l.textContent = on ? 'Saved' : 'Save';
      if (!l) b.setAttribute('aria-label', on ? 'Remove from saves' : 'Save painting');
    });
  }
  const bookmark = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M6 3h12v18l-6-4.5L6 21z"/></svg>';
  const saveBtn = (id) => `<button class="btn" data-save="${id}" aria-pressed="${isSaved(id)}">${bookmark}<span class="lbl">${isSaved(id) ? 'Saved' : 'Save'}</span></button>`;


  /* ---------- lists the person is browsing (for next/previous, slideshow) ---------- */
  const setCtx = (list) => { state.ctx = list.map((p) => p.id); };
  const ctxIds = () => (state.ctx.length ? state.ctx : state.paintings.map((p) => p.id));
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch {
      const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(t); t.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch { /* ignore */ } t.remove(); return ok;
    }
  }
  const flash = (btn, msg, back) => { const old = back || btn.textContent; btn.textContent = msg; setTimeout(() => { btn.textContent = old; }, 1600); };
  const download = (name, text, type = 'application/json') => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  };


  /* ---------- share (site or painting) ---------- */
  let shareEl = null, shareFocus = null;
  function closeShare() { if (!shareEl) return; shareEl.remove(); shareEl = null; if (shareFocus?.isConnected) shareFocus.focus(); shareFocus = null; }
  function openShare(kind) {
    closeShare();
    const cur = kind === 'painting' && state.cur;
    const url = cur ? `${location.origin}/painting/${cur.id}` : `${location.origin}/`;
    const title = cur ? cur.title : 'TROY';
    const text = cur ? `${cur.title}${cur.artist ? ' · ' + cur.artist : ''} on TROY` : 'TROY is a calm gallery of paintings from around the world';
    const mobile = matchMedia('(pointer:coarse)').matches;
    if (mobile && navigator.share) { navigator.share({ title, text, url }).catch(() => {}); return; }
    const u = encodeURIComponent(url), t = encodeURIComponent(text);
    const links = [
      ['WhatsApp', `https://wa.me/?text=${t}%20${u}`],
      ['Telegram', `https://t.me/share/url?url=${u}&text=${t}`],
      ['X', `https://twitter.com/intent/tweet?text=${t}&url=${u}`],
      ['Facebook', `https://www.facebook.com/sharer/sharer.php?u=${u}`],
      ['Reddit', `https://www.reddit.com/submit?url=${u}&title=${t}`],
      ['Pinterest', `https://pinterest.com/pin/create/button/?url=${u}&description=${t}${cur?.thumb ? '&media=' + encodeURIComponent(cur.thumb) : ''}`],
      ['Email', `mailto:?subject=${encodeURIComponent(title)}&body=${t}%0A${u}`],
    ];
    shareFocus = document.activeElement;
    shareEl = document.createElement('div');
    shareEl.className = 'share-back';
    shareEl.innerHTML = `<div class="share-sheet" role="dialog" aria-modal="true" aria-label="Share">
      <button class="icon-btn share-x" data-share-close aria-label="Close">✕</button>
      <h3>${cur ? 'Share this painting' : 'Share TROY'}</h3>
      <div class="share-copy"><input readonly value="${esc(url)}" aria-label="Link"><button class="btn btn-primary" data-share-copy>Copy</button></div>
      <div class="share-links">${links.map(([n, h]) => `<a class="btn" href="${esc(h)}" target="_blank" rel="noopener noreferrer">${n}</a>`).join('')}${navigator.share ? '<button class="btn" data-share-native>More…</button>' : ''}</div>
    </div>`;
    document.body.appendChild(shareEl);
    const input = shareEl.querySelector('input'); input.select();
    shareEl.addEventListener('click', (e) => {
      if (e.target === shareEl || e.target.closest('[data-share-close]')) closeShare();
      else if (e.target.closest('[data-share-copy]')) { const b = e.target.closest('button'); copyText(url).then((ok) => flash(b, ok ? 'Copied' : 'Press Ctrl+C', 'Copy')); }
      else if (e.target.closest('[data-share-native]')) navigator.share({ title, text, url }).catch(() => {});
    });
    shareEl.querySelector('[data-share-copy]').focus();
  }

  /* ---------- feedback page ---------- */
  function feedbackView() {
    return `
      <div class="container page-head"><h1>Feedback</h1><p>Tell us what to improve, what is broken, or what you enjoyed. It helps more than you think.</p></div>
      <div class="container prose">
        <form id="fb" class="fb" novalidate>
          <div class="fb-row" role="radiogroup" aria-label="Rating">
            <span class="muted">How is TROY?</span>
            ${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="star" data-star="${n}" aria-label="${n} of 5">★</button>`).join('')}
          </div>
          <label>What kind of message?
            <select name="type"><option value="idea">An idea</option><option value="problem">Something is broken</option><option value="praise">Praise</option><option value="other">Other</option></select></label>
          <label>Your message
            <textarea name="message" rows="6" maxlength="2000" required placeholder="Write here…"></textarea></label>
          <label>Email (optional, only if you want a reply)
            <input name="email" type="email" maxlength="120" autocomplete="email"></label>
          <input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
          <p class="muted fb-note">Your feedback and the page path are sent via Web3Forms to our email inbox. No feedback is saved on this website’s server. <a href="/privacy" data-link>Privacy</a></p>
          <button class="btn btn-primary" type="submit" id="fb-send">Send feedback</button>
          <p id="fb-msg" role="status" class="fb-msg"></p>
        </form>
      </div>`;
  }
  function wireFeedback() {
    const f = $('#fb'); if (!f) return;
    let rating = 0;
    let from = '/feedback';
    try { const page = sessionStorage.getItem('troy.fbfrom'); if (page && page.startsWith('/') && page.length <= 200) from = page; } catch { /* private mode */ }
    f.addEventListener('click', (e) => {
      const b = e.target.closest('[data-star]'); if (!b) return;
      rating = +b.dataset.star; f.querySelectorAll('.star').forEach((s) => s.classList.toggle('on', +s.dataset.star <= rating));
    });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const msg = $('#fb-msg'), btn = $('#fb-send'), d = Object.fromEntries(new FormData(f));
      if ((d.message || '').trim().length < 3) { msg.textContent = 'Please write a short message first.'; return; }
      btn.disabled = true; msg.textContent = 'Sending…';
      try {
        const r = await fetch('/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...d, rating, page: from }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || j.ok !== true) throw new Error(j.error || 'failed');
        f.innerHTML = '<p class="fb-thanks">Thank you. Your feedback was sent.</p><p><a class="btn" href="/" data-link>Back to the gallery</a></p>';
      } catch (err) {
        btn.disabled = false;
        msg.innerHTML = `${esc(err.message === 'failed' || err.message === 'Failed to fetch' ? 'Could not send right now.' : err.message)}${state.email ? ` <a href="mailto:${esc(state.email)}?subject=TROY%20feedback&body=${encodeURIComponent(d.message)}">Send by email instead</a>` : ''}`;
      }
    });
  }

  /* ---------- collections (Saved + named lists) ---------- */
  const saveCols = () => store.set('troy.cols', state.cols);
  const colById = (id) => state.cols.find((c) => c.id === id);
  function createCollection(name, ids = []) {
    name = String(name || '').trim().slice(0, 40); if (!name) return null;
    const c = { id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name, ids: [...new Set(ids)] };
    state.cols.push(c); saveCols(); return c;
  }
  const currentIds = () => (state.col === 'saves' || !colById(state.col) ? [...state.saves] : colById(state.col).ids);
  function toggleInCollection(cid, pid) {
    if (cid === 'saves') return toggleSave(pid);
    const c = colById(cid); if (!c) return;
    const i = c.ids.indexOf(pid); if (i >= 0) c.ids.splice(i, 1); else c.ids.push(pid);
    saveCols();
  }

  /* ---------- precomputed catalogue colours ---------- */
  const COLOURS = [['red', '#b5483f'], ['orange', '#cc8138'], ['yellow', '#d1b94a'], ['green', '#5f8c57'], ['blue', '#4a78a8'], ['purple', '#83619b'], ['brown', '#7a5538'], ['dark', '#1c1c1c'], ['light', '#e9e5db'], ['grey', '#8a8a86']];
  /* ---------- theme ---------- */
  const labThemeSelect = $('#theme-toggle');
  labThemeSelect.value = document.documentElement.dataset.theme;

  labThemeSelect.addEventListener('change', () => {
    const next = labThemeSelect.value;
    if (next !== 'dark' && next !== 'light') return;
    document.documentElement.dataset.theme = next;
    store.set('troy.theme', next);
  });

  /* ---------- daily ritual (visit streak) ---------- */
  function visit() {
    const r = store.get('troy.ritual', { last: null, streak: 0, total: 0, best: 0 });
    const today = dateKey();
    if (r.last !== today) {
      const y = new Date(); y.setDate(y.getDate() - 1);
      r.streak = r.last === dateKey(y) ? r.streak + 1 : 1;
      r.total += 1; r.best = Math.max(r.best, r.streak); r.last = today;
      store.set('troy.ritual', r);
    }
    return r;
  }
  visit();

  /* ---------- data ---------- */
  fetch('/api/site').then((r) => r.json()).then((d) => { state.email = d.email || ''; state.owner = d.owner || ''; if (state.bgPath === '/contact' || state.bgPath === '/privacy') renderPage(state.bgPath); }).catch(() => {});
  const ready = Promise.all([
    fetch('/api/paintings').then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }),
    fetch('/api/painting-aliases').then(r => r.ok ? r.json() : {}).catch(() => ({}))
  ]).then(([list, aliasData]) => {
    state.paintings = list; state.byId = new Map(list.map((p) => [p.id, p]));
    for (const [old, id] of Object.entries(aliasData || {})) {
      const n = Number(old);
      if (/^\d+$/.test(old) && Number.isSafeInteger(n) && n > 0 && Number.isSafeInteger(id) && id > 0 && state.byId.has(id) && !state.byId.has(n)) paintingAliases.set(n,id);
    }
    const saved = canonicalPaintingIds([...state.saves]);
    if (JSON.stringify(saved) !== JSON.stringify([...state.saves])) {
      state.saves = new Set(saved); store.set('troy.saves', saved);
    }
    let changed = false;
    for (const c of state.cols) if (Array.isArray(c.ids)) {
      const ids = canonicalPaintingIds(c.ids);
      if (JSON.stringify(ids) !== JSON.stringify(c.ids)) { c.ids = ids; changed = true; }
    }
    if (changed) store.set('troy.cols',state.cols);
  })
    .catch(() => { state.error = true; });

  // Subject metadata is a static, same-origin index, never a visitor-side museum lookup.
  let subjectIndex = Object.create(null), subjectRequest;
  const searchNormal = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const subjectAliases = [
    ['horse','horses','horseback','horseman','horsemen','equestrian','cavalry','pony','ponies','stallion','stallions','mare','mares','foal','foals'],
    ['dog','dogs','hound','hounds','puppy','puppies'], ['cat','cats','kitten','kittens'],
    ['bird','birds','avian'], ['flower','flowers','blossom','blossoms','bouquet','bouquets'],
    ['ship','ships','sailing ship','sailboat','sailboats','vessel','vessels'],
    ['angel','angels','cherub','cherubs','cherubim'], ['moon','moonlight','moonlit'],
    ['tree','trees'], ['mountain','mountains'], ['river','rivers'], ['cloud','clouds'],
    ['boat','boats','rowboat','rowboats'], ['sword','swords'], ['fish','fishes'],
    ['child','children'], ['woman','women'], ['man','men']
  ];
  const wordSet = value => new Set(searchNormal(value).match(/[\p{L}\p{N}]+/gu) || []);
  const aliasByWord = new Map(subjectAliases.flatMap(group => group.filter(a => !a.includes(' ')).map(a => [a, group])));
  function subjectMatches(p, terms, metadata) {
    const ordinary = searchNormal(metadata);
    const ordinaryWords = wordSet(ordinary);
    const subject = searchNormal(`${p?.title || ''} ${(subjectIndex[p?.id] || []).join(' ')}`);
    const words = wordSet(subject);
    return terms.every(term => {
      const aliases = aliasByWord.get(term);
      if (aliases) return aliases.some(a => a.includes(' ') ? subject.includes(a) : words.has(a)) || ordinaryWords.has(term);
      return ordinary.includes(term) || subject.includes(term);
    });
  }
  function loadSubjectIndex() {
    subjectRequest ??= fetch('/painting-subjects.json').then(r => {
      if (!r.ok) throw new Error(String(r.status));
      return r.json();
    }).then(data => {
      if (!data || typeof data !== 'object' || Array.isArray(data)) return;
      subjectIndex = Object.create(null);
      for (const [id, tags] of Object.entries(data)) {
        if (!/^\d+$/.test(id) || !Array.isArray(tags) || !tags.every(t => typeof t === 'string')) continue;
        const key = canonicalPaintingId(Number(id));
        subjectIndex[key] = [...new Set([...(subjectIndex[key] || []), ...tags])];
      }
    }).catch(() => {}); // Title/artist search remains usable if the index is absent.
    return subjectRequest;
  }

  /* ---------- view helpers ---------- */
  const emptyGallery = () => `<div class="container empty">${state.error
    ? 'The gallery server could not be reached. Please try again in a moment.'
    : 'The gallery is temporarily empty. Please check back soon.'}</div>`;

  // Local thumbnails need no proxy. External thumbnails use the gallery allowlist.
  const sameOriginImage = p => String(p.thumb || '').startsWith('/') && !String(p.thumb).startsWith('//')
    ? p.thumb : '/img?u=' + encodeURIComponent(p.thumb || '');

  function setGalleryWash(layer) {
    if (!galleryWash) {
      galleryWash = nextInTab('troy.wash', ['tide', 'glow-ochre', 'iris', 'glow-blue', 'sienna', 'glow-rose']);
      if (galleryWash.startsWith('glow-') && state.paintings.length) {
        const today = troyCuratedToday(state.paintings);
        if (today?.thumb) {
          // A failed CSS URL would otherwise be requested again after every
          // style change, including a filter change. Only use a loaded image.
          const glow = new Image();
          glow.onload = () => document.body.style.setProperty('--glow-image', 'url(' + JSON.stringify(glow.src) + ')');
          glow.src = sameOriginImage(today);
        }
      }
    }
    layer.dataset.wash = galleryWash;
  }

  function featuredFrame(p, hero = false) {
    const home = state.bgPath === '/';
    return `<a class="${home ? 'home-frame' : 'frame'}" href="/painting/${esc(p.id)}" data-open="${esc(p.id)}" aria-label="Open ${esc(p.title)}">
      <img referrerpolicy="origin" data-featured="${esc(p.id)}" src="${esc(p.thumb)}" alt="${esc(p.title)}${p.artist ? ' by ' + esc(p.artist) : ''}" loading="eager" ${hero ? 'fetchpriority="high"' : ''} decoding="async">
      <span hidden>Image unavailable. View details</span>
    </a>`;
  }

  // A failed selection is retired for this visit. Swap the whole feature so
  // the image, credits, reading, save button and painting link always agree.
  const failedFeatures = new Set();
  function wireFeaturedImages(root = view, attempts = 0) {
    for (const img of root.querySelectorAll('img[data-featured]')) {
      const fail = () => {
        if (!img.isConnected) return;
        const p = state.byId.get(Number(img.dataset.featured));
        failedFeatures.add(p.id);
        const hero = img.closest('.home-hero');
        const other = [...view.querySelectorAll('img[data-featured]')].find(i => i !== img);
        const exclude = other && state.byId.get(Number(other.dataset.featured));
        const candidates = state.paintings.filter(q => isMuseumPicture(q) &&
          !failedFeatures.has(q.id) && !troySameArtwork(q, exclude));
        // Prefer the other museum in case a whole provider is unavailable.
        const alternate = candidates.filter(q => new URL(q.thumb).origin !== new URL(p.thumb).origin);
        const pool = alternate.length ? alternate : candidates;
        const next = attempts < 3 && (hero ? troyChooseEntrance(pool, exclude) : troyCuratedToday(pool));
        if (!next) {
          img.hidden = true;
          img.nextElementSibling.hidden = false;
          return;
        }
        if (!hero) dailyReplacement = { day: dateKey(), id: next.id };
        const box = img.closest('.home-hero figure, .home-today, #troy-today-selection');
        if (hero) box.innerHTML = entranceArt(next);
        else if (box.classList.contains('home-today')) box.innerHTML = homeTodayArt(next);
        else {
          box.outerHTML = todaySection(next, true);
          wireFeaturedImages($('#troy-today-selection'), attempts + 1);
          return;
        }
        wireFeaturedImages(box, attempts + 1);
      };
      if (img.complete && !img.naturalWidth) fail();
      else img.addEventListener('error', fail, { once: true });
    }
  }

  const failedCards = new Set();
  const placeholder = (alt, style) => `<span class="missing-art" role="img" aria-label="${esc(alt)}" ${style}>Image unavailable</span>`;
  function cardPicture(p, style = '') {
    const alt = [p.title, p.artist].filter(Boolean).join(' by ');
    if (failedCards.has(p.thumb)) return placeholder(alt, style);
    return `<img data-card referrerpolicy="origin" src="${esc(p.thumb)}" alt="${esc(alt)}" loading="lazy" decoding="async" ${style}>`;
  }
  document.addEventListener('error', e => {
    const img = e.target;
    if (!img.matches?.('img[data-card]')) return;
    failedCards.add(img.getAttribute('src'));
    const ratio = img.style.aspectRatio;
    img.outerHTML = placeholder(img.alt, ratio ? `style="aspect-ratio:${esc(ratio)}"` : '');
  }, true);

  // Fade images in once loaded (runs for any img inside a container).
  function watchImages(root) {
    root.addEventListener('load', (e) => {
      if (e.target.tagName !== 'IMG') return;
      e.target.classList.add('loaded');
      const ph = e.target.closest('.ph');
      if (ph) { ph.classList.add('loaded'); if (e.target.naturalWidth) ph.style.aspectRatio = `${e.target.naturalWidth} / ${e.target.naturalHeight}`; } // true ratio, never cropped
    }, true);
    root.querySelectorAll('img').forEach((i) => { if (i.complete && i.naturalWidth) i.dispatchEvent(new Event('load')); });
  }

  /* ---------- views ---------- */
  /* TROY DAILY CURATION V1 — local editorial notes and independent entrance */
  const troyDailyNotes = [
    {
      "id": 20162295,
      "title": "Oedipus at Colonus",
      "heading": "The weight of fate",
      "text": "The exiled king Oedipus stands beside his exhausted daughter Antigone. His red cloak and the dark landscape make their distress feel almost physical. The painting can be read as a reflection on guilt, loyalty and the dignity that remains when power is lost.",
      "source": "https://clevelandart.org/art/2002.3"
    },
    {
      "id": 20141639,
      "title": "Twilight in the Wilderness",
      "heading": "The last light",
      "text": "A fiery sky hangs over a wilderness falling into shadow. Church gives the sky a scale that makes the human world seem very small. The scene holds beauty and unease together, inviting us to consider how little control we have over the natural world.",
      "source": "https://clevelandart.org/art/1965.233"
    },
    {
      "id": 436105,
      "title": "The Death of Socrates",
      "heading": "Conviction in the face of loss",
      "text": "Socrates reaches for the cup while pointing upward, surrounded by grieving companions. His composed gesture contrasts with their sorrow. The scene invites a question: what does it mean to remain faithful to an idea when doing so comes at a terrible cost?",
      "source": "https://www.metmuseum.org/art/collection/search/436105"
    },
    {
      "id": 20136510,
      "title": "Water Lilies (Agapanthus)",
      "heading": "A world without a horizon",
      "text": "Water, reflected light and floating vegetation merge across Monet’s broad canvas. Without a firm horizon, the eye has nowhere obvious to rest. The work invites a slower kind of attention, in which a familiar pond becomes an almost boundless field of colour.",
      "source": "https://clevelandart.org/art/1960.81"
    },
    {
      "id": 435809,
      "title": "The Harvesters",
      "heading": "The dignity of ordinary life",
      "text": "Some workers cut the wheat while others rest and eat beneath a tree. Beyond them, the fields open into an expansive countryside. Rather than placing a hero at the centre, Bruegel lets ordinary labour and rest become the subject of a generous, attentive painting.",
      "source": "https://www.metmuseum.org/art/collection/search/435809"
    },
    {
      "id": 435702,
      "title": "The Horse Fair",
      "heading": "Strength and movement",
      "text": "Horses turn and surge in different directions as their handlers try to guide them. The repeating curves and energetic diagonals make the scene feel barely contained. It is a remarkable study of the tension between animal vitality and the human wish to impose order.",
      "source": "https://www.metmuseum.org/art/collection/search/435702"
    },
    {
      "id": 30167605,
      "title": "The Milkmaid",
      "heading": "Attention to the everyday",
      "text": "A woman pours milk in a modest room, absorbed in a small task. Light settles on the wall, bread and earthenware. The restraint of the scene suggests that ordinary acts can deserve as much attention as grand events; nothing has to happen for a moment to matter.",
      "source": "https://www.wikidata.org/wiki/Q167605"
    },
    {
      "id": 30045585,
      "title": "The Starry Night",
      "heading": "A restless night",
      "text": "The sky moves in great curls above the quiet village, with a dark cypress rising toward the stars. The contrast between still buildings and turbulent paint gives the night an emotional intensity. One way to read the work is as a meeting between solitude and wonder.",
      "source": "https://www.wikidata.org/wiki/Q45585"
    },
    {
      "id": 30257580,
      "title": "The Fighting Temeraire",
      "heading": "The passing of an age",
      "text": "A pale sailing warship is drawn across the water by a dark steam tug beneath a glowing sky. The difference between the two vessels makes change visible. The picture can feel like a farewell to something magnificent, as a new world arrives without asking permission.",
      "source": "https://www.wikidata.org/wiki/Q257580"
    },
    {
      "id": 33793426,
      "title": "The Cyclops",
      "heading": "The gaze of a giant",
      "text": "Polyphemus peers over a rocky landscape toward the sleeping Galatea. Redon surrounds this strange encounter with a dreamlike world of colour. The giant’s watchful eye makes the scene both tender and unsettling, leaving the viewer unsure where affection ends and possession begins.",
      "source": "https://www.krollermuller.nl/en/collection/odilon-redon-the-cyclops-km-103-098"
    },
    {
      "id": 435872,
      "title": "The Gulf of Marseille Seen from L'Estaque",
      "heading": "Seeing in planes of colour",
      "text": "Buildings, trees, sea and distant land interlock as broad patches of colour. Cézanne makes the view feel constructed as well as observed. The painting invites us to look past individual objects and notice the relationships that make a landscape hold together.",
      "source": "https://www.metmuseum.org/art/collection/search/435872"
    },
    {
      "id": 30208758,
      "title": "Las Meninas",
      "heading": "Who is looking at whom?",
      "text": "A painter, a young princess and her attendants share a room whose space seems to extend beyond the canvas. The small mirror at the back complicates our sense of where we stand. The painting turns looking itself into a question rather than offering a single, settled viewpoint.",
      "source": "https://www.wikidata.org/wiki/Q208758"
    },
    {
      "id": 30500985,
      "title": "The Hunters in the Snow",
      "heading": "Winter and the human scale",
      "text": "Hunters and dogs descend toward a frozen village where people skate and gather. Their small figures occupy only a fraction of the immense winter landscape. The picture suggests how ordinary life continues within the vast rhythms of weather and season.",
      "source": "https://www.wikidata.org/wiki/Q500985"
    },
    {
      "id": 30185372,
      "title": "Girl with a Pearl Earring",
      "heading": "A moment interrupted",
      "text": "A young figure turns toward us against a dark background. The light catches her face, parted lips and bright earring. With almost no setting to explain the encounter, the portrait leaves room for uncertainty: is this a greeting, a question, or simply a fleeting glance?",
      "source": "https://www.wikidata.org/wiki/Q185372"
    },
    {
      "id": 30318947,
      "title": "Supper at Emmaus",
      "heading": "Recognition at the table",
      "text": "A meal becomes extraordinary as the seated companions react to Christ. Their gestures push outward while the table’s objects remain insistently ordinary. The contrast makes the sudden act of recognition feel immediate, as though the viewer has been invited to witness it at close range.",
      "source": "https://www.wikidata.org/wiki/Q318947"
    },
    {
      "id": 31368055,
      "title": "The Gleaners",
      "heading": "The unseen work",
      "text": "Three women bend to gather what remains after the harvest. Their gestures form a quiet rhythm against the broad field. The painting gives monumental attention to a modest task and encourages us to notice labour that a more triumphant image of rural life might leave out.",
      "source": "https://www.wikidata.org/wiki/Q1368055"
    },
    {
      "id": 30212616,
      "title": "The Raft of the Medusa",
      "heading": "Between despair and hope",
      "text": "A crowded raft rises and falls across the canvas, with figures reaching toward a distant possibility of rescue. Bodies and gestures create a movement from exhaustion toward hope. The work refuses easy reassurance, placing human vulnerability and the will to survive side by side.",
      "source": "https://www.wikidata.org/wiki/Q212616"
    },
    {
      "id": 31044742,
      "title": "A Sunday Afternoon on the Island of La Grande Jatte",
      "heading": "Together, apart",
      "text": "People occupy the same sunlit park, yet many seem enclosed in their own quiet worlds. Seurat’s careful arrangement and tiny touches of colour give the scene a deliberate stillness. The work invites reflection on what it means to share a public space without necessarily sharing a life.",
      "source": "https://www.wikidata.org/wiki/Q1044742"
    },
    {
      "id": 30194137,
      "title": "The Sea of Ice",
      "heading": "The indifference of nature",
      "text": "Sharp slabs of ice pile into a forbidding landscape, nearly swallowing the remains of a ship. The composition makes the ice, not the human vessel, the dominant presence. It can be read as a reminder of the limits of ambition in the face of natural forces.",
      "source": "https://www.wikidata.org/wiki/Q194137"
    },
    {
      "id": 30698487,
      "title": "The Kiss",
      "heading": "An intimate world",
      "text": "Two figures embrace within a field of patterned gold, their bodies almost absorbed into ornament. The faces and hands retain a delicate humanity amid the decorative surface. The work offers a striking contrast between the particular closeness of two people and the almost timeless world around them.",
      "source": "https://www.wikidata.org/wiki/Q698487"
    },
    {
      "id": 32366825,
      "title": "The Hay Wain",
      "heading": "Life by the water",
      "text": "A wagon stands in shallow water beside a cottage, with fields and clouds opening beyond. Small details anchor the scene in a lived-in landscape rather than an idealised emptiness. It invites a patient look at the familiar relationship between daily work, shelter and the natural world.",
      "source": "https://www.wikidata.org/wiki/Q2366825"
    },
    {
      "id": 30969377,
      "title": "The Calling of Saint Matthew",
      "heading": "A quiet interruption",
      "text": "A shaft of light crosses a dim room as Christ gestures toward a group seated at a table. The ordinary surroundings make the encounter feel unusually close to daily life. The painting suggests how a moment of unexpected recognition can interrupt even the most habitual routines.",
      "source": "https://www.wikidata.org/wiki/Q969377"
    },
    {
      "id": 30693746,
      "title": "The Monk by the Sea",
      "heading": "Standing before the unknown",
      "text": "A small solitary figure stands between a narrow shore and an immense, nearly empty sky and sea. The lack of landmarks makes the scene feel open and unsettled. Rather than explaining the figure’s thoughts, the painting gives the viewer space to confront silence and uncertainty.",
      "source": "https://www.wikidata.org/wiki/Q693746"
    },
    {
      "id": 30476458,
      "title": "The Oath of the Horatii",
      "heading": "Duty and its cost",
      "text": "Three men extend their arms toward raised swords while the women at the right collapse into grief. The clear divisions of the architecture reinforce the contrast between resolve and sorrow. The scene invites reflection on the private costs that can accompany public ideals of duty.",
      "source": "https://www.wikidata.org/wiki/Q476458"
    },
    {
      "id": 31464531,
      "title": "Starry Night Over the Rhône",
      "heading": "Light across the water",
      "text": "Stars and the lamps of a riverside town shimmer in the dark blue night. Their reflections turn the river into a field of moving colour. The painting finds intimacy within an immense night sky, allowing the human lights and the natural ones to exist together.",
      "source": "https://www.wikidata.org/wiki/Q1464531"
    },
    {
      "id": 31212937,
      "title": "The Ambassadors",
      "heading": "Knowledge and mortality",
      "text": "Two richly dressed figures stand beside shelves of carefully rendered objects. A strange shape across the foreground resolves into a skull when viewed from an angle. The work places the achievements and instruments of human knowledge alongside a reminder that no achievement can abolish mortality.",
      "source": "https://www.wikidata.org/wiki/Q1212937"
    },
    {
      "id": 30603751,
      "title": "The Peasant Wedding",
      "heading": "A shared table",
      "text": "Food is carried through a crowded wedding gathering, with guests seated close together. The lively arrangement lets the viewer discover many small human gestures. Bruegel finds the richness of social life not in a formal portrait but in the unremarkable business of eating and celebrating together.",
      "source": "https://www.wikidata.org/wiki/Q603751"
    },
    {
      "id": 30634122,
      "title": "Wheatfield with Crows",
      "heading": "Paths beneath a troubled sky",
      "text": "Tracks divide a bright field beneath dark, restless clouds and flying birds. The strong contrast of yellow and blue gives the landscape an urgent energy. It can feel like a place of uncertainty and possibility; the image does not tell us which path, if any, to choose.",
      "source": "https://www.wikidata.org/wiki/Q634122"
    },
    {
      "id": 435831,
      "title": "The Birth of Venus",
      "heading": "Beauty and distance",
      "text": "Venus reclines on the sea while small winged figures gather above her. Her smooth form and the soft movement of the water create an idealised, almost suspended world. The painting invites us to consider how artistic conventions shape the very idea of beauty.",
      "source": "https://www.metmuseum.org/art/collection/search/435831"
    },
    {
      "id": 32571560,
      "title": "The Angelus",
      "heading": "A pause in the field",
      "text": "Two figures stand with bowed heads in a broad, dimming field. Tools and a basket remain close to them, connecting this pause to their work. The simple arrangement leaves room to reflect on the place of stillness, gratitude or ritual within a demanding ordinary day.",
      "source": "https://www.wikidata.org/wiki/Q2571560"
    }
  ];
  const troyDailyNormal = v => String(v ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const troyDailyNoteMap = new Map(troyDailyNotes.map(n => [String(n.id), n]));
  function troyDailyNote(p) {
    const n = troyDailyNoteMap.get(String(p.id));
    return n && troyDailyNormal(n.title) === troyDailyNormal(p.title) ? n : null;
  }
  function troySameArtwork(a, b) {
    return !!(a && b && (String(a.id) === String(b.id) || (a.thumb && a.thumb === b.thumb) || (troyDailyNormal(a.title) && troyDailyNormal(a.title) === troyDailyNormal(b.title))));
  }
  const isMuseumPicture = p => /^https:\/\/(images\.metmuseum\.org|openaccess-cdn\.clevelandart\.org)\//.test(p?.thumb);
  let dailyReplacement;
  function troyCuratedToday(list, date = new Date()) {
    const available = list.filter(p => isMuseumPicture(p) && !failedFeatures.has(p.id));
    if (!available.length) return null;
    if (dailyReplacement?.day === dateKey(date)) {
      const chosen = available.find(p => p.id === dailyReplacement.id);
      if (chosen) return chosen;
    }
    const byId = new Map(available.map(p => [String(p.id), p]));
    const curated = troyDailyNotes.map(n => byId.get(String(n.id))).filter(p => p && troyDailyNote(p));
    const pool = curated.length ? curated : available;
    // Local calendar days, independent of daylight saving; no repeat within the curated cycle.
    const offset = Math.floor((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(2026, 11, 16)) / 86400000);
    return pool[((offset % pool.length) + pool.length) % pool.length];
  }
  let troyLastEntrance = null;
  function troyChooseEntrance(list, today, random = Math.random) {
    const distinct = list.filter(p => isMuseumPicture(p) && !failedFeatures.has(p.id) && !troySameArtwork(p, today));
    let previous = troyLastEntrance;
    if (!previous) { try { const id = sessionStorage.getItem('troy.lastEntrance'); previous = list.find(p => String(p.id) === id); } catch { /* storage unavailable */ } }
    const fresh = distinct.filter(p => !troySameArtwork(p, previous));
    // The catalogue's ratio is height/width. Prefer verified horizontal images.
    // Use a different image rather than repeating the previous hero if only one wide work remains.
    const wide = fresh.filter(p => typeof p.ratio === 'number' && p.ratio > 0 && p.ratio < 1);
    const pool = wide.length ? wide : (fresh.length ? fresh : distinct);
    if (!pool.length) return null;
    const selected = pool[Math.floor(random() * pool.length)];
    troyLastEntrance = selected;
    try { sessionStorage.setItem('troy.lastEntrance', String(selected.id)); } catch { /* storage unavailable */ }
    return selected;
  }
  function troyDailyReflection(p) {
    const n = troyDailyNote(p);
    return n ? `<div class="lab-reflection troy-daily-reading"><span class="troy-reading-kicker">TROY’s reading</span><strong>${esc(n.heading)}</strong><p>${esc(n.text)}</p></div>` : `<p class="lab-reflection troy-daily-reading">A written interpretation has not yet been prepared for this work.</p>`;
  }
  /* TROY DAILY CURATION V1 END */

  const artworkByline = p => [p.artist || 'Unidentified artist', p.date || p.year].filter(Boolean).map(esc).join(' · ');

  const homePhone = matchMedia('(max-width: 599px), (orientation: landscape) and (max-height: 480px)');
  const victoryPhoto = () => homePhone.matches ? '/home-entrance/victory-phone.webp' : '/home-entrance/victory-detail.webp';

  function entranceArt(p) {
    return `${featuredFrame(p, true)}
      <figcaption><b>${esc(p.title)}</b>${artworkByline(p)}</figcaption>`;
  }
  function homeTodayArt(p) {
    if (!p) return '<p>Today’s painting is unavailable.</p>';
    const note = troyDailyNote(p);
    return `${featuredFrame(p)}
      <div>
        <h3>${esc(p.title)}</h3>
        <p>${artworkByline(p)}</p>
        ${note ? `<p class="home-reading">${esc(note.text)}</p>` : ''}
        <a class="home-button" href="/painting/${esc(p.id)}" data-open="${esc(p.id)}">View details</a>
      </div>`;
  }

  function homeView() {
    const list = state.paintings;
    if (!list.length) return emptyGallery();
    setCtx(list);
    const date = new Date();
    const today = troyCuratedToday(list, date);
    const hero = troyChooseEntrance(list, today);
    homeQuote ??= nextInTab('troy.quote', QUOTES);
    const [quote, author] = homeQuote;
    const label = date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
    const days = Math.max(1, Math.floor(Number(visit().streak) || 1));
    const streak = days === 1 ? 'Your first day.' : `Your ${ordinal(days)} day in a row.`;
    return `
      <div class="home-wall" aria-hidden="true">
        <div class="home-light"></div>
        <div class="home-victory">
          <img src="${victoryPhoto()}" alt="" width="1086" height="1448">
        </div>
      </div>
      <section class="home-hero" aria-labelledby="home-title">
        <div>
          <h1 id="home-title">Your Home, Your Museum.</h1>
          <blockquote>“${esc(quote)}”<cite>${esc(author)}</cite></blockquote>
        </div>
        ${hero ? `<figure>${entranceArt(hero)}</figure>` : ''}
        <a class="home-more" href="/explore" data-link>Explore the collection</a>
      </section>
      <section class="home-block" id="today" aria-labelledby="today-title">
        <div class="home-head">
          <h2 id="today-title">Today’s painting</h2>
          <time datetime="${dateKey(date)}">${esc(label)}</time>
        </div>
        <div class="home-today">${homeTodayArt(today)}</div>
      </section>
      <div class="container home-outro">
        <section class="section" id="legends" aria-labelledby="home-legends">
          <header class="section-head">
            <h2 id="home-legends">Legends</h2>
            <a class="btn" href="/legends" data-link>Explore legends <span aria-hidden="true">↗</span></a>
          </header>
          <div class="home-legends" id="home-legend-previews" aria-live="polite" aria-busy="true"></div>
        </section>
        <div class="home-visit">
          <p><strong>${streak}</strong> There is always another painting waiting for you.</p>
          <a class="home-button" href="#today">Visit today’s painting</a>
        </div>
      </div>`;
  }

  function wireHome() {
    document.dispatchEvent(new Event('troy:home'));
    fillHomeLegends();
    wireFeaturedImages();
    const wall = $('.home-wall', view);
    if (!wall) return;
    const light = $('.home-light', wall), statue = $('.home-victory', wall);
    const photo = $('img', statue), hero = $('.home-hero', view);
    const title = $('#home-title', hero);
    let frame = 0, last = 0, renderer, modelRequest, disposed = false;
    let distance, dx, drop, targetWidth, hold, box, density, slowFrames = 0, useStill = false;
    const ease = value => {
      const x = Math.max(0, Math.min(1, value));
      return x * x * (3 - 2 * x);
    };
    // A critically damped spring eases into wheel steps as well as out of them.
    // Time is measured in milliseconds so the motion also works on fast displays.
    function follow(response) {
      let value = 0, speed = 0;
      return (target, dt) => {
        const offset = value - target;
        if (motionPreference.matches || Math.abs(offset) + Math.abs(speed) < .0002) {
          speed = 0;
          value = target;
          return value;
        }
        const step = dt / response, decay = Math.exp(-step);
        const change = (speed + offset) * step;
        speed = (speed - change) * decay;
        value = target + (offset + change) * decay;
        return value;
      };
    }
    const glide = follow(120), rotate = follow(225);
    // Measure the stationary anchor, never the moving sculpture.
    function measure() {
      const { width, height } = wall.getBoundingClientRect();
      if (!width || !height) return;
      density = Math.min(window.devicePixelRatio || 1, 2);
      // The scan fills 88.5% of its 3:4 canvas at every angle (victory.js).
      const canvasWidth = height * .75 / .885;
      const zoomHeight = homePhone.matches ? 1.4 : 1.35;
      targetWidth = canvasWidth * zoomHeight;
      // Let the plinth pass below the viewport as we move towards the wings.
      // The topmost point of the projected wings finishes 4% below the top.
      drop = height * (zoomHeight - 1 + .04);
      distance = Math.max(1, hero.offsetHeight);
      const heading = title.getBoundingClientRect();
      const picture = $('.home-frame', hero)?.getBoundingClientRect() || heading;
      const top = hero.getBoundingClientRect().top;
      const spaceBelow = Math.max(0, height - (picture.bottom - top) - 26) * .75;
      hold = 0;
      let opening, left;
      if (homePhone.matches) {
        opening = Math.min(width * .56, height * .60);
        left = width - opening * .91;
      } else {
        // At the starting angle the left edge of the plinth is 12.9% into
        // the canvas. Keep the whole base in view, allowing the wing to bleed.
        const clear = Math.max(heading.right, picture.right) + 26;
        const edge = width - width * .01;
        const beside = Math.max(0, (edge - clear) / .5);
        const below = Math.min(width * .42, spaceBelow);
        opening = Math.min(canvasWidth * .88, Math.max(beside, below));
        left = Math.max(edge - opening, opening > beside ? 0 : clear - opening * .125);
        hold = (heading.bottom - top) / distance;
      }
      statue.style.setProperty('--opening-width', opening + 'px');
      statue.style.left = left + 'px';
      box = statue.getBoundingClientRect();
      dx = (width - targetWidth) / 2 - box.left;
      schedule();
    }
    function schedule() {
      if (distance && !frame && !disposed) frame = requestAnimationFrame(update);
    }
    function update(now) {
      frame = 0;
      const progress = window.scrollY / distance;
      // Only count consecutive slow frames during an active phone turn.
      if (renderer && homePhone.matches && last && !document.hidden && now - last > 42) {
        if (++slowFrames === 8) {
          renderer.destroy();
          renderer = null;
          useStill = true;
        }
      } else slowFrames = 0;
      const still = motionPreference.matches || useStill;
      const fade = ease(progress), yaw = still ? 0 : ease(progress / 2);
      const dt = last ? Math.min(64, now - last) : 16;
      const arrival = glide(fade, dt), turn = rotate(yaw, dt);
      // Keep the heading clear even when reversing a fast scroll.
      const clearance = hold ? ease((progress - hold) / (1 - hold)) : 1;
      const travel = motionPreference.matches ? 0 : Math.min(arrival, clearance);
      const angle = still ? 0 : Math.min(turn, clearance);
      light.style.opacity = 1 - arrival;
      // The still photo occupies 95.5% of its frame after the base offset.
      const endWidth = renderer ? targetWidth : targetWidth * .885 / .955;
      const width = box.width + (endWidth - box.width) * travel;
      statue.style.setProperty('--base', -drop * travel + 'px');
      statue.style.setProperty('--shift', (dx + (targetWidth - endWidth) / 2) * travel + 'px');
      statue.style.setProperty('--size', width + 'px');
      statue.style.setProperty('--yaw', angle * 16 + 'deg');
      renderer?.draw(angle, width, density);
      if (arrival !== fade || turn !== yaw) {
        last = now;
        schedule();
      } else last = 0;
    }
    async function prepareTurn() {
      modelRequest?.abort();
      renderer?.destroy();
      renderer = null;
      if (motionPreference.matches || useStill) return;
      modelRequest = new AbortController();
      const { signal } = modelRequest;
      try {
        const { createVictory } = await import('./victory.js');
        if (signal.aborted) return;
        const model = await createVictory(photo, signal, homePhone.matches, schedule);
        if (signal.aborted) return model?.destroy();
        renderer = model;
        schedule();
      } catch { /* Leave the photograph in place if the model is unavailable. */ }
    }
    function switchTexture() {
      photo.src = victoryPhoto();
      measure();
      prepareTurn();
    }
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    resize?.observe(hero);
    resize?.observe(title);
    resize?.observe($('figure', hero) || hero);
    resize?.observe(wall);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', measure);
    homePhone.addEventListener('change', switchTexture);
    motionPreference.addEventListener('change', schedule);
    motionPreference.addEventListener('change', prepareTurn);
    measure();
    prepareTurn();
    state.cleanup = () => {
      disposed = true;
      cancelAnimationFrame(frame);
      modelRequest?.abort();
      renderer?.destroy();
      resize?.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', measure);
      homePhone.removeEventListener('change', switchTexture);
      motionPreference.removeEventListener('change', schedule);
      motionPreference.removeEventListener('change', prepareTurn);
    };
  }

  // Gentle fade-in as sections scroll into view.
  function initReveal() {
    if (!('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver((entries) => entries.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
    }), { threshold: 0.08, rootMargin: '0px 0px -5% 0px' });
    view.querySelectorAll('.section, .page-head, .divider').forEach((el) => { el.classList.add('reveal'); io.observe(el); });
  }

  function todaySection(p, tight = false) {
    if (!p) return '';
    const label = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    return `
      <section class="container section" id="troy-today-selection"${tight ? ' style="padding-top:0"' : ''}>
        <header class="section-head"><h2>Today’s selection</h2><span class="muted">${esc(label)}</span></header>
        <div class="today-grid">
          <figure class="frame-wrap">${featuredFrame(p)}</figure>
          <div class="today-info"><p class="eyebrow">Spend a moment with art</p>
            <h3>${esc(p.title)}</h3>
            ${p.artist ? `<p class="by">${esc(p.artist)}</p>` : ''}
            <p class="meta">${esc([p.date, p.nationality].filter(Boolean).join(' · '))}</p>
${troyDailyReflection(p)}
            <div class="hero-actions" style="margin-top:10px">
              <a class="btn btn-primary" href="/painting/${esc(p.id)}" data-open="${esc(p.id)}">View details</a>
              ${saveBtn(p.id)}
            </div>
          </div>
        </div>
      </section>`;
  }

  async function fillHomeLegends() {
    const box = $('#home-legend-previews');
    if (!box) return;
    try {
      const list = await searchLegends();
      if (!box.isConnected) return;
      const order = ['medusa', 'minotaur', 'dragons-saint-george'];
      const available = list.filter(entry => legendCovers.has(entry.slug));
      const featured = [...order.map(slug => available.find(e => e.slug === slug)),
        ...available.filter(e => !order.includes(e.slug))].filter(Boolean).slice(0, 3);
      if (!featured.length) {
        box.textContent = 'No legends are available right now.';
        return;
      }
      box.innerHTML = featured.map(e => `
        <a class="home-legend-card" href="/legends/${esc(e.slug)}" data-link>
          <img src="/legend-covers/${esc(e.slug)}.webp" alt="" width="768" height="892" loading="lazy" decoding="async">
          <div class="home-legend-label">
            <div>
              <h3>${esc(e.title)}</h3>
              ${e.tradition ? `<p>${esc(e.tradition)}</p>` : ''}
            </div>
            <span aria-hidden="true">↗</span>
          </div>
        </a>`).join('');
      box.querySelectorAll('img').forEach(img => {
        if (img.complete && !img.naturalWidth) img.remove();
        else img.addEventListener('error', () => img.remove(), { once: true });
      });
    } catch {
      box.textContent = 'The previews could not load. Explore legends to try again.';
    } finally {
      box.setAttribute('aria-busy', 'false');
    }
  }

  function ritualSection() {
    const current = visit();
    const dayCount = n => Math.max(0, Number.isFinite(Number(n)) ? Math.floor(Number(n)) : 0);
    const streak = dayCount(current.streak), best = Math.max(streak, dayCount(current.best));
    return `
      <section class="container section troy-daily-ritual" aria-labelledby="daily-ritual-title">
        <header class="section-head"><h2 id="daily-ritual-title">Your daily ritual</h2></header>
        <div class="ritual-body troy-ritual-body">
          <div class="troy-ritual-copy">
            <p class="troy-ritual-visited"><span aria-hidden="true">✓</span> Today’s visit</p>
            <p>There is always another painting waiting for you.</p>
            <a class="btn" href="#troy-today-selection">Return to today’s painting <span aria-hidden="true">→</span></a>
          </div>
          <dl class="troy-ritual-stats">
            <div><dt>Current streak</dt><dd>${esc(streak)} <span>${streak === 1 ? 'day' : 'days'}</span></dd></div>
            <div><dt>Best streak</dt><dd>${esc(best)} <span>${best === 1 ? 'day' : 'days'}</span></dd></div>
          </dl>
        </div>
      </section>`;
  }

  function todayView() {
    if (!state.paintings.length) return emptyGallery();
    setCtx(state.paintings);
    return `<div class="container page-head lab-today-head"><p class="eyebrow">A moment for yourself</p><h1>Today</h1><p>One day. One painting. A moment of quiet.</p></div>${todaySection(troyCuratedToday(state.paintings), true)}${ritualSection()}`;
  }

  function aboutView() {
    return `
      <div class="container page-head"><h1>About</h1></div>
      <div class="container prose">
        <p>TROY is a calm place to look at paintings. Each work is shown in its original proportions, never cropped.</p>
        <h2>Credit</h2>
        <p>Most images come from <a href="https://commons.wikimedia.org" target="_blank" rel="noopener">Wikimedia Commons</a>. Others come from the open-access collections of <a href="https://www.metmuseum.org/about-the-met/policies-and-documents/open-access" target="_blank" rel="noopener">The Metropolitan Museum of Art</a> and <a href="https://www.clevelandart.org/open-access" target="_blank" rel="noopener">The Cleveland Museum of Art</a>.</p>
        <p>Painting details come from museum records and <a href="https://www.wikidata.org" target="_blank" rel="noopener">Wikidata</a>. Open a painting to see its image source, the collection where known and any recorded image rights.</p>
        <p>The sculpture on Home is <a href="https://www.thingiverse.com/thing:196038" target="_blank" rel="noopener">Winged Victory of Samothrace</a>. Cosmo Wenman scanned the Skulpturhalle Basel plaster cast and shared the model under <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noopener">CC BY 3.0</a>. TROY adapted <a href="https://github.com/SJU-Software-Design/Parallax/blob/main/projects/all-stages/Documentation/Gallery/MuseumScan-Credits.md" target="_blank" rel="noopener">Parallax’s simplified model</a> for real-time lighting and rotation.</p>
        <h2>Privacy</h2>
        <p>No accounts, no ads and no page-view analytics. Your saves, theme choice and daily streak live only in this browser.</p>
      </div>`;
  }

    /* ---------- privacy, terms, contact ---------- */
  function privacyView() {
    const mail = state.email ? `<a href="mailto:${esc(state.email)}?subject=${encodeURIComponent('TROY privacy request')}">${esc(state.email)}</a>` : 'the address on the <a href="/contact" data-link>Contact</a> page';
    return `
      <div class="container page-head"><h1>Privacy &amp; safety</h1><p>The short version: no accounts, no ads and no page-view analytics. Feedback and technical data are described below.</p></div>
      <div class="container prose">
        <h2>Who runs TROY</h2>
        <p>${state.owner ? `TROY is run by ${esc(state.owner)}. ` : ''}You can reach us at ${mail}.</p>
        <h2>What we collect, and why</h2>
        <ul>
          <li><b>Feedback you send.</b> Your message, the type and star rating you chose, your email only if you type it, the page path (without query or fragment). We use it to read it, improve TROY and reply to you.</li>
          <li><b>Technical data.</b> To keep the site running and stop abuse, our server briefly counts requests per internet address (in memory, expired after one minute and cleared within about 90 seconds), and our hosting company, Render, processes server logs that include your internet address.</li>
          <li><b>Items in your own browser.</b> Your saved paintings and collections, theme, the date you last saw the introduction and daily-visit streak are kept in your browser (local storage). We cannot see them. Clear this site’s data in your browser settings to erase them.</li>
        </ul>
        <h2>Who we share it with</h2>
        <ul>
          <li><b>Museums and image sources.</b> Your browser may load images directly from The Metropolitan Museum of Art, The Cleveland Museum of Art and Wikimedia Commons. These providers can see your internet address. For painting requests, your browser may also send TROY’s origin (the site address without the page path, search terms or shared collection).</li>
          <li><b>Render</b> (hosting), as described above.</li>
          <li><b>Feedback delivery.</b> Your feedback is sent through Web3Forms to our email inbox. Web3Forms and our email provider process the submission, including your optional email address. See the <a href="https://web3forms.com/privacy" target="_blank" rel="noopener noreferrer">Web3Forms privacy policy</a>.</li>
          <li>We do not sell your information and we do not use it for advertising. The text font is hosted by TROY itself, so Google is not contacted.</li>
        </ul>
        <h2>How long we keep it</h2>
        <ul>
          <li><b>Feedback:</b> New submissions are not stored on TROY’s server. Web3Forms retains submissions under its policy (up to three years, or a shorter period if configured). Inbox copies are kept as needed to handle feedback. You can request deletion of copies we control.</li>
          <li><b>Server logs:</b> kept by Render under its own rules.</li>
          <li><b>Items in your browser:</b> until you clear them.</li>
        </ul>
        <h2>Your rights and how to use them</h2>
        <p>We have no accounts. Feedback and technical data are described above. You can ask us what we hold, ask us to correct it, or ask us to delete it. Email ${mail} with roughly when you sent it and the email address you used (if any), and we will reply and act on it. You can also complain to your local data protection authority.</p>
        <h2>Children</h2>
        <p>TROY has no accounts, does not ask anyone’s age, and does not knowingly collect personal information from children. The gallery shows historic artworks, and some show nudity, violence or religious scenes, as museums do. If a child has sent us feedback with personal details, email us and we will delete it.</p>
        <h2>Safety</h2>
        <ul>
          <li>TROY does not include advertising or page-view analytics scripts.</li>
          <li>Links to the museums open in a new tab and cannot control this page.</li>
          <li>Share links contain painting numbers and may include a collection name. Collection names are free text in the URL. Leave personal or sensitive information out of names you share.</li>
          <li>Imported files are checked before use. Only a TROY export file is accepted.</li>
          <li>Only a TROY server administrator can change what the gallery shows.</li>
        </ul>
        <h2>Contact, and paintings that should not be here</h2>
        <p>See <a href="/contact" data-link>Contact</a>. If a painting should not be shown, tell us its page address and we will review and remove it.</p>
        <p class="muted">Changes to this policy appear on this page.</p>
      </div>`;
  }
  function termsView() {
    return `
      <div class="container page-head"><h1>Terms of use</h1></div>
      <div class="container prose">
        <p>TROY is a free gallery for looking at paintings. By using it you agree to these plain terms.</p>
        <h2>Content</h2>
        <p>Images come from museum open-access collections and Wikimedia Commons. Painting details come from museums and Wikidata and may contain errors. Each painting links to its sources. See <a href="/about" data-link>About</a> for more on the collection.</p>
        <h2>Use</h2>
        <p>You may look, save, share links and print for your own use. Please do not overload the site with automated requests. The image of a painting may have its own licence. Before reusing an image, check the linked source for its terms and any required credit, especially if TROY has no rights information.</p>
        <h2>No guarantees</h2>
        <p>TROY is provided as it is, without promises that it will always be available or free of errors. Links to other websites are for your convenience; we do not control them.</p>
        <h2>Changes</h2>
        <p>These terms may be updated from time to time. The latest version is always on this page.</p>
      </div>`;
  }
  function contactView() {
    const mail = (subject, body) => `mailto:${state.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    return `
      <div class="container page-head"><h1>Contact</h1><p>Questions, a wrong detail, or a painting that should not be here? We read every message.</p></div>
      <div class="container prose">
        ${state.email
          ? `<p><a class="btn btn-primary" href="${esc(mail('TROY: question', ''))}">Email ${esc(state.email)}</a></p>`
          : '<p class="muted">The contact address has not been set up yet. (Site owner: set <code>TROY_EMAIL</code> and restart the server.)</p>'}
        <p><a class="btn" href="/feedback" data-link>Send feedback</a></p>
        <h2>Report a painting</h2>
        <p>Open the painting, copy its link, and send it with a short note: wrong information, broken image, or a rights concern. Every painting window also has a “Report a problem” link that fills this in for you.</p>
        <h2>Common questions</h2>
        <p><strong>Why is a famous painting missing?</strong> TROY draws from museum open-access collections and Wikimedia Commons. A painting may be missing if those sources have no suitable image.</p>
        <p><strong>How do I remove my saves?</strong> They live only in your browser. Delete a collection on the Saves page, or clear this site’s data in your browser settings.</p>
        <p><strong>The page looks wrong or won’t load.</strong> Refresh with Ctrl+F5. If it still fails, tell us your browser and what you saw.</p>
        <p><strong>Is my data safe?</strong> See what TROY collects and how it is used in <a href="/privacy" data-link>Privacy &amp; safety</a>.</p>
      </div>`;
  }


  /* ---------- Legends (local trial section; text lives in data/legends.json) ---------- */
  const vf = (t) => esc(t).replace(/\[VERIFY[^\]]*\]/g, (m) => `<mark class="verify">${m}</mark>`);   // makes [VERIFY] notes easy to spot
  const paras = (t) => String(t || '').split(/\n\s*\n/).filter(Boolean).map((x) => `<p>${vf(x)}</p>`).join('');
  const notWritten = '<p class="muted">Not written yet. <mark class="verify">[VERIFY]</mark></p>';
  const legendCovers = new Set(['cyclops', 'dragons-saint-george', 'kraken', 'leviathan', 'medusa', 'minotaur']);
  function legendsView() {
    return `<div class="container"><div class="page-head" style="padding-bottom:24px"><h1>Legends</h1><p>Where old stories about monsters and myths came from, what the sources say, and what we know today.</p></div>
      <div class="toolbar legend-toolbar" id="legend-toolbar"><div class="q-wrap"><input class="field" id="lq" type="search" autocomplete="off" placeholder="Search legends, monsters, myths…" aria-label="Search legends"></div></div>
      <p class="muted legend-count" id="legend-count" aria-live="polite"></p>
      <div class="legend-grid" id="legend-list"><p class="muted">Loading…</p></div></div>`;
  }
  async function fillLegends() {
    const box = $('#legend-list'); if (!box) return;
    try {
      const list = await searchLegends();
      const plate = (e) => {
        const paintings = (e.relatedPaintingIds || []).map((id) => state.byId?.get(id)).filter(Boolean);
        const ps = [...paintings, ...(e.artworks || []).map((work) => ({ ...work, thumb: work.image }))];
        const main = ps[0];
        const art = legendCovers.has(e.slug)
          ? `<div class="lp-main"><img src="/legend-covers/${e.slug}.webp" alt="" loading="lazy" decoding="async"></div>`
          : main
          ? `<div class="lp-main">${cardPicture(main)}</div>${ps.length > 1 ? `<div class="lp-more">${ps.slice(1, 4).map(p => cardPicture(p)).join('')}</div>` : ''}`
          : '<div class="lp-main lp-empty"><span>Artwork not chosen yet</span></div>';
        return `<a class="legend-plate" href="/legends/${esc(e.slug)}" data-link>
          <div class="lp-art">${art}</div>
          <div class="lp-text"><span class="legend-label">${esc(e.label || 'Legend')}</span><h3>${esc(e.title)}</h3>
            <p class="lp-sum">${vf(e.summary)}</p>${e.legend ? `<p class="lp-body">${vf(e.legend)}</p>` : ''}<span class="lp-go">Read the full story →</span></div></a>`;
      };
      const searchable = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
      const hasArt = (entry) => Boolean(entry.artworks?.length || entry.relatedPaintingIds.some((id) => state.byId?.has(id)));
      const status = $('#legend-count');
      const show = (w) => {
        const t = searchable(w.trim());
        const hits = t ? list.filter((e) => searchable(`${e.title} ${e.tradition} ${e.label} ${e.summary} ${e.legend}`).includes(t)) : list;
        const groups = new Map();
        for (const entry of hits) {
          const group = entry.tradition || 'Legends';
          if (!groups.has(group)) groups.set(group, []);
          groups.get(group).push(entry);
        }
        box.innerHTML = hits.length ? [...groups].map(([name, entries]) => {
          entries.sort((a, b) => Number(hasArt(b)) - Number(hasArt(a)));
          return `<section class="legend-group"><h2>${esc(name)}</h2>${entries.map(plate).join('')}</section>`;
        }).join('') : '';
        if (status) status.textContent = hits.length ? '' : 'No legends match your search.';
        watchImages(box);
      };
      const input = box.closest('.container').querySelector('#lq') || $('#lq');
      if (!box.isConnected || !input) return;
      show(input.value);
      // Same behaviour as Explore: the page search box and a box in the top bar mirror each other.
      const lq = $('#lq'), tb = $('#legend-toolbar'), hwrap = $('#hdr-search'), old = $('#hq');
      if (lq && old && hwrap) {
        const hq = old.cloneNode(true); old.replaceWith(hq);             // drop any Explore listeners on the top-bar box
        const oldPh = hq.placeholder; hq.placeholder = 'Search legends…';
        lq.addEventListener('input', (e) => { hq.value = e.target.value; show(e.target.value); });
        hq.addEventListener('input', (e) => { lq.value = e.target.value; show(e.target.value); });
        if ('IntersectionObserver' in window && tb) {
          const io = new IntersectionObserver(([en]) => {
            const away = !en.isIntersecting && en.boundingClientRect.top < 0;
            if (away) hq.value = lq.value;
            hwrap.hidden = !away; document.body.classList.toggle('hdr-searching', away);
          }, { rootMargin: '-72px 0px 0px 0px' });
          io.observe(tb);
          state.cleanup = () => { io.disconnect(); hwrap.hidden = true; document.body.classList.remove('hdr-searching'); hq.value = ''; hq.placeholder = oldPh; };
        }
      } else { input.addEventListener('input', () => show(input.value)); }
    } catch { box.innerHTML = '<p class="muted">Could not load the entries.</p>'; }
  }
  const legendEditions = {
    cyclops: {
      figure: 'The single eye',
      observation: 'An oversized brow frames the eye. In stone, that single opening holds your attention just as the giant’s gaze does in Redon’s painting.',
      setting: 'The cave at dawn',
      context: 'In Homer’s story, Odysseus and his crew wait until the sheep are let out. They cling beneath the animals as the blinded Polyphemus feels along their backs.',
      hero: '/legend-cyclops-painted-cutout.webp',
      sketch: '/legend-cyclops-graphite-figure.webp',
      connector: '/medusa-olive-study.webp',
      deck: 'A giant keeps watch over a cave. Odysseus has to get past him.',
      sculpture: '/legend-cyclops-stone.webp',
      heroAlt: 'Painted portrait of Polyphemus with a single central eye and a windswept beard',
      sculptureAlt: 'Imagined marble bust of Polyphemus with a single eye and a carved beard',
      settingAlt: 'Imagined rocky island shore with sheep leaving a cavern at dawn'
    },
    minotaur: {
      figure: 'The bull of Crete',
      observation: 'Look at the curve from the horns to the shoulders. In stone, the bull’s heavy head and the human torso feel as though they were always one form.',
      setting: 'The Labyrinth',
      context: 'Ariadne’s thread turns a place designed to trap people into a route that can be retraced. Follow the line back from the centre.',
      hero: '/legend-minotaur-painted.webp',
      sketch: '/legend-minotaur-graphite.webp',
      sculpture: '/legend-minotaur-stone.webp',
      heroAlt: 'Painted close-up of a dark bull-headed Minotaur turning toward the viewer',
      sculptureAlt: 'Contemporary limestone-style bust of the Minotaur',
      settingAlt: 'Imagined stone labyrinth with Ariadne’s red thread winding through it'
    },
    kraken: {
      figure: 'Below the surface',
      observation: 'Follow the carved arms from the mantle to the tips. The deep gaps between the coils give the stone the movement of something rising through water.',
      setting: 'When the water turns',
      context: 'The empty water is the most unsettling part of Pontoppidan’s account. The danger announces itself through the movement of the sea.',
      hero: '/legend-kraken-painted.webp',
      sketch: '/legend-kraken-graphite.webp',
      sculpture: '/legend-kraken-stone.webp',
      heroAlt: 'Painted Kraken with curling blue-green arms and a copper eye',
      sculptureAlt: 'Contemporary limestone-style sculpture of a Kraken with coiled arms',
      settingAlt: 'A small sailing ship beside a disturbance in the northern sea'
    },
    'dragons-saint-george': {
      figure: 'Knight and dragon',
      observation: 'Look at the space beneath the horse. The dragon curls into that opening, while the diagonal lance draws your eye down from the rider to the creature.',
      setting: 'Outside Silene',
      context: 'The princess’s belt is easy to miss. In the Golden Legend, she uses it to lead the dragon into town after George subdues it.',
      hero: '/legend-george-painted.webp',
      sketch: '/legend-george-graphite.webp',
      sculpture: '/legend-george-stone.webp',
      heroAlt: 'Painting of Saint George in chainmail beside a coiling dragon',
      sculptureAlt: 'Contemporary limestone-style sculpture of Saint George on horseback above a dragon',
      settingAlt: 'An imagined city gate at Silene with a belt and the shadow of a dragon'
    },
    leviathan: {
      figure: 'The twisting serpent',
      observation: 'Follow the scales down the neck. The serpent’s body loops back into the carved waves, making it hard to tell where the creature ends and the sea begins.',
      setting: 'The unmeasured sea',
      context: 'Job measures human power against a creature that cannot be caught. Psalm 104 places the same creature in a sea full of life.',
      hero: '/legend-leviathan-user-cover.png',
      sketch: '/legend-leviathan-graphite.webp',
      sculpture: '/legend-leviathan-stone.webp',
      heroAlt: 'Coiled blue-green sea dragon with bronze fins and a closed jaw',
      sculptureAlt: 'Contemporary limestone-style sculpture of Leviathan curling over carved waves',
      settingAlt: 'An imagined sea with a vast serpentine form beneath its currents'
    }
  };

  function legendEdition(e, edition) {
    const hero = edition.hero || `/legend-${e.slug}.webp`;
    return `
      <section class="medusa-poster${edition.connector ? "" : " legend-edition-poster"}" aria-labelledby="legend-edition-title">
        ${edition.connector ? `<img class="medusa-connector" src="${esc(edition.connector)}" alt="" decoding="async">` : ""}
        <div class="medusa-poster-copy">
          <a class="medusa-poster-back" href="/legends" data-link>← TROY legends</a>
          <img class="medusa-underdrawing" src="${edition.sketch || hero}" alt="" decoding="async">
          <div class="medusa-poster-title">
            <p class="medusa-poster-label">${esc(e.tradition)}</p>
            <h1 id="legend-edition-title">${esc(e.title)}</h1>
            <p class="medusa-poster-deck">${esc(edition.deck || e.summary)}</p>
            <a class="medusa-poster-enter" href="#medusa-images">Enter the story <span aria-hidden="true">↓</span></a>
          </div>
        </div>
        <figure class="medusa-poster-figure"><img src="${hero}" alt="${esc(edition.heroAlt)}" fetchpriority="high"></figure>
      </section>
      <button class="medusa-menu" type="button" aria-expanded="false" aria-controls="medusa-site-header">Menu</button>
      <section class="medusa-spread medusa-sculpture legend-edition-study" id="medusa-images" aria-labelledby="legend-edition-study">
        <figure class="medusa-scene-art"><img src="${edition.sculpture || hero}" alt="${esc(edition.sculptureAlt || edition.heroAlt)}" loading="lazy" decoding="async"></figure>
        <div class="medusa-scene-copy">
          <p class="medusa-credit">${edition.sculpture ? 'Contemporary sculptural interpretation' : 'Contemporary illustration'}</p>
          <h2 id="legend-edition-study">${esc(edition.figure)}</h2>
          <p>${esc(edition.observation)}</p>
          <a href="#medusa-description">Read the story ↓</a>
        </div>
      </section>
      <section class="medusa-spread medusa-discovery" aria-labelledby="legend-edition-setting">
        <div class="medusa-scene-copy">
          <h2 id="legend-edition-setting">${esc(edition.setting)}</h2>
          <p>${esc(edition.context)}</p>
        </div>
        <figure class="medusa-scene-art">
          <img src="/legend-${e.slug}-scene.jpg" alt="${esc(edition.settingAlt)}" loading="lazy" decoding="async">
          <figcaption>Artistic interpretation</figcaption>
        </figure>
      </section>`;
  }

  function legendView() { return '<div class="container" id="legend-page"><p class="muted" style="padding-block:60px">Loading…</p></div>'; }
  async function fillLegend(slug) {
    const box = $('#legend-page'); if (!box) return;
    let e;
    try { const r = await fetch(`/api/legends/${encodeURIComponent(slug)}`); if (!r.ok) throw new Error(); e = await r.json(); }
    catch { box.innerHTML = '<div class="empty">Entry not found. <a href="/legends" data-link>See all legends</a></div>'; return; }
    if (!box.isConnected) return;
    document.title = state.title = `${e.title} · TROY`;
    const rel = e.relatedPaintingIds.map((id) => state.paintings.find((p) => p.id === id)).filter(Boolean);
    setCtx(rel);
    const museumArt = (e.artworks || []).map((work) => `<figure class="legend-museum-work">
      <a href="${esc(work.url)}" target="_blank" rel="noopener noreferrer">
        ${cardPicture({ thumb: work.image, title: work.title })}
      </a>
      <figcaption>
        <a href="${esc(work.url)}" target="_blank" rel="noopener noreferrer">${esc(work.title)} ↗</a>
        <p class="muted">${esc([work.artist, work.date, work.medium].filter(Boolean).join(" · "))}</p>
        <p class="muted">${esc(work.museum)} · ${work.licenseUrl ? `<a href="${esc(work.licenseUrl)}" target="_blank" rel="noopener noreferrer">${esc(work.rights)}</a>` : esc(work.rights)}</p>
        ${work.note ? `<p>${esc(work.note)}</p>` : ""}
      </figcaption>
    </figure>`).join("");
    const src = e.sources.length
      ? `<ul class="legend-sources">${e.sources.map((x) => `<li>${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.title || x.url)} ↗</a>` : esc(x.title)}</li>`).join('')}</ul>`
      : '<p class="muted">No sources added yet. <mark class="verify">[VERIFY]</mark></p>';
    const isMedusa = slug === "medusa";
    const edition = legendEditions[slug];
    const illustrated = isMedusa || Boolean(edition);
    box.classList.toggle("medusa-story", illustrated);
    if (edition) box.dataset.legendEdition = slug;
    box.innerHTML = `${isMedusa ? `
      <section class="medusa-poster" aria-labelledby="medusa-title">
        <img class="medusa-connector" src="/medusa-olive-study.webp" alt="" decoding="async">
        <div class="medusa-poster-copy">
          <a class="medusa-poster-back" href="/legends" data-link>← TROY legends</a>
          <img class="medusa-underdrawing" src="/medusa-graphite-drapery.webp" alt="" decoding="async">
          <div class="medusa-poster-title">
            <p class="medusa-poster-label">Greek mythology</p>
            <h1 id="medusa-title">Medusa</h1>
            <p class="medusa-poster-deck">A gaze that turns<br>the living to stone.</p>
            <a class="medusa-poster-enter" href="#medusa-images">Enter the story <span aria-hidden="true">↓</span></a>
          </div>
        </div>
        <figure class="medusa-poster-figure">
          <img src="/medusa-painted-portrait.webp" alt="Close-up of Medusa’s painted face and blue and green serpents" fetchpriority="high">
        </figure>
      </section>
      <button class="medusa-menu" type="button" aria-expanded="false" aria-controls="medusa-site-header">Menu</button>
      <section class="medusa-spread medusa-sculpture" id="medusa-images" aria-labelledby="medusa-sculpture-title">
        <figure class="medusa-scene-art">
          <img src="/medusa-marble-bust.png" alt="An imagined marble bust of Medusa, with carved serpents in her hair" loading="lazy" decoding="async">
        </figure>
        <div class="medusa-scene-copy">
          <p class="medusa-credit">Contemporary illustration</p>
          <h2 id="medusa-sculpture-title">The imagined face</h2>
          <p>Look at the eyes. The blank stone gives the gaze its force, even though there are no pupils to meet yours.</p>
          <a href="#medusa-description">Read the story ↓</a>
        </div>
      </section>
      <section class="medusa-spread medusa-discovery" aria-labelledby="medusa-discovery-title">
        <div class="medusa-scene-copy">
          <p class="medusa-credit">Corfu · 1911</p>
          <h2 id="medusa-discovery-title">Unearthed</h2>
          <p>In 1911, excavators near the monastery of Aghioi Theodoroi uncovered the Temple of Artemis’s stone pediment, with the Gorgon at its centre. It is now displayed at the Archaeological Museum of Corfu.</p>
          <a href="https://www.hh.gr/en/destinations/corfu-museum/" target="_blank" rel="noopener noreferrer">See the museum’s account ↗</a>
        </div>
        <figure class="medusa-scene-art">
          <img src="/medusa-marble-corfu.jpg" alt="Artistic interpretation of the discovery of the Gorgon pediment" loading="lazy" decoding="async">
          <figcaption>Artistic interpretation</figcaption>
        </figure>
      </section>` : edition ? legendEdition(e, edition) : `<div class="page-head" style="padding-bottom:24px"><p class="eyebrow"><a href="/legends" data-link>← All legends</a></p>
        <p class="legend-label">${esc(e.label || "Legend")}</p><h1>${esc(e.title)}</h1></div>`}
      ${illustrated ? '<div class="medusa-editorial">' : ""}
      <div class="prose legend-prose${illustrated ? " medusa-description" : ""}"${illustrated ? ' id="medusa-description"' : ""}>

        ${slug === "medusa" ? `<h2>Why the shield matters</h2>${paras(e.inArt)}` : ""}
        <h2>The legend</h2>${paras(e.legend) || notWritten}
        <h2>Where it first appears</h2>${paras(e.origins) || notWritten}
        <h2>What later turned up, and what we know today</h2>${paras(e.today) || notWritten}
        ${slug === "medusa" ? "" : `<h2>In art and writing</h2>${paras(e.inArt) || notWritten}`}
      </div>
      ${illustrated ? `
        <aside class="medusa-artworks" aria-labelledby="medusa-artworks-title">
          <h2 id="medusa-artworks-title">Related artwork</h2>
          ${rel.map(p => `<figure class="medusa-artwork">
            <a href="/painting/${esc(p.id)}" data-open="${esc(p.id)}">${cardPicture(p)}</a>
            <figcaption><a href="/painting/${esc(p.id)}" data-open="${esc(p.id)}">${esc(p.title)} ↗</a><p>${esc(p.artist)}</p></figcaption>
          </figure>`).join('')}
          ${museumArt ? `<div class="legend-museum-grid">${museumArt}</div>` : ""}
          ${rel.length || museumArt ? "" : '<p class="muted">No related artwork chosen yet. <mark class="verify">[VERIFY]</mark></p>'}
        </aside>
      </div>` : `
        <h2 class="legend-h">Related artwork</h2>
        ${rel.length ? `<div class="masonry" id="grid">${rel.map(card).join("")}</div>` : ""}
        ${museumArt ? `<div class="legend-museum-grid">${museumArt}</div>` : ""}
        ${rel.length || museumArt ? "" : '<p class="muted">No related artwork chosen yet. <mark class="verify">[VERIFY]</mark></p>'}
      `}
      <div class="prose legend-prose"><h2>Sources</h2>${src}${e.imageCredit ? `<p class="muted">Image credit: ${vf(e.imageCredit)}</p>` : ''}</div>`;
    if (illustrated) state.cleanup = window.mountMedusaStory?.(box);
    watchImages(view); syncSaves();
  }

  let legendRequest;
  function searchLegends() {
    legendRequest ??= fetch('/api/legends').then((response) => {
      if (!response.ok) throw new Error('Could not load legends');
      return response.json();
    }).catch((error) => { legendRequest = null; throw error; });
    return legendRequest;
  }

  /* Explore (and Saves: the same grid for Saved + your collections) */
  const SORTS = [['', 'Mixed (new every visit)'], ['old', 'Oldest first'], ['new', 'Newest first'], ['artist', 'Artist A–Z']];
  const shuffleKey = new Map();
  function sortList(list, mode) {
    const out = [...list];
    if (mode === 'old') out.sort((a, b) => (a.year || 9999) - (b.year || 9999));
    else if (mode === 'new') out.sort((a, b) => (b.year || 0) - (a.year || 0));
    else if (mode === 'artist') out.sort((a, b) => (a.artist || '~').localeCompare(b.artist || '~') || (a.year || 0) - (b.year || 0));
    else { out.forEach((p) => { if (!shuffleKey.has(p.id)) shuffleKey.set(p.id, Math.random()); }); out.sort((a, b) => shuffleKey.get(a.id) - shuffleKey.get(b.id)); }
    return out;
  }

  function collectionBar() {
    if (!colById(state.col) && state.col !== 'saves') state.col = 'saves';
    const tabs = [['saves', 'Saved'], ...state.cols.map((c) => [c.id, c.name])];
    return `
      <div class="col-bar" role="group" aria-label="Collections">${tabs.map(([id, n]) => `<button class="tab" data-col="${esc(id)}" aria-pressed="${state.col === id}">${esc(n)}</button>`).join('')}<button class="tab tab-new" id="col-new">+ New collection</button></div>
      <div class="col-actions">
        <button class="btn" data-slideshow>Slideshow</button>
        <button class="btn" id="col-share">Copy share link</button>
        ${state.col !== 'saves' ? '<button class="btn" id="col-rename">Rename</button><button class="btn" id="col-del">Delete</button>' : ''}
      </div>`;
  }
  const backupBox = () => `
    <section class="backup">
      <h2>Take your collections with you</h2>
      <p class="muted">There are no accounts, so everything lives in this browser. Export a file and import it on another device to move your saves and collections.</p>
      <div class="col-actions"><button class="btn" id="col-export">Export file</button><label class="btn" for="col-import">Import file</label><input type="file" id="col-import" accept="application/json,.json" hidden><span class="muted" id="backup-msg" aria-live="polite"></span></div>
    </section>`;

  function exploreView(savedPage = false) {
    if (!state.paintings.length) return emptyGallery();
    const f = state.filters;
    const centuries = [...new Set(state.paintings.map((p) => centuryOf(p.year)).filter(Boolean))].sort((a, b) => a - b);
    const nats = [...new Set(state.paintings.map((p) => p.nationality).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const regions = [...new Set(state.paintings.map((p) => p.region).filter(Boolean))].sort();
    const museums = [...new Set(state.paintings.map((p) => p.museum).filter(Boolean))].sort();
    return `
      <div class="container">
        <div class="page-head" style="padding-bottom:24px"><h1>${savedPage ? 'My saves' : 'Explore'}</h1>${savedPage ? '<p>Kept on this device only.</p>' : '<p>Follow your curiosity. Discover something worth spending time with.</p>'}</div>
        ${savedPage ? collectionBar() : `
        <div class="toolbar lab-explore-tools">
          <div class="q-wrap"><input class="field" id="q" type="search" autocomplete="off" placeholder="Search paintings, artists, subjects…" aria-label="Search" value="${esc(f.q)}"><div class="sugg" id="sugg" hidden></div></div>
                    <select class="field" id="sort" aria-label="Sort">${SORTS.map(([v, l]) => `<option value="${v}"${v === f.sort ? ' selected' : ''}>${l}</option>`).join('')}</select>
<details class="lab-refine"${f.century || f.region || f.nat || f.museum || f.masters || f.savedOnly ? ' open' : ''}>
<summary>Refine your discovery</summary>
<div class="lab-refine-grid">
<select class="field" id="century" aria-label="Century"><option value="">All centuries</option>${centuries.map((c) => `<option value="${c}"${String(c) === f.century ? ' selected' : ''}>${ordinal(c)} century</option>`).join('')}</select>
          <select class="field" id="region" aria-label="Region"><option value="">Whole world</option>${regions.map((r) => `<option${r === f.region ? ' selected' : ''}>${esc(r)}</option>`).join('')}</select>
          <select class="field" id="nat" aria-label="Nationality"><option value="">All nationalities</option>${nats.map((n) => `<option${n === f.nat ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>
          ${museums.length > 1 ? `<select class="field" id="museum" aria-label="Museum"><option value="">All museums</option>${museums.map((m) => `<option${m === f.museum ? ' selected' : ''}>${esc(m)}</option>`).join('')}</select>` : ''}

          <button class="btn" id="masters" role="switch" aria-checked="${f.masters}" aria-pressed="${f.masters}" title="Leonardo, Rembrandt, Van Gogh, Monet and other famous painters">Masters only</button>
          <button class="btn" id="savedOnly" role="switch" aria-checked="${f.savedOnly}" aria-pressed="${f.savedOnly}">Saved only</button></div></details>
        </div>
        <div class="tool-row">
          <div class="chips" role="group" aria-label="Colour"><span class="muted">Colour</span>${COLOURS.map(([n, c]) => `<button class="chip" data-colour="${n}" aria-pressed="${f.colour === n}" aria-label="Colour: ${n}" title="${n}"><i style="background:${c}"></i></button>`).join('')}<span class="muted" id="colour-status" aria-live="polite"></span></div>
          <button class="btn" data-slideshow>Slideshow</button>
        </div>`}
        <p class="count" id="count" aria-live="polite"></p>
        <div id="grid"></div>
        ${savedPage ? backupBox() : ''}
      </div>`;
  }

  const card = (p) => `
    <figure class="card">
      <a class="ph" href="/painting/${esc(p.id)}" data-open="${esc(p.id)}" style="aspect-ratio:${p.ratio ? (1 / p.ratio).toFixed(4) : '0.8'}" aria-label="Open ${esc(p.title)}">
        ${cardPicture(p)}
      </a>
      <figcaption>
        <div><a class="t" href="/painting/${esc(p.id)}" data-open="${esc(p.id)}">${esc(p.title)}</a><span class="m">${esc([p.artist, p.date].filter(Boolean).join(' · '))}</span></div>
        <button class="icon-btn" data-save="${esc(p.id)}" aria-pressed="${isSaved(p.id)}" aria-label="${isSaved(p.id) ? 'Remove from saves' : 'Save painting'}">${bookmark}</button>
      </figcaption>
    </figure>`;

  // Only the DOM is paged. Keep the complete, ordered result for navigation.
  function batches(root, list, size, key, markup, label, onMore) {
    root.replaceChildren();
    if (root.nextElementSibling?.classList.contains('show-more')) root.nextElementSibling.remove();
    const limit = state.limits[key] || size;
    let end = 0;
    function append() {
      const batch = list.slice(end, end + size);
      root.insertAdjacentHTML('beforeend', markup(batch));
      end += batch.length;
    }
    while (end < list.length && end < limit) append();
    if (end >= list.length) return;

    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'btn show-more';
    more.textContent = 'Show more';
    if (label) more.setAttribute('aria-label', 'Show more ' + label);
    more.addEventListener('click', () => {
      const y = window.scrollY;
      const start = end;
      append();
      state.limits[key] = end;
      if (end >= list.length) more.remove();
      if (window.scrollY !== y) window.scrollTo({ top: y, behavior: 'instant' });
      onMore?.(start);
    });
    root.after(more);
  }

  function paintingBatches(grid, list) {
    // Columns rebalance when cards are added. Give each batch its own columns.
    batches(grid, list, 24, 'grid', batch =>
      `<div class="masonry">${batch.map(card).join('')}</div>`);
    const show = $('[data-slideshow]', view);
    if (show) show.disabled = !list.length;
  }

  function wireExplore(savedPage) {
    const grid = $('#grid'); if (!grid) return;
    const f = state.filters;
    watchImages(grid);
    let rendered = false;
    const hay = (p) => `${p.title} ${p.artist} ${p.medium || ''} ${p.nationality} ${p.region || ''} ${p.museum || ''} ${p.date}`.toLowerCase();
    const update = (reset = true) => {
      if (reset) state.limits = {};
      const members = savedPage ? new Set(currentIds()) : null;
      const terms = searchNormal(f.q).trim().split(/\s+/).filter(Boolean);
      let out = state.paintings.filter((p) => savedPage ? members.has(p.id) :
        (!terms.length || subjectMatches(p, terms, hay(p))) &&
        (!f.century || centuryOf(p.year) === +f.century) &&
        (!f.nat || p.nationality === f.nat) &&
        (!f.region || p.region === f.region) &&
        (!f.museum || p.museum === f.museum) &&
        (!f.masters || p.famous) &&
        (!f.savedOnly || isSaved(p.id)) &&
        (!f.colour || p.colours?.includes(f.colour)));
      if (!savedPage) {
        out = sortList(out, f.sort);
        $('#colour-status').textContent = f.colour && state.paintings.some(p => !p.colours) ? 'Some paintings still need colour data.' : '';
      }
      if (!rendered || reset || out.length !== state.ctx.length || out.some((p, i) => p.id !== state.ctx[i])) {
        setCtx(out);
        paintingBatches(grid, out);
        rendered = true;
      }
      $('#count').textContent = out.length
        ? ''
        : savedPage ? 'Nothing here yet. Tap the bookmark on any painting, or use “Add to collection” in its window.'
          : 'No paintings match your search.';
    };
    state.refresh = () => { if (state.modalId === null) update(false); };
    if (!savedPage) {
      const q = $('#q'), sg = $('#sugg');
      const oldHq = $('#hq'), oldHsg = $('#hsugg');
      const hq = oldHq.cloneNode(true), hsg = oldHsg.cloneNode(false);
      oldHq.replaceWith(hq); oldHsg.replaceWith(hsg);
      hq.placeholder = 'Search paintings…'; hsg.hidden = true;
      const hwrap = $('#hdr-search'), tb = $('.toolbar');
      let t;
      const suggest = (sgEl = sg) => {
        const w = f.q.trim().toLowerCase();
        if (w.length < 2) { sgEl.hidden = true; return; }
        const arts = [...new Set(state.paintings.map((p) => p.artist).filter((a) => a && a.toLowerCase().includes(w)))].slice(0, 4);
        const titles = state.paintings.filter((p) => p.title.toLowerCase().includes(w)).slice(0, 4).map((p) => p.title);
        const items = [...arts.map((a) => ['Artist', a]), ...titles.map((x) => ['Title', x])];
        sgEl.innerHTML = items.map(([k, v]) => `<button type="button" class="sg-item" data-sg="${esc(v)}"><span>${k}</span>${esc(v)}</button>`).join('');
        sgEl.hidden = !items.length;
      };
      // The page search box and the one in the top bar are the same search: they mirror each other.
      const wire = (input, sgEl, other) => {
        const wrap = input.parentElement;

        input.addEventListener('input', (e) => {
          f.q = e.target.value;
          other.value = f.q;
          clearTimeout(t);
          t = setTimeout(update, 120);
          suggest(sgEl);
        });

        wrap.addEventListener('focusout', () => {
          setTimeout(() => {
            if (!wrap.contains(document.activeElement)) {
              sgEl.hidden = true;
            }
          }, 0);
        });

        wrap.addEventListener('keydown', (e) => {
          if (sgEl.hidden) return;

          const items = [...sgEl.querySelectorAll('[data-sg]')];
          const n = items.indexOf(document.activeElement);

          if (e.key === 'Escape') {
            e.preventDefault();
            input.focus();
            sgEl.hidden = true;
          }

          if (!items.length) return;

          if (e.key === 'ArrowDown') {
            e.preventDefault();
            items[(n + 1) % items.length].focus();
          }

          if (e.key === 'ArrowUp') {
            e.preventDefault();
            items[n <= 0 ? items.length - 1 : n - 1].focus();
          }
        });

        sgEl.addEventListener('pointerdown', (e) => {
          if (e.target.closest('[data-sg]')) {
            e.preventDefault();
          }
        });

        sgEl.addEventListener('click', (e) => {
          const b = e.target.closest('[data-sg]');
          if (!b) return;

          clearTimeout(t);
          f.q = b.dataset.sg;
          q.value = f.q;
          hq.value = f.q;
          input.focus();
          sgEl.hidden = true;
          update();
        });
      };
      wire(q, sg, hq); wire(hq, hsg, q);
      // When the filters scroll out of sight, a search box slides into the top bar.
      if ('IntersectionObserver' in window && tb) {
        const io = new IntersectionObserver(([en]) => {
          const away = !en.isIntersecting && en.boundingClientRect.top < 0;
          if (away) hq.value = f.q;
          hwrap.hidden = !away; document.body.classList.toggle('hdr-searching', away);
          if (!away) hsg.hidden = true;
        }, { rootMargin: '-72px 0px 0px 0px' });
        io.observe(tb);
        state.cleanup = () => { clearTimeout(t); io.disconnect(); hwrap.hidden = true; hsg.hidden = true; document.body.classList.remove('hdr-searching'); };
      }
      $('#century').addEventListener('change', (e) => { f.century = e.target.value; update(); });
      $('#nat').addEventListener('change', (e) => { f.nat = e.target.value; update(); });
      $('#region').addEventListener('change', (e) => { f.region = e.target.value; update(); });
      $('#museum')?.addEventListener('change', (e) => { f.museum = e.target.value; update(); });
      $('#sort').addEventListener('change', (e) => { f.sort = e.target.value; update(); });
      $('#masters').addEventListener('click', (e) => { f.masters = !f.masters; e.currentTarget.setAttribute('aria-checked', f.masters); e.currentTarget.setAttribute('aria-pressed', f.masters); update(); });
      $('#savedOnly').addEventListener('click', (e) => { f.savedOnly = !f.savedOnly; e.currentTarget.setAttribute('aria-checked', f.savedOnly); e.currentTarget.setAttribute('aria-pressed', f.savedOnly); update(); });
      document.querySelectorAll('[data-colour]').forEach((b) => b.addEventListener('click', () => {
        f.colour = f.colour === b.dataset.colour ? '' : b.dataset.colour;
        document.querySelectorAll('[data-colour]').forEach((x) => x.setAttribute('aria-pressed', x.dataset.colour === f.colour));
        update();
      }));
    }
    update(false);
  }

  /* Shared collection (a link someone sent: /c?n=Name&ids=1,2,3) */
  function decodeSharedCollection() {
    const sp = new URLSearchParams(location.search);
    const ids = new Set();
    for (const raw of (sp.get('ids') || '').split(',')) {
      if (!/^\d+$/.test(raw)) continue;
      const id = canonicalPaintingId(Number(raw));
      if (!Number.isSafeInteger(id) || id <= 0 || !state.byId.has(id)) continue;
      ids.add(id);
      if (ids.size === 500) break;
    }
    return { name: (sp.get('n') || 'Shared collection').slice(0, 60), ids: [...ids] };
  }
  function sharedView() {
    const { name, ids } = decodeSharedCollection();
    const list = ids.map((id) => state.byId.get(id));
    setCtx(list);
    if (!list.length) return '<div class="container empty">This shared collection has no paintings we can show. <a href="/explore" data-link>Explore the gallery</a></div>';
    return `<div class="container"><div class="page-head" style="padding-bottom:24px"><p class="eyebrow">Shared with you</p><h1>${esc(name)}</h1></div>
      <div class="col-actions"><button class="btn btn-primary" id="shared-keep">Keep as my collection</button><button class="btn" data-slideshow>Slideshow</button></div>
      <div class="masonry" id="grid">${list.map(card).join('')}</div></div>`;
  }

  /* Artists index, artist page, timeline (all built from the museum's own fields) */
  const slug = (n) => n.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  // TROY artist collection aliases (preserve existing artist URLs).
  const artistAliases = Object.freeze({
    'joseph-mallord-william-turner': 'j-m-w-turner',
    'joseph-mallord-w-turner': 'j-m-w-turner',
    'caravaggio-michelangelo-merisi': 'caravaggio',
    'michelangelo-merisi-da-caravaggio': 'caravaggio'
  });
  function artistSlug(n) {
    const k = slug(n);
    return Object.prototype.hasOwnProperty.call(artistAliases, k) ? artistAliases[k] : k;
  }
  function artistGroupName(p) {
    const k = artistSlug(p.artist);
    if (k === 'j-m-w-turner') return 'J. M. W. Turner';
    if (k === 'caravaggio') return 'Caravaggio';
    if (k === 'jacques-louis-david') return 'Jacques-Louis David';
    return p.artist;
  }
  function artistGroups() {
    const g = new Map();
    for (const p of state.paintings) {
      if (!p.artist) continue;
      const k = artistSlug(p.artist); if (!k) continue;
      if (!g.has(k)) g.set(k, { slug: k, name: artistGroupName(p), nationality: p.nationality, list: [] });
      g.get(k).list.push(p);
    }
    return [...g.values()].sort((a, b) => (b.list[0].famous ? 1 : 0) - (a.list[0].famous ? 1 : 0) || b.list.length - a.list.length || a.name.localeCompare(b.name));
  }
  // Artist likenesses are installed offline and served from TROY only.
  let portraitIndex = Object.create(null), portraitRequest;
  function loadArtistPortraits() {
    portraitRequest ??= fetch('/artist-portraits.json').then(r => {
      if (!r.ok) throw new Error(String(r.status));
      return r.json();
    }).then(data => {
      if (!data || typeof data !== 'object' || Array.isArray(data)) return;
      portraitIndex = Object.assign(Object.create(null), Object.fromEntries(
        Object.entries(data).filter(([key, p]) => /^[a-z0-9-]+$/.test(key) &&
          p && typeof p.file === 'string' &&
          new RegExp('^/artist-portraits/' + key + '-[a-f0-9]{12}\\.(jpg|png|webp)$').test(p.file))));
    }).catch(() => {});
    return portraitRequest;
  }
  function labArtistPortrait(a) {
    const src = portraitIndex[a.slug]?.file;
    const initials = a.name.trim().split(/\s+/).slice(0, 2).map(n => n[0]).join('');
    const fallback = `<span class="lab-portrait-placeholder" aria-hidden="true"${src ? ' hidden' : ''}>${esc(initials)}</span>`;
    return (src ? `<img data-artist-portrait src="${esc(src)}" alt="" loading="lazy" decoding="async">` : '') + fallback;
  }
  const artistRow = a => `
      <li><a class="artist-row" href="/artist/${a.slug}" data-link>
        <span class="an">${esc(a.name)}</span>
        <span class="am">${esc(a.nationality || '')}</span>
        <span class="at">${labArtistPortrait(a)}</span>
      </a></li>`;

  function artistsView() {
    if (!state.paintings.length) return emptyGallery();
    return `<div class="container"><div class="page-head" style="padding-bottom:24px"><h1>Artists</h1><p>Discover the minds behind the masterpieces.</p></div>
<div class="lab-index-search">
    <input class="field" id="lab-artist-q"
        type="search" autocomplete="off"
        placeholder="Search artists, nationality..."
        aria-label="Search artists">
    <p class="lab-search-count muted"
        aria-live="polite"></p>
</div>
<ul class="artist-list"></ul></div>`;
  }
  function artistView(sl) {
    const a = artistGroups().find((x) => x.slug === artistSlug(sl));
    if (!a) return '<div class="container empty">Artist not found. <a href="/artists" data-link>See all artists</a></div>';
    const list = [...a.list].sort((x, y) => (x.year || 0) - (y.year || 0));
    const bio = list[0].artistBio; setCtx(list);
    return `<div class="container"><div class="page-head" style="padding-bottom:24px"><p class="eyebrow"><a href="/artists" data-link>← All artists</a></p><h1>${esc(a.name)}</h1>${bio ? `<p>${esc(bio)}</p>` : ''}</div>
      <div class="col-actions"><button class="btn" data-slideshow>Slideshow</button></div><div id="grid"></div></div>`;
  }
  function wireArtist() {
    const grid = $('#grid');
    if (!grid) return;
    watchImages(grid);
    paintingBatches(grid, state.ctx.map(id => state.byId.get(id)));
  }
  function timelineView() {
    if (!state.paintings.length) return emptyGallery();
    return `<div class="container"><div class="page-head" style="padding-bottom:24px"><h1>Timeline</h1><p>A journey through centuries of art. Explore each century at your own pace.</p></div>
<div class="lab-index-search">
    <input class="field" id="lab-timeline-q"
        type="search" autocomplete="off"
        placeholder="Search paintings, artists, subjects..."
        aria-label="Search timeline">
    <p class="lab-search-count muted"
        aria-live="polite"></p>
</div>
</div>`;
  }

  /* ---------- router ---------- */

  /* TROY LAB DISCOVERY 13E */

  function wireIndexSearch(input, render) {
    const count = $('.lab-search-count', input.parentElement);
    const update = () => {
      const terms = searchNormal(input.value).trim().split(/\s+/).filter(Boolean);
      count.textContent = render(terms);
    };
    input.value = state.indexQuery;
    input.addEventListener('input', () => {
      state.indexQuery = input.value;
      state.limits = {};
      update();
    });
    update();
  }

  function wireArtists() {
    const root = $('.artist-list', view);
    if (!root) return;
    root.addEventListener('error', e => {
      if (!e.target.matches('img[data-artist-portrait]')) return;
      const initials = e.target.nextElementSibling;
      e.target.remove();
      if (initials) initials.hidden = false;
    }, true);
    const groups = artistGroups();
    wireIndexSearch($('#lab-artist-q'), terms => {
      const results = terms.length ? groups.filter(a => {
        const text = searchNormal([a.name, ...a.list.map(p => p.artist + ' ' + (p.nationality || ''))].join(' '));
        return terms.every(term => text.includes(term));
      }) : groups;
      batches(root, results, 30, 'artists', rows => rows.map(artistRow).join(''));
      return results.length ? '' : 'No artists match your search.';
    });
  }

  const timelineItem = p => `<a class="tl-item" href="/painting/${esc(p.id)}" data-open="${esc(p.id)}" title="${esc(p.title)}">
    ${cardPicture(p, `style="aspect-ratio:${p.ratio ? (1 / p.ratio).toFixed(4) : '0.8'}"`)}<span class="lab-tl-title">${esc(p.title)}</span><span class="lab-tl-date">${esc(p.date || p.year)}</span></a>`;

  function wireTimeline() {
    const input = $('#lab-timeline-q');
    if (!input) return;
    const groups = new Map();
    // Sort once, including BCE works and records without a known year.
    const ordered = [...state.paintings].sort((a, b) => (a.year ?? Infinity) - (b.year ?? Infinity));
    for (const p of ordered) {
      const century = centuryOf(Math.abs(p.year));
      const name = century ? ordinal(century) + ' century' + (p.year < 0 ? ' BCE' : '') : 'Date unknown';
      if (!groups.has(name)) {
        const section = document.createElement('section');
        section.className = 'tl-sec';
        section.innerHTML = `<header class="section-head"><h2>${esc(name)}</h2></header><div class="tl-strip"></div>`;
        input.closest('.container').appendChild(section);
        groups.set(name, { section, strip: $('.tl-strip', section), list: [] });
      }
      groups.get(name).list.push(p);
    }
    wireIndexSearch(input, terms => {
      const matches = [];
      for (const [name, { section, strip, list }] of groups) {
        const results = terms.length ? list.filter(p =>
          subjectMatches(p, terms, [name, p.title, p.artist, p.date, p.year].join(' '))) : list;
        section.hidden = !results.length;
        strip.scrollLeft = 0;
        batches(strip, results, 12, name, batch => batch.map(timelineItem).join(''), 'from ' + name, start => {
          // Measure the actual cards and gaps, and move only this century's row.
          const left = strip.children[start].getBoundingClientRect().left - strip.children[0].getBoundingClientRect().left;
          strip.scrollTo({ left, behavior: motionPreference.matches ? 'instant' : 'smooth' });
        });
        matches.push(...results);
      }
      setCtx(matches);
      return matches.length ? '' : 'No paintings match your search.';
    });
  }

  const PAGES = {
    '/': { title: 'TROY', render: homeView, after: wireHome },
    '/explore': { title: 'Explore · TROY', render: () => exploreView(false), after: () => wireExplore(false) },
    '/saves': { title: 'My saves · TROY', render: () => exploreView(true), after: () => wireExplore(true) },
    '/today': { title: 'Today · TROY', render: todayView, after() { watchImages(view); wireFeaturedImages(); } },
    '/artists': { title: 'Artists · TROY', render: artistsView, after: wireArtists },
    '/timeline': { title: 'Timeline · TROY', render: timelineView, after: wireTimeline },
    '/c': { title: 'Shared collection · TROY', render: sharedView, after: () => watchImages(view) },
    '/about': { title: 'About · TROY', render: aboutView, after() {} },
    '/privacy': { title: 'Privacy & safety · TROY', render: privacyView, after() {} },
    '/terms': { title: 'Terms · TROY', render: termsView, after() {} },
    '/contact': { title: 'Contact · TROY', render: contactView, after() {} },
    '/legends': { title: 'Legends · TROY', render: legendsView, after: fillLegends },
    '/feedback': { title: 'Feedback · TROY', render: feedbackView, after: wireFeedback },
  };

  function renderPage(path, saved) {
    if (path === '/feedback' && state.bgPath && state.bgPath !== '/feedback') { try { sessionStorage.setItem('troy.fbfrom', state.bgPath); } catch { /* ignore */ } }
    state.cleanup?.(); state.cleanup = null; state.refresh = null;
    state.limits = saved?.limits || {};
    state.indexQuery = saved?.query || '';
    if (path === '/explore' && saved) state.filters = saved.filters;
    if (path === '/saves' && saved) state.col = saved.col;
    const am = /^\/artist\/([a-z0-9-]+)$/.exec(path);
    const lm = /^\/legends\/([a-z0-9-]+)$/.exec(path);
    const page = lm ? { title: 'Legends · TROY', render: legendView, after: () => fillLegend(lm[1]) } : am ? { title: 'Artist · TROY', render: () => artistView(am[1]), after: wireArtist } : PAGES[path] || { title: 'Not found · TROY', render: () => '<div class="container empty">Page not found. <a href="/" data-link>Go home</a></div>', after() {} };
    state.bgPath = path; state.title = page.title;
    document.body.classList.toggle('home-page', path === '/');
    if (path === '/') delete document.body.dataset.wash;
    else setGalleryWash(document.body);
    $('#lab-settings').open = false;
    document.title = page.title;
    view.innerHTML = page.render();
    page.after();
    initReveal();
    document.querySelectorAll('[data-nav]').forEach((a) => {
      if (a.dataset.nav === path) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    syncSaves();
  }

  async function route() {
    await ready;
    const path = location.pathname.replace(/\/+$/, '') || '/';
    const m = /^\/painting\/(\d+)$/.exec(path);
    if (path === '/artists') {
      await loadArtistPortraits();
      if ((location.pathname.replace(/\/+$/, '') || '/') !== path) return;
    }
    if (path === '/explore' || path === '/timeline' || (m && state.bgPath === null)) {
      await loadSubjectIndex();
      if ((location.pathname.replace(/\/+$/, '') || '/') !== path) return;
    }
    if (m) {
      const id = canonicalPaintingId(+m[1]);
      if (id !== +m[1]) history.replaceState(history.state, '', '/painting/' + id);
      if (state.bgPath === null) renderPage('/explore'); showModal(id); return;
    }
    const saved = history.state?.gallery;
    const restore = saved?.path === path ? saved : null;
    hideModal();
    if (state.bgPath !== path) renderPage(path, restore);
    if (restore) {
      const refine = $('.lab-refine', view);
      if (refine) refine.open = restore.refine;
      view.querySelectorAll('.tl-strip').forEach((strip, i) => { strip.scrollLeft = restore.strips[i]; });
      window.scrollTo({ top: restore.y, behavior: 'instant' });
    }
  }

  // Keep browsing state on this history entry, without changing any URLs.
  function rememberGallery() {
    if (state.modalId !== null || !$('#grid, .artist-list, .tl-strip', view)) return;
    const gallery = {
      path: state.bgPath, y: window.scrollY, limits: state.limits, query: state.indexQuery,
      filters: state.filters, col: state.col, refine: $('.lab-refine', view)?.open,
      strips: Array.from(view.querySelectorAll('.tl-strip'), strip => strip.scrollLeft)
    };
    history.replaceState({ ...history.state, gallery }, '');
  }

  function navigate(path) {
    if (path !== location.pathname) {
      rememberGallery();
      history.pushState({}, '', path);
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
    return route();
  }
  function openPainting(id) {
    rememberGallery();
    history.pushState({ modal: true }, '', '/painting/' + id);
    route();
  }
  function closeModal() {
    if (history.state && history.state.modal) history.back();
    else { history.replaceState({}, '', state.bgPath && state.bgPath !== '/' ? state.bgPath : (state.bgPath || '/explore')); route(); }
  }


  /* ---------- painting window extras ---------- */
  function relatedHtml(p) {
    const c = centuryOf(p.year);
    const scored = state.paintings.filter((q) => q.id !== p.id).map((q) => {
      let sc = 0;
      if (p.artist && q.artist === p.artist) sc += 4;
      if (p.nationality && q.nationality === p.nationality) sc += 1;
      if (c && centuryOf(q.year) === c) sc += 1;
      return [q, sc + (p.year && q.year ? 1 - Math.min(1, Math.abs(p.year - q.year) / 200) : 0)];
    }).filter(([, sc]) => sc >= 1.5).sort((a, b) => b[1] - a[1]).slice(0, 8);
    if (!scored.length) return '';
    return `<div class="related"><h3>More like this</h3><div class="rel-row">${scored.map(([q]) => `<a href="/painting/${q.id}" data-open="${q.id}" title="${esc(q.title)}">${cardPicture(q)}</a>`).join('')}</div></div>`;
  }

  function wireInfoExtras(p) {
    const pop = $('#col-pop'), addBtn = $('#add-col');
    const renderPop = () => {
      const rows = [['saves', 'Saved', state.saves.has(p.id)], ...state.cols.map((c) => [c.id, c.name, c.ids.includes(p.id)])];
      pop.innerHTML = rows.map(([id, n, on]) => `<button class="pop-item" data-pick="${esc(id)}" aria-pressed="${on}"><span class="tick">${on ? '✓' : ''}</span>${esc(n)}</button>`).join('') + '<button class="pop-item pop-new" data-pick="__new">+ New collection…</button>';
    };
    addBtn.addEventListener('click', () => { renderPop(); pop.hidden = !pop.hidden; addBtn.setAttribute('aria-expanded', !pop.hidden); });
    pop.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pick]'); if (!b) return;
      if (b.dataset.pick === '__new') {
        const c = createCollection(prompt('Name your collection'), [p.id]);
        if (c) { state.col = c.id; flash(addBtn, 'Added', 'Add to collection'); }
      } else toggleInCollection(b.dataset.pick, p.id);
      renderPop();
    });
    $('#print')?.addEventListener('click', () => window.print());
    $('#dl')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Downloading…';
      try {
        await downloadPainting(p);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Download';
      }
    });
  }

  // Only the full painting record has a separate Commons zoom address.
  // Grid images, neighbours and the slideshow never use this URL.
  const detailURL = p => p.zoom || p.image;

  async function downloadPainting(p) {
    const fallback = p.source === 'wikimedia' ? viewURL(p) : p.image;
    for (const url of new Set([detailURL(p), fallback])) {
      try {
        const response = await fetch('/img?u=' + encodeURIComponent(url));
        if (!response.ok) continue;
        const blob = await response.blob();
        if (!blob.size || !blob.type.startsWith('image/')) continue;
        const type = blob.type.split(';')[0];
        const ext = type === 'image/jpeg' ? 'jpg' : type.slice(6);
        download(`${slug(p.title) || 'painting'}-${p.id}.${ext}`, blob, type);
        return;
      } catch { /* Try the page image if the larger file is unavailable. */ }
    }
    window.open(fallback, '_blank', 'noopener');
  }

  function step(d) {
    const ids = ctxIds(), i = ids.indexOf(state.modalId);
    if (state.modalId === null || ids.length < 2) return;
    const n = ids[((i < 0 ? 0 : i) + d + ids.length) % ids.length];
    history.replaceState(history.state, '', `/painting/${n}`);
    route();
  }
  function watchSwipe(el) {
    let x0 = null, y0 = 0;
    el.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
    el.addEventListener('touchend', (e) => {
      if (x0 === null) return;
      const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
    }, { passive: true });
  }

  /* ---------- zoom (wheel / pinch / drag / double-click) ---------- */
  function openZoom(p) {
    closeZoom();
    const el = document.createElement('div'); el.className = 'zoom'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Zoomed painting');
    el.innerHTML = `<img referrerpolicy="origin" alt="${esc(p.title)}" draggable="false" src="${esc(viewURL(p))}"><div class="zoom-ctl"><button data-z="out" aria-label="Zoom out">−</button><button data-z="in" aria-label="Zoom in">+</button><button data-z="reset">Reset</button><button data-z="close" aria-label="Close zoom">✕</button></div><p class="zoom-hint" id="zoom-hint">Scroll or pinch to zoom · drag to move · double-click to toggle</p>`;
    document.body.appendChild(el);
    let img = $('img', el), s = 1, tx = 0, ty = 0;
    const apply = () => { img.style.transform = `translate(${tx}px,${ty}px) scale(${s})`; };
    const zoomAt = (ns, cx, cy) => {
      ns = Math.min(8, Math.max(1, ns));
      const r = el.getBoundingClientRect(), px = cx - r.left - r.width / 2, py = cy - r.top - r.height / 2;
      tx = px - (px - tx) * (ns / s); ty = py - (py - ty) * (ns / s); s = ns;
      if (s === 1) { tx = 0; ty = 0; }
      apply();
    };
    const mid = () => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
    function upgrade(full) {
      const url = detailURL(full);
      if (!url || url === viewURL(full) || full.id !== p.id) return;
      const big = new Image();
      big.referrerPolicy = 'origin';
      big.alt = img.alt;
      big.draggable = false;
      const hint = $('#zoom-hint', el);
      big.onload = () => {
        if (!el.isConnected) return;
        img.replaceWith(big);
        img = big;
        apply();
        hint.textContent = 'Higher resolution · scroll or pinch to zoom · drag to move';
      };
      big.onerror = () => { hint.textContent = 'Showing the web version · scroll or pinch to zoom'; };
      big.src = url;
    }
    upgrade(p);
    const pts = new Map(); let d0 = 0, s0 = 1;
    el.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.zoom-ctl')) return;
      el.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) { const [a, b] = [...pts.values()]; d0 = Math.hypot(a.x - b.x, a.y - b.y); s0 = s; }
    });
    el.addEventListener('pointermove', (e) => {
      const prev = pts.get(e.pointerId); if (!prev) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) { const [a, b] = [...pts.values()]; zoomAt(s0 * Math.hypot(a.x - b.x, a.y - b.y) / d0, (a.x + b.x) / 2, (a.y + b.y) / 2); }
      else if (s > 1) { tx += e.clientX - prev.x; ty += e.clientY - prev.y; apply(); }
    });
    ['pointerup', 'pointercancel'].forEach((ev) => el.addEventListener(ev, (e) => pts.delete(e.pointerId)));
    el.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(s * Math.exp(-e.deltaY * 0.0016), e.clientX, e.clientY); }, { passive: false });
    el.addEventListener('dblclick', (e) => zoomAt(s > 1 ? 1 : 2.6, e.clientX, e.clientY));
    el.addEventListener('click', (e) => {
      const z = e.target.closest('[data-z]');
      if (z) { const [cx, cy] = mid(); ({ in: () => zoomAt(s * 1.5, cx, cy), out: () => zoomAt(s / 1.5, cx, cy), reset: () => zoomAt(1, cx, cy), close: closeZoom })[z.dataset.z](); }
      else if (e.target === el && s === 1) closeZoom();
    });
    state.zoom = { close: closeZoom, upgrade, zoomBy: (k) => { const [cx, cy] = mid(); zoomAt(s * k, cx, cy); }, el };
    $('[data-z="close"]', el).focus();
  }
  function closeZoom() { if (!state.zoom) return; state.zoom.el.remove(); state.zoom = null; }

  /* ---------- slideshow ---------- */
  function startSlideshow(ids) {
    const list = (ids && ids.length ? ids : state.paintings.map((p) => p.id)).map((id) => state.byId.get(id)).filter(Boolean);
    if (!list.length) return;
    closeSlideshow();
    const el = document.createElement('div'); el.className = 'show'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Slideshow');
    el.innerHTML = `<img referrerpolicy="origin" alt=""><div class="show-cap"><strong></strong><span></span></div>
      <div class="show-ctl"><button data-s="prev" aria-label="Previous">‹</button><button data-s="play" aria-label="Pause">❚❚</button><button data-s="next" aria-label="Next">›</button><button data-s="close" aria-label="Close slideshow">✕</button></div>`;
    document.body.appendChild(el);
    const img = $('img', el), strong = $('strong', el), span = $('.show-cap span', el), playBtn = $('[data-s="play"]', el);
    let i = 0, timer = null, playing = true, entered = false;
    const draw = () => {
      const p = list[i]; strong.textContent = p.title; span.textContent = [p.artist, p.date].filter(Boolean).join(' · ');
      img.alt = `${p.title}${p.artist ? ' by ' + p.artist : ''}`;
      const n = list[(i + 1) % list.length]; if (n) preloadPainting(n);
      img.src = viewURL(p);
    };
    const go = (n) => {
      i = (n + list.length) % list.length;
      if (reduceMotion) { draw(); return; }
      img.classList.add('out'); setTimeout(() => { draw(); img.classList.remove('out'); }, 450);
    };
    const arm = () => { clearInterval(timer); if (playing) timer = setInterval(() => go(i + 1), 7000); };
    const toggle = () => { playing = !playing; playBtn.textContent = playing ? '❚❚' : '▶'; playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play'); arm(); };
    const close = () => { clearInterval(timer); el.remove(); state.show = null; document.removeEventListener('fullscreenchange', onFs); if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}); };
    const onFs = () => { if (entered && !document.fullscreenElement) close(); else if (document.fullscreenElement) entered = true; };
    document.addEventListener('fullscreenchange', onFs);
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-s]'); if (!b) return;
      if (b.dataset.s === 'prev') { go(i - 1); arm(); } else if (b.dataset.s === 'next') { go(i + 1); arm(); } else if (b.dataset.s === 'play') toggle(); else close();
    });
    state.show = { close, go: (d) => { go(i + d); arm(); }, toggle };
    draw(); arm();
    el.requestFullscreen?.().catch(() => {});
    $('[data-s="close"]', el).focus();
  }
  function closeSlideshow() { state.show?.close(); }

  /* ---------- painting detail modal ---------- */
  async function showModal(id) {
    id = canonicalPaintingId(id);
    if (state.modalId === id) return;
    if (state.modalId === null) state.lastFocus = document.activeElement;
    hideModal(true);
    state.modalId = id;
    document.body.style.overflow = 'hidden';
    modalRoot.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="m-title">
        <div class="modal-backdrop" data-close></div>
        <article class="modal-panel">
          <button class="icon-btn modal-close" data-close aria-label="Close">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
          </button>
          <div class="modal-media" id="m-media"></div>
          ${ctxIds().length > 1 ? '<button class="m-nav prev" data-step="-1" aria-label="Previous painting">‹</button><button class="m-nav next" data-step="1" aria-label="Next painting">›</button>' : ''}
          <div class="modal-info" id="m-info"><h2 id="m-title">Loading…</h2></div>
        </article>
      </div>`;
    setGalleryWash($('.modal-backdrop', modalRoot));
    $('.modal-close', modalRoot).focus({ preventScroll: true });

    const lite = state.byId.get(id);
    if (lite) fillMedia(lite);
    watchSwipe($('#m-media'));
    { const ids = ctxIds(), i = ids.indexOf(id); // warm the neighbours so stepping feels instant
      [1, -1].forEach((d) => { const n = state.byId.get(ids[(i + d + ids.length) % ids.length]); if (n && i >= 0) preloadPainting(n); }); }
    let p = null;
    try { const r = await fetch(`/api/paintings/${id}`); if (r.ok) p = await r.json(); } catch { /* offline */ }
    if (state.modalId !== id) return; // closed while loading
    if (!p) { $('#m-info').innerHTML = '<h2 id="m-title">Painting not found</h2><p class="muted">We couldn’t load this painting. It may not be in the gallery yet.</p>'; return; }
    if (!lite) fillMedia(p);
    fillInfo(p);
    // A click on the picture can open zoom before the full record arrives.
    state.zoom?.upgrade(p);
    document.title = `${p.title} · TROY`;
  }

  // Both full and grid records use the same Commons size in large views.
  function viewURL(p) {
    const large = p.large || (p.source === 'wikimedia' && p.image);
    // A small TIFF original has no browser-readable 960px rendition.
    // Display its Commons PNG preview and keep the original for download.
    return large && !/\.tiff?$/i.test(large) ? large : p.thumb;
  }

  function preloadPainting(p) {
    const img = new Image();
    img.referrerPolicy = 'origin';
    img.src = viewURL(p);
  }

  function fillMedia(p) {
    state.cur = p;
    $('#m-media').innerHTML = `<button class="zoom-hit" data-zoom aria-label="Zoom in on the painting" title="Click to zoom"><img referrerpolicy="origin" src="${esc(viewURL(p))}" alt="${esc(p.title)}${p.artist ? ' by ' + esc(p.artist) : ''}"></button>`;
  }

  function paintingCredit(p) {
    const link = (url, label) => url
      ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`
      : esc(label);
    const record = link(p.objectURL, p.source === 'wikimedia' ? 'Wikidata' : p.museum || 'Museum record');
    const file = p.sourceImagePage?.startsWith('https://commons.wikimedia.org/wiki/File:') ? p.sourceImagePage : '';
    const onCommons = file || p.source === 'wikimedia';
    const image = onCommons ? link(file || 'https://commons.wikimedia.org', 'Wikimedia Commons') : record;
    const credit = p.imageCredit ? esc(p.imageCredit) + ' · ' : '';
    const licence = /^CC (BY(?:-SA)?) ([234]\.0)$/.exec(p.rights || '');
    const rights = licence
      ? link(`https://creativecommons.org/licenses/${licence[1].toLowerCase()}/${licence[2]}/`, p.rights)
      : esc(p.rights || 'Image rights unconfirmed');
    return `${credit}${image} · ${rights}${onCommons ? '<br>Painting details from ' + record : ''}`;
  }

  function fillInfo(p) {
    // Older Commons credit lines repeat a generic rights claim.
    // Show only the recorded rights and retain individual museum credits.
    const creditLine = /^Public[- ]domain reproduction via Wikimedia Commons$/i.test(p.creditLine) ? '' : p.creditLine;
    const rows = [['Date', p.date], ['Medium', p.medium], ['Dimensions', p.dimensions], ['Nationality', p.nationality], ['Museum', p.museum], ['Credit line', creditLine]]
      .filter(([, v]) => v).map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('');
    $('#m-info').innerHTML = `
      <div>
        <h2 id="m-title">${esc(p.title)}</h2>
        <p class="artist-line" style="margin-top:14px">${p.artist && artistSlug(p.artist) ? `<a href="/artist/${artistSlug(p.artist)}" data-link data-close>${esc(p.artist)}</a>` : esc(p.artist || 'Artist unknown')}</p>
        ${p.artistBio ? `<p class="artist-bio">${esc(p.artistBio)}</p>` : ''}
      </div>
      <dl class="facts">${rows}</dl>
      <div class="actions">
        ${saveBtn(p.id)}
        <button class="btn" data-zoom>Zoom</button>
        <span class="pop-wrap"><button class="btn" id="add-col" aria-expanded="false">Add to collection</button><div class="col-pop" id="col-pop" hidden></div></span>
        <button class="btn" data-share="painting">Share</button>
        <button class="btn" id="copy-link">Copy link</button>
        ${p.objectURL ? `<a class="btn" href="${esc(p.objectURL)}" target="_blank" rel="noopener">${p.source === 'wikimedia' ? 'View on Wikidata' : 'View at the museum'} ↗</a>` : ''}
        ${p.image ? `<button class="btn" id="dl">Download</button><a class="btn" href="${esc(p.image)}" target="_blank" rel="noopener">${p.source === 'wikimedia' ? 'Image file' : 'Original file'} ↗</a>` : ''}
        <button class="btn" id="print">Print</button>
        ${state.email ? `<a class="btn" href="mailto:${esc(state.email)}?subject=${encodeURIComponent('TROY painting ' + p.id)}&body=${encodeURIComponent(`I'd like to report a problem with: ${location.origin}/painting/${esc(p.id)}\n\nWhat's wrong:\n`)}">Report a problem</a>` : '<a class="btn" href="/contact" data-link data-close>Report a problem</a>'}
      </div>
      ${relatedHtml(p)}
      <p class="credit">${paintingCredit(p)}</p>`;
    state.cur = p;
    wireInfoExtras(p);
    $('#copy-link').addEventListener('click', async (e) => {
      const btn = e.currentTarget, url = `${location.origin}/painting/${esc(p.id)}`;
      let ok = false;
      try { await navigator.clipboard.writeText(url); ok = true; } catch {
        const t = document.createElement('textarea'); t.value = url; t.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(t); t.select();
        try { ok = document.execCommand('copy'); } catch { /* ignore */ } t.remove();
      }
      btn.textContent = ok ? 'Link copied' : 'Copy failed'; setTimeout(() => { btn.textContent = 'Copy link'; }, 1600);
    });
    syncSaves();
  }

  function hideModal(keepScrollLock) {
    if (state.modalId === null) return;
    state.modalId = null; modalRoot.innerHTML = ''; closeZoom();
    if (!keepScrollLock) document.body.style.overflow = '';
    document.title = state.title;
    if (!keepScrollLock) {
      state.lastFocus?.focus?.({ preventScroll: true });
      state.lastFocus = null;
      if (state.bgPath === '/saves' || state.filters.savedOnly || state.filters.colour) state.refresh?.();
    }
  }

  /* ---------- global events ---------- */
  document.addEventListener('click', (e) => {
    const link = e.target.closest('a[data-link]');
    if (link && plainClick(e)) { e.preventDefault(); navigate(link.getAttribute('href')); return; }
    const t = e.target;
    const shBtn = t.closest('[data-share]'); if (shBtn) { openShare(shBtn.dataset.share); return; }
    const zoomBtn = t.closest('[data-zoom]'); if (zoomBtn && state.cur) { openZoom(state.cur); return; }
    const stepBtn = t.closest('[data-step]'); if (stepBtn) { step(+stepBtn.dataset.step); return; }
    if (t.closest('[data-slideshow]')) { startSlideshow(state.ctx); return; }
    const tab = t.closest('[data-col]'); if (tab) { state.col = tab.dataset.col; renderPage('/saves'); return; }
    if (t.closest('#col-new')) { const c = createCollection(prompt('Name your collection')); if (c) { state.col = c.id; renderPage('/saves'); } return; }
    if (t.closest('#col-rename')) { const c = colById(state.col), n = c && prompt('Rename collection', c.name); if (n && n.trim()) { c.name = n.trim().slice(0, 40); saveCols(); renderPage('/saves'); } return; }
    if (t.closest('#col-del')) { const c = colById(state.col); if (c && confirm(`Delete “${c.name}”? The paintings stay in the gallery.`)) { state.cols = state.cols.filter((x) => x !== c); saveCols(); state.col = 'saves'; renderPage('/saves'); } return; }
    if (t.closest('#col-share')) {
      const ids = currentIds(), name = state.col === 'saves' ? 'My saves' : colById(state.col).name, btn = t.closest('#col-share');
      copyText(`${location.origin}/c?n=${encodeURIComponent(name)}&ids=${ids.join(',')}`).then((ok) => flash(btn, ok ? 'Link copied' : 'Copy failed', 'Copy share link')); return;
    }
    if (t.closest('#col-export')) { download('troy-collections.json', JSON.stringify({ app: 'troy', saves: [...state.saves], collections: state.cols }, null, 2)); return; }
    if (t.closest('#shared-keep')) {
      const { name, ids } = decodeSharedCollection();
      if (!ids.length) return;
      const c = createCollection(name, ids); if (c) { state.col = c.id; navigate('/saves'); } return;
    }
    const open = e.target.closest('[data-open]');
    if (open && plainClick(e)) { e.preventDefault(); openPainting(+open.dataset.open); return; }
    const save = e.target.closest('[data-save]');
    if (save) { toggleSave(+save.dataset.save); return; }
    if (e.target.closest('[data-close]')) closeModal();
  });

  document.addEventListener('change', (e) => {
    if (e.target.id !== 'col-import') return;
    const file = e.target.files[0]; if (!file) return;
    const msg = $('#backup-msg');
    file.text().then((txt) => {
      const d = JSON.parse(txt), ok = (a) => Array.isArray(a) ? canonicalPaintingIds(a.filter((n) => Number.isInteger(n))) : [];
      if (d.app !== 'troy') throw 0;
      ok(d.saves).forEach((id) => state.saves.add(id)); store.set('troy.saves', [...state.saves]);
      (Array.isArray(d.collections) ? d.collections : []).forEach((c) => {
        if (!c || typeof c.name !== 'string' || colById(c.id)) return;
        state.cols.push({ id: String(c.id || 'c' + Date.now().toString(36)), name: c.name.slice(0, 40), ids: ok(c.ids) });
      });
      saveCols(); syncSaves(); renderPage('/saves');
      const m = $('#backup-msg'); if (m) m.textContent = 'Imported.';
    }).catch(() => { if (msg) msg.textContent = 'That file isn’t a TROY export.'; });
  });

  document.addEventListener('keydown', (e) => {

    // TROY LAB: keep Tab inside the active painting overlay.
    const activeDialog = shareEl
      ? shareEl.querySelector('[role="dialog"]')
      : state.zoom
        ? state.zoom.el
        : state.show
          ? document.querySelector('.show')
          : modalRoot.querySelector('.modal');

    if (activeDialog && e.key === 'Tab') {
      const items = [...activeDialog.querySelectorAll(
        'a[href], button, input, select, textarea, [tabindex]'
      )].filter(el =>
        !el.disabled &&
        el.tabIndex >= 0 &&
        el.getClientRects().length &&
        getComputedStyle(el).visibility === 'visible'
      );

      if (items.length) {
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;

        if (!items.includes(active)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        } else if (e.shiftKey && active === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
      return;
    }

    if (shareEl) { if (e.key === 'Escape') { closeShare(); e.stopPropagation(); } return; }
    if (state.zoom) {
      if (e.key === 'Escape') { closeZoom(); e.stopPropagation(); } else if (e.key === '+' || e.key === '=') state.zoom.zoomBy(1.4); else if (e.key === '-') state.zoom.zoomBy(1 / 1.4);
      return;
    }
    if (state.show) {
      if (e.key === 'Escape') state.show.close(); else if (e.key === 'ArrowRight') state.show.go(1); else if (e.key === 'ArrowLeft') state.show.go(-1); else if (e.key === ' ') { e.preventDefault(); state.show.toggle(); }
      return;
    }
    if (state.modalId === null) return;
    if (e.key === 'Escape') { closeModal(); return; }
    if (e.key === 'ArrowRight') { step(1); return; }
    if (e.key === 'ArrowLeft') { step(-1); return; }
    if (e.key === 'Tab') { // keep focus inside the dialog
      const f = [...modalRoot.querySelectorAll('a[href], button')].filter((x) => x.offsetParent !== null);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });

  window.addEventListener('popstate', route);

  /* ---------- boot ---------- */
  syncSaves();
  route();
})();

/* TROY LAB SETTINGS MENU 13D */
(function () {
    const menu = document.getElementById('lab-settings');
    if (!menu) return;
    const links = menu.querySelector('.mobile-links');
    document.querySelectorAll('.site-header .nav a').forEach(a => links.appendChild(a.cloneNode(true)));

    document.addEventListener('click', e => {
        if (!menu.open) return;
        if (!menu.contains(e.target) ||
            e.target.closest('a[data-link]')) {
            menu.open = false;
        }
    });

    document.addEventListener('keydown', e => {
        if (menu.open && e.key === 'Escape') {
            menu.open = false;
            menu.querySelector('summary').focus();
            e.preventDefault();
            e.stopPropagation();
        }
    }, true);
})();

/* TROY AUTO-HIDE NAVIGATION START */
(() => {
  'use strict';
  const header = document.querySelector('.site-header');
  if (!header || header.hasAttribute('data-troy-auto-nav')) return;
  const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
  const top = 12, edge = 24;
  const scrollY = () => Math.max(0, window.scrollY);
  let last = scrollY(), desktop = fine.matches, hover = false, touchVisible = false;
  const sync = () => {
    const shown = scrollY() <= top || (desktop ? hover : touchVisible);
    header.toggleAttribute('data-scrolled', scrollY() > 0);
    header.setAttribute('data-troy-auto-nav', shown ? 'visible' : 'hidden');
  };
  const mode = (mouse) => {
    if (desktop !== mouse) { desktop = mouse; hover = false; touchVisible = false; last = scrollY(); }
  };
  window.addEventListener('scroll', () => {
    const y = scrollY();
    if (y <= top) { hover = false; touchVisible = false; last = y; }
    else if (desktop) {
      // The first downward scroll hides the bar, even if the cursor was near it.
      if (last <= top) hover = false;
      last = y;
    } else if (Math.abs(y - last) >= 6) {
      // Touchscreens have no hover: a short upward scroll brings navigation back.
      touchVisible = y < last;
      last = y;
    }
    sync();
  }, { passive: true });
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    mode(true);
    if (scrollY() <= top) { hover = false; sync(); return; }
    const bottom = Math.max(edge, header.getBoundingClientRect().bottom);
    // The top edge is a sensor, not an overlay; no clicks are intercepted.
    hover = e.clientY >= 0 && (e.clientY <= edge || (hover && (e.clientY <= bottom || header.contains(e.target))));
    sync();
  }, { passive: true });
  document.addEventListener('pointerout', (e) => {
    if (e.pointerType === 'mouse' && !e.relatedTarget) { hover = false; sync(); }
  }, { passive: true });
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' || e.pointerType === 'pen') {
      mode(false); sync();
    }
  }, { passive: true });
  fine.addEventListener('change', (e) => { mode(e.matches); sync(); });
  window.addEventListener('pageshow', () => { last = scrollY(); hover = false; touchVisible = false; sync(); });
  sync();
})();
/* TROY AUTO-HIDE NAVIGATION END */
