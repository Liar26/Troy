// TROY server: static files + tiny JSON API. No dependencies. Run: node server.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const net = require('net');
const { gzip } = require('node:zlib');
const db = require('./lib/db');
const { USER_AGENT } = require('./lib/http');
const met = require('./lib/met');
const { region } = require('./lib/world');
const { isFamous } = require('./lib/famous');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.bin': 'application/octet-stream', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2',
};
const PAGES = /^\/(explore|today|about|artists|timeline|privacy|terms|contact|feedback)?\/?$|^\/artist\/[a-z0-9-]+\/?$|^\/legends(\/[a-z0-9-]+)?\/?$|^\/painting\/\d+\/?$/;

const crypto = require('crypto');
const SUPPORT_EMAIL = process.env.TROY_EMAIL || '';   // shown on the Contact page; set it before you go public

// Paintings the owner has chosen to hide (a takedown or a bad record): put their ids in data/hidden.json, e.g. [12345, 20000001]
const HIDDEN_FILE = path.join(path.dirname(db.FILE), 'hidden.json');
let hidden = new Set(), hiddenStamp = -1;
function hiddenSet() {
  try { const m = fs.statSync(HIDDEN_FILE).mtimeMs; if (m !== hiddenStamp) { hidden = new Set(JSON.parse(fs.readFileSync(HIDDEN_FILE, 'utf8')).map(Number)); hiddenStamp = m; } }
  catch { hidden = new Set(); hiddenStamp = -1; }
  return hidden;
}
const validId = (id) => Number.isSafeInteger(id) && id > 0;
// Catalogue aliases are local data, never supplied by the visitor.
function canonicalPaintingId(id) {
  const aliases = db.load().paintingAliases || {};
  const target = Object.hasOwn(aliases, id) ? aliases[id] : id;
  return validId(target) ? target : id;
}
const visible = () => { const h = hiddenSet(); return db.list().filter(p => p && validId(p.id) && !h.has(p.id)); };

// Basic abuse guard: per-address request budget (in memory).
const hits = new Map();
const TRUST_PROXY = process.env.RENDER === 'true' || process.env.TROY_TRUST_PROXY === '1';
function clientIP(req) {
  const socket = req.socket.remoteAddress || 'unknown';
  if (!TRUST_PROXY) return socket;
  // Conservative rightmost address; never trust client-supplied left entries.
  const ip = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim();
  return net.isIP(ip) ? ip : socket;
}
function limited(req, key, max, global = false) {
  const k = `${key}:${global ? 'all' : clientIP(req)}`, now = Date.now(), e = hits.get(k);
  if (!e || now - e.t >= 60000) {
    // Fail closed at capacity, rather than evicting active abuse budgets.
    if (!e && hits.size >= 50000) return true;
    hits.set(k, { t: now, n: 1 }); return false;
  }
  return ++e.n > max;
}
setInterval(() => { const now = Date.now(); for (const [k, e] of hits) if (now - e.t >= 60000) hits.delete(k); }, 30000).unref();

// Security headers on every response. No third-party scripts are allowed to run, which also means no ad scripts.
function secure(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');               // museums' image servers never see which page you were on
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), interest-cohort=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (process.env.RENDER === 'true' || /^https:\/\//i.test(process.env.TROY_URL || '')) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}
function csp() {
  let hash = '';
  try { const m = /<script>([\s\S]*?)<\/script>/.exec(fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8')); if (m) hash = ` 'sha256-${crypto.createHash('sha256').update(m[1].replace(/\r\n?/g, '\n')).digest('base64')}'`; } catch { /* ignore */ }
  return [
    "default-src 'self'", `script-src 'self'${hash}`, "style-src 'self' 'unsafe-inline'", "font-src 'self'",
    "img-src 'self' data: blob: https:", "connect-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
  ].join('; ');
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function acceptsGzip(header = '') {
  let wildcard = false;
  for (const entry of header.split(',')) {
    const [name, quality] = entry.toLowerCase().split(';').map(s => s.trim());
    const allowed = quality === undefined || Number(quality.replace(/^q\s*=\s*/, '')) > 0;
    if (name === 'gzip') return allowed; // An explicit gzip;q=0 overrides *.
    if (name === '*') wildcard = allowed;
  }
  return wildcard;
}

// Only URLs with an explicit asset revision (or an existing portrait hash)
// are immutable. Bump the revision in each reference when replacing a file.
const immutable = 'public, max-age=31536000, immutable';
function versioned(url) {
  return /\.(?:png|webp|jpg|svg|woff2|bin)$/i.test(url.pathname) &&
    (/^[a-z0-9_-]+$/i.test(url.searchParams.get('v') || '') ||
     /^\/artist-portraits\/[a-z0-9-]+-[a-f0-9]{12}\.(jpg|png|webp)$/.test(url.pathname));
}

function send(res, code, type, body, cache = 'no-cache') {
  const req = res.req;
  const compress = /^(application\/(json|octet-stream)|image\/svg\+xml|text\/(html|javascript|css))(;|$)/.test(type);
  if (compress) res.setHeader('Vary', 'Accept-Encoding');
  if (code === 200 && (req.method === 'GET' || req.method === 'HEAD')) {
    res.setHeader('Cache-Control', cache);
    // Weak validators cover both gzip and identity representations. Check
    // before compressing so repeat requests don't spend CPU on gzip.
    const tag = '"' + crypto.createHash('sha256').update(body).digest('base64url') + '"';
    res.setHeader('ETag', 'W/' + tag);
    const match = req.headers['if-none-match'];
    if (match && match.split(',').some(t => t.trim() === '*' || t.trim().replace(/^W\//, '') === tag)) {
      res.writeHead(304);
      return res.end();
    }
  } else {
    res.setHeader('Cache-Control', 'no-store');
  }
  const finish = data => {
    res.writeHead(code, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(data) });
    res.end(res.req.method === 'HEAD' ? undefined : data);
  };
  if (!compress || !acceptsGzip(res.req.headers['accept-encoding'])) return finish(body);
  gzip(body, (err, compressed) => {
    if (res.destroyed) return;
    if (err) return finish(body);
    res.setHeader('Content-Encoding', 'gzip');
    finish(compressed);
  });
}

function json(res, code, data) {
  send(res, code, MIME['.json'], JSON.stringify(data));
}

// Light record for the grid (full record is fetched on demand).
const localImage = url => url?.startsWith('/') && !url.startsWith('//') ? url + '?v=4' : url;
const lite = (p) => ({ id: p.id, title: p.title, artist: p.artist, nationality: p.nationality,
  date: p.date, year: p.year, medium: p.medium, museum: p.museum, region: region(p.nationality), famous: isFamous(p.artist) || undefined,
  thumb: localImage(p.thumb), large: p.source === 'wikimedia' ? localImage(p.image) : undefined, ratio: p.ratio, colours: p.colours });

// ---- Legends (trial section): entries live in data/legends.json (plain text, edit by hand) ----
const LEGENDS_FILE = process.env.TROY_LEGENDS || path.join(path.dirname(db.FILE), 'legends.json');
let legends = [], legendsStamp = 0;
function readLegends() {
  try {
    const m = fs.statSync(LEGENDS_FILE).mtimeMs;
    if (m !== legendsStamp) { const d = JSON.parse(fs.readFileSync(LEGENDS_FILE, 'utf8')); legends = Array.isArray(d) ? d.filter((e) => e && /^[a-z0-9-]+$/.test(e.slug || '')) : []; legendsStamp = m; }
  } catch { legends = []; }
  return legends;
}
const str = (v) => (typeof v === 'string' ? v : '');
function artworkUrl(value) {
  try {
    const url = new URL(str(value));
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}
function legendArtworks(value) {
  if (!Array.isArray(value)) return [];
  return value.filter(Boolean).map((work) => ({
    title: str(work.title), artist: str(work.artist), date: str(work.date), medium: str(work.medium),
    museum: str(work.museum), image: artworkUrl(work.image), url: artworkUrl(work.url),
    rights: str(work.rights), licenseUrl: artworkUrl(work.licenseUrl), note: str(work.note)
  })).filter((work) => work.title && work.museum && work.image && work.url && work.rights);
}
function legendPublic(e) {
  return { slug: e.slug, tradition: str(e.tradition), title: str(e.title), label: str(e.label), summary: str(e.summary), legend: str(e.legend), origins: str(e.origins), today: str(e.today), inArt: str(e.inArt),
    artworks: legendArtworks(e.artworks),
    relatedPaintingIds: (Array.isArray(e.relatedPaintingIds) ? e.relatedPaintingIds : []).map(Number).filter(Number.isInteger),
    sources: (Array.isArray(e.sources) ? e.sources : []).map((x) => ({ title: str(x && x.title), url: /^https?:\/\//.test(str(x && x.url)) ? x.url : '' })).filter((x) => x.title || x.url),
    imageCredit: str(e.imageCredit) };
}

function visibleLegends() {
  const entries = readLegends().map(legendPublic).filter((entry) =>
    [entry.summary, entry.legend, entry.origins, entry.today, entry.inArt].every((section) => section.trim()));
  const paintingIds = new Set(visible().filter((painting) => painting.thumb).map((painting) => painting.id));
  for (const entry of entries) {
    entry.relatedPaintingIds = entry.relatedPaintingIds.filter((id) => paintingIds.has(id));
  }
  return entries.filter((entry) => entry.artworks.length || entry.relatedPaintingIds.length);
}

// Reuse the serialized list until the catalogue or the takedown list changes.
let catalogue;
function serveCatalogue(res) {
  const source = db.load(), excluded = hiddenSet();
  if (catalogue?.source !== source || catalogue.excluded !== excluded) {
    const list = visible();
    if (!list.length) return json(res, 503, { error: 'Gallery temporarily unavailable' });
    catalogue = { source, excluded, body: JSON.stringify(list.map(lite)) };
  }
  send(res, 200, MIME['.json'], catalogue.body);
}

let metActive = 0;
async function api(req, res, url) {
  if (url.pathname === '/api/legends') return json(res, 200, visibleLegends().map((l) => ({ slug: l.slug, tradition: l.tradition, title: l.title, label: l.label, summary: l.summary, legend: l.legend, relatedPaintingIds: l.relatedPaintingIds, artworks: l.artworks.map(({ title, artist, image }) => ({ title, artist, image })) })));
  const lm = /^\/api\/legends\/([a-z0-9-]+)$/.exec(url.pathname);
  if (lm) { const e = visibleLegends().find((x) => x.slug === lm[1]); return e ? json(res, 200, e) : json(res, 404, { error: 'Not found' }); }
  if (url.pathname === '/api/paintings') return serveCatalogue(res);
  if (url.pathname === '/api/painting-aliases') {
    const ids = new Set(visible().map(p => p.id)), h = hiddenSet();
    return json(res, 200, Object.fromEntries(Object.entries(db.load().paintingAliases || {}).filter(([old,id]) =>
      /^\d+$/.test(old) && validId(Number(old)) && !h.has(Number(old)) && validId(id) && ids.has(id) && !ids.has(Number(old)))));
  }
  if (url.pathname === '/api/site') return json(res, 200, { email: SUPPORT_EMAIL });
  if (url.pathname === '/api/status') { const count = visible().length; return json(res, count ? 200 : 503, { ...db.meta(), count, source: 'database' }); }

  const m = /^\/api\/paintings\/(\d+)$/.exec(url.pathname);
  if (!m) return json(res, 404, { error: 'Not found' });
  if (!validId(Number(m[1]))) return json(res, 400, { error: 'Invalid painting ID' });

  const requestedId = Number(m[1]), canonicalId = canonicalPaintingId(requestedId);
  if (hiddenSet().has(requestedId) || hiddenSet().has(canonicalId)) return json(res, 404, { error: 'Painting not found' });
  const cached = db.getById(canonicalId);
  if (cached) return json(res, 200, { ...cached, thumb: localImage(cached.thumb), image: localImage(cached.image) });
  if (canonicalId !== requestedId) return json(res, 404, { error: 'Painting not found' });

  // Not in the DB: try the live Met API once. If it is down, answer 404 (never crash).
  if (metActive >= 4 || limited(req, 'met', 20) || limited(req, 'met-global', 60, true)) return json(res, 429, { error: 'Please try again later' });
  metActive++;
  try {
    const p = met.toPainting(await met.fetchObject(m[1]));
    if (p && p.id === Number(m[1])) return json(res, 200, p);
  } catch { /* Met unreachable */ } finally { metActive--; }
  return json(res, 404, { error: 'Painting not found' });
}

// Public address used in the sitemap, canonical and Open Graph tags. Always https for real sites
// (Render's proxy makes the request look like http, so the request protocol is never used).
// Order: TROY_URL, then Render's own RENDER_EXTERNAL_URL, then the Host header (http only for localhost).
function baseUrl(req) {
  let b = process.env.TROY_URL || process.env.RENDER_EXTERNAL_URL || '';
  if (!b) { const h = String(req.headers.host || 'localhost'); b = `${/^(localhost|127\.|\[::1\])/.test(h) ? 'http' : 'https'}://${h}`; }
  if (!/^https?:\/\//.test(b)) b = 'https://' + b;
  if (!/^http:\/\/(localhost|127\.)/.test(b)) b = b.replace(/^http:\/\//, 'https://');
  return b.replace(/\/+$/, '');
}
function servePage(req, res, url, code = 200) {
  let html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  const base = baseUrl(req);
  const m = /^\/painting\/(\d+)/.exec(url.pathname);
  const p = m && !hiddenSet().has(Number(m[1])) && !hiddenSet().has(canonicalPaintingId(Number(m[1]))) && db.getById(canonicalPaintingId(Number(m[1])));
  // Titles/descriptions/images for link previews (WhatsApp, X, Facebook ...) so shared links look good.
  const title = p ? `${p.title} · TROY` : 'TROY';
  const desc = p ? [p.artist, p.date, p.museum].filter(Boolean).join(', ') : 'A calm gallery of paintings from around the world, shown in their original proportions.';
  const image = p ? (p.thumb.startsWith('/') ? base + localImage(p.thumb) : p.thumb) : `${base}/logo.png?v=4`;
  const tags = `<title>${esc(title)}</title>
<meta property="og:site_name" content="TROY">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(p ? p.title : 'TROY: paintings from around the world')}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${esc(image)}">
<meta property="og:url" content="${esc(base + url.pathname)}">
<link rel="canonical" href="${esc(base + url.pathname)}">
<meta name="twitter:card" content="${p ? 'summary_large_image' : 'summary'}">`;
  if (url.pathname === '/') {
    // Match fetch's CORS mode and the exact URLs used by victory.js.
    html = html.replace('<title>TROY</title>', `<link rel="preload" href="/home-entrance/winged-victory.bin?v=4" as="fetch" crossorigin media="(prefers-reduced-motion: no-preference)">
  <link rel="preload" href="/home-entrance/victory-nguyen.jpg?v=4" as="image" media="(prefers-reduced-motion: no-preference)">
  <title>TROY</title>`);
  }
  html = html.replace('<title>TROY</title>', tags);
  if (/^\/legends(\/|$)/.test(url.pathname)) {
    const match = /^\/legends\/([a-z0-9-]+)/.exec(url.pathname);
    const entry = match && visibleLegends().find(legend => legend.slug === match[1]);
    if (match && !entry) code = 404;
    const legendTitle = entry ? entry.title : 'Legends';
    html = html.replace(/<title>[^<]*<\/title>/, () => `<title>${esc(legendTitle)} · TROY</title>`)
      .replace('<head>', '<head>\n<meta name="robots" content="noindex">');
  }
  res.setHeader('Content-Security-Policy', csp());
  send(res, code, MIME['.html'], html);
}

// ---- site feedback: Web3Forms email only, no local persistence or webhook ----
function readBody(req, max = 16384) {
  return new Promise((resolve, reject) => {
    let n = 0, tooLarge = false; const chunks = [];
    req.on('data', c => {
      n += c.length;
      if (n > max) { tooLarge = true; chunks.length = 0; }
      else if (!tooLarge) chunks.push(c);
    });
    req.on('end', () => tooLarge ? reject(new Error('too large')) : resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
    req.on('aborted', () => reject(new Error('aborted')));
  });
}
const clean = v => typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim() : '';
let feedbackActive = 0;
async function feedback(req, res) {
  if (limited(req, 'feedback', 5) || limited(req, 'feedback-global', 60, true)) return json(res, 429, { error: 'Please wait a minute before sending more.' });
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) return json(res, 400, { error: 'Expected JSON' });
  let d; try { d = JSON.parse(await readBody(req)); } catch { return json(res, 400, { error: 'Bad request' }); }
  if (!d || typeof d !== 'object' || Array.isArray(d)) return json(res, 400, { error: 'Bad request' });
  if (d.website) return json(res, 200, { ok: true });
  const message = clean(d.message), email = clean(d.email), rating = d.rating === undefined ? 0 : d.rating;
  const type = d.type;
  if (!['idea','problem','praise','other'].includes(type) || !Number.isInteger(rating) || rating < 0 || rating > 5 || message.length < 3 || message.length > 2000 || (d.email != null && typeof d.email !== 'string') || email.length > 120 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return json(res, 400, { error: 'Check your message, rating, type and email.' });
  // Only a site path, never a query, fragment or external URL.
  const page = typeof d.page === 'string' && d.page.length <= 200 && PAGES.test(d.page) ? d.page : '';
  if (!process.env.TROY_WEB3FORMS_KEY) return json(res, 503, { error: 'Feedback email is not configured. Please use Contact.' });
  if (feedbackActive >= 4) return json(res, 429, { error: 'Please try again shortly.' });
  const text = `TROY feedback (${type}${rating ? `, ${rating}/5` : ''})${page ? ` on ${page}` : ''}\n${message}${email ? `\nReply to: ${email}` : ''}`;
  feedbackActive++;
  try {
    const r = await fetch('https://api.web3forms.com/submit', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000), headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ access_key: process.env.TROY_WEB3FORMS_KEY, subject: `TROY feedback: ${type}`, from_name: 'TROY site', email: email || undefined, message: text }) });
    if (!r.ok) { await r.body?.cancel(); return json(res, 502, { error: 'Feedback delivery failed. Please try again.' }); }
    const answer = JSON.parse((await boundedResponse(r, 65536)).toString('utf8'));
    if (answer?.success !== true) return json(res, 502, { error: 'Feedback delivery failed. Please try again.' });
    return json(res, 200, { ok: true });
  } catch (e) {
    return json(res, e.name === 'TimeoutError' || e.name === 'AbortError' ? 504 : 502, { error: 'Feedback delivery failed. Please try again.' });
  } finally { feedbackActive--; }
}

// Search engines: robots.txt and sitemap.xml. Set TROY_URL=https://your-site.example for correct addresses.
function seo(req, res, url) {
  const base = baseUrl(req);
  if (url.pathname === '/robots.txt') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end(`User-agent: *\nAllow: /\nSitemap: ${base}/sitemap.xml\n`); }
  const paths = ['/', '/explore', '/artists', '/timeline', '/today', '/about', '/privacy', '/contact', '/feedback', ...visible().map((p) => `/painting/${p.id}`)];
  res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
  res.end(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map((x) => `  <url><loc>${esc(base + x)}</loc></url>`).join('\n')}\n</urlset>\n`);
}

// Same-origin copy for featured paintings and downloads.
// Only addresses that are already in the gallery are allowed, so this is not an open proxy. Nothing is stored.
let imgSet = null, imgStamp = null, imgHiddenStamp = null, imgActive = 0;
const IMAGE_HOSTS = new Set(['images.metmuseum.org', 'openaccess-cdn.clevelandart.org', 'commons.wikimedia.org', 'upload.wikimedia.org', 'thumb.wikimedia.org', 'www.artic.edu', 'iiif.artic.edu']);
const RASTER_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/tiff']);
function safeImageURL(raw) {
  try { const u = new URL(raw); return u.protocol === 'https:' && !u.username && !u.password && !u.port && IMAGE_HOSTS.has(u.hostname) ? u : null; } catch { return null; }
}
async function boundedResponse(r, max) {
  const declared = Number(r.headers.get('content-length') || 0);
  if (declared > max) { await r.body?.cancel(); throw new Error('Response too large'); }
  if (!r.body) throw new Error('Missing body');
  const reader = r.body.getReader(), chunks = []; let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      total += value.byteLength;
      if (total > max) throw new Error('Response too large');
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks, total);
  } catch (err) { await reader.cancel().catch(() => {}); throw err; }
  finally { reader.releaseLock(); }
}
async function imgProxy(req, res, url) {
  const u = url.searchParams.get('u') || '', stamp = db.meta().updatedAt;
  if (limited(req, 'img', 900) || imgActive >= 8) { res.writeHead(429); return res.end('Slow down'); }
  hiddenSet(); // Refresh the takedown list even when the catalogue hasn't changed.
  if (!imgSet || stamp !== imgStamp || hiddenStamp !== imgHiddenStamp) {
    imgSet = new Set(visible().flatMap(p => p.zoom ? [p.thumb, p.image, p.zoom] : [p.thumb, p.image]));
    imgStamp = stamp;
    imgHiddenStamp = hiddenStamp;
  }
  const source = safeImageURL(u);
  if (!imgSet.has(u) || !source) { res.writeHead(403); return res.end('Not a gallery image'); }
  imgActive++;
  try {
    const signal = AbortSignal.timeout(10000), headers = { 'User-Agent': USER_AGENT };
    // Follow one museum/CDN redirect. The Met may only change the host of the exact catalogue image.
    let r = await fetch(source, { headers, signal, redirect: 'manual' });
    if ([301,302,303,307,308].includes(r.status)) {
      const location = r.headers.get('location'); await r.body?.cancel();
      const target = location && new URL(location, source);
      const metImage = source.hostname === 'images.metmuseum.org' && source.pathname.startsWith('/CRDImages/') &&
        target?.href === 'https://images2.metmuseum.org' + source.pathname;
      const commonsImage = source.hostname === 'commons.wikimedia.org' && source.pathname.startsWith('/wiki/Special:FilePath/') &&
        ['upload.wikimedia.org', 'thumb.wikimedia.org'].includes(target?.hostname) &&
        target.pathname.startsWith('/wikipedia/commons/') && safeImageURL(target.href);
      if (!metImage && !commonsImage) throw new Error('Redirect refused');
      r = await fetch(target, { headers, signal, redirect: 'error' });
    }
    const type = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!r.ok || !RASTER_TYPES.has(type)) { await r.body?.cancel(); throw new Error('Invalid upstream image'); }
    const buf = await boundedResponse(r, 15 * 1024 * 1024);
    send(res, 200, type, buf, url.searchParams.get('v') === '4' ? immutable : 'public, max-age=604800');
  } catch (e) { res.writeHead(e.name === 'TimeoutError' || e.name === 'AbortError' ? 504 : 502); res.end('Upstream error'); }
  finally { imgActive--; }
}

// One fixed public-domain image, independent of the catalogue and /img.
// Share the in-flight request and retain at most one JPEG in memory.
let victoryOriginal, retryVictoryAt = 0;
async function victoryTexture(res, url) {
  if (!victoryOriginal && Date.now() >= retryVictoryAt) {
    victoryOriginal = (async () => {
      const source = 'https://upload.wikimedia.org/wikipedia/commons/5/5f/Nike_of_Samothrake_Louvre_Ma2369_n4.jpg';
      const r = await fetch(source, {
        redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: { 'User-Agent': USER_AGENT }
      });
      if (!r.ok || r.headers.get('content-type')?.split(';')[0] !== 'image/jpeg') {
        await r.body?.cancel();
        throw new Error('Unavailable photograph');
      }
      return boundedResponse(r, 6 * 1024 * 1024);
    })().catch(() => {
      retryVictoryAt = Date.now() + 300000;
      victoryOriginal = null;
      return null;
    });
  }
  const image = await victoryOriginal;
  if (!image) {
    // The model already has a local 2,000px version of this photograph.
    res.writeHead(204, { 'Cache-Control': 'no-store' });
    return res.end();
  }
  send(res, 200, 'image/jpeg', image, versioned(url) ? immutable : 'no-cache');
}

function serveStatic(req, res, url) {
  let decoded; try { decoded = decodeURIComponent(url.pathname); } catch { res.writeHead(400); return res.end('Bad path'); }
  if (decoded.split(/[\\/]/).some(part => part.startsWith('.')) || decoded.includes('\0')) { res.writeHead(403); return res.end('Forbidden'); }
  const file = path.normalize(path.join(PUBLIC, decoded));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end('Forbidden'); } // path traversal guard
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    if (path.extname(file).toLowerCase() === '.html') res.setHeader('Content-Security-Policy', csp());
    send(res, 200, MIME[path.extname(file)] || 'application/octet-stream', buf, versioned(url) ? immutable : 'no-cache');
  });
}

const server = http.createServer({ requestTimeout: 30000, headersTimeout: 10000, maxHeaderSize: 16384 }, async (req, res) => {
  secure(res);
  try {
    const url = new URL(req.url, 'http://localhost');
    if (!['GET','HEAD'].includes(req.method) && !(url.pathname === '/api/feedback' && req.method === 'POST')) { res.setHeader('Allow', 'GET, HEAD'); return json(res, 405, { error: 'Method not allowed' }); }
    if (url.pathname === '/api/feedback' && req.method === 'POST') return await feedback(req, res);
    if (url.pathname.startsWith('/api/')) { if (limited(req, 'api', 600)) return json(res, 429, { error: 'Too many requests' }); return await api(req, res, url); }
    if (/^\/(saves|c)\/?$/.test(url.pathname)) {
      res.writeHead(302, { Location: '/explore', 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (url.pathname === '/img') return await imgProxy(req, res, url);
    if (url.pathname === '/home-entrance/victory-original.jpg') return await victoryTexture(res, url);
    if (url.pathname === '/robots.txt' || url.pathname === '/sitemap.xml') return seo(req, res, url);
    if (PAGES.test(url.pathname)) return servePage(req, res, url);
    if (!path.extname(url.pathname) && /text\/html/.test(req.headers.accept || '')) return servePage(req, res, url, 404); // friendly "page not found"
    return serveStatic(req, res, url);
  } catch (err) {
    console.error('TROY request failed:', err.name);
    if (res.headersSent) return res.destroy();
    json(res, 500, { error: 'Server error' });
  }
});

server.listen(PORT, () => {
  console.log(`TROY running at http://localhost:${PORT}  (${db.list().length} paintings in DB)`);
  if (!db.list().length) console.log('No paintings yet. Run: npm run import');
  if (!process.env.TROY_WEB3FORMS_KEY) console.log('Tip: set TROY_WEB3FORMS_KEY (free at web3forms.com) so feedback reaches your email.');
  if (!SUPPORT_EMAIL) console.log('Tip: set TROY_EMAIL=you@example.com so visitors can reach you (shown on the Contact page).');
});
