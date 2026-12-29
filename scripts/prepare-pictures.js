// Separate, resumable maintenance task. Never runs on a visitor request.
// ImageMagick is used only on the maintenance machine.
// node scripts/prepare-pictures.js --collect   (writes only picture-results.json)
// node scripts/prepare-pictures.js --apply     (apply reviewed results to the catalogue)
// --collect-zoom and --apply-zoom use only imageinfo metadata and zoom-results.json.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { USER_AGENT, sleep } = require('../lib/http');
const file = path.join(__dirname, '../data/paintings.json');
const resultsFile = path.join(__dirname, '../picture-results.json');
const zoomFile = path.join(__dirname, '../zoom-results.json');
const hosts = new Set(['upload.wikimedia.org', 'thumb.wikimedia.org', 'images.metmuseum.org',
  'images2.metmuseum.org', 'openaccess-cdn.clevelandart.org']);
const commons = p => p.source === 'wikimedia';
const normalize = title => title.replaceAll('_', ' ').normalize('NFC');
const titleOf = p => normalize(decodeURIComponent(new URL(p.sourceImagePage).pathname.slice('/wiki/'.length)));
function checkURL(raw) {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !hosts.has(url.hostname)) {
    throw new Error('Unexpected image origin');
  }
  return url;
}

function selectImage(info, size) {
  if (!Number.isInteger(info?.width) || info.width < 1) return;
  const small = info.width < size;
  const url = small ? info.url : info.thumburl;
  if (!url || (!small && (info.thumbwidth !== size || (info.width > size && url === info.url)))) return;
  const u = checkURL(url);
  if (!u.hostname.endsWith('.wikimedia.org') || !u.pathname.startsWith('/wikipedia/commons/')) return;
  return url;
}

async function request(url, accept) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20000),
      headers: { 'User-Agent': USER_AGENT, Accept: accept } });
    if (r.ok) return r;
    await r.body?.cancel();
    if (r.status === 429 || r.status === 503) {
      const wait = Number(r.headers.get('retry-after')) || 10 * (attempt + 1);
      if (wait > 120) throw new Error('Provider requested a longer pause');
      await sleep(wait * 1000);
    } else if (r.status >= 300 && r.status < 400 && accept === 'image/*') {
      url = checkURL(new URL(r.headers.get('location'), url));
    } else throw new Error('HTTP ' + r.status);
  }
  throw new Error('Provider unavailable');
}

async function lookup(batch, size) {
  const params = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2',
    prop: 'imageinfo', iiprop: 'url|size', iiurlwidth: String(size), redirects: '1', maxlag: '5',
    titles: batch.map(titleOf).join('|') });
  const response = await request('https://commons.wikimedia.org/w/api.php?' + params, 'application/json');
  const { query, error } = await response.json();
  if (!query?.pages) throw new Error(error?.code || 'Missing Commons pages');
  const map = new Map(query.pages.map(p => [normalize(p.title), p.imageinfo?.[0]]));
  for (const a of [...(query.redirects || []), ...(query.normalized || [])]) {
    map.set(normalize(a.from), map.get(normalize(a.to)));
  }
  return map;
}

function dominant(d) {
  const c = {};
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, dl = mx - mn;
    const sat = dl === 0 ? 0 : dl / (1 - Math.abs(2 * l - 1));
    let h = 0; if (dl) { h = mx === r ? ((g - b) / dl) % 6 : mx === g ? (b - r) / dl + 2 : (r - g) / dl + 4; h = (h * 60 + 360) % 360; }
    let k, w = 1;
    if (l < 0.18) { k = 'dark'; w = 0.5; } else if (l > 0.85 && sat < 0.5) { k = 'light'; w = 0.6; } else if (sat < 0.16) { k = 'grey'; w = 0.5; }
    else if (h < 15 || h >= 345) k = 'red'; else if (h < 45) k = l < 0.42 && sat < 0.7 ? 'brown' : 'orange';
    else if (h < 70) k = l < 0.4 ? 'brown' : 'yellow'; else if (h < 170) k = 'green'; else if (h < 260) k = 'blue'; else k = 'purple';
    c[k] = (c[k] || 0) + w;
  }
  return Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 2).map((e) => e[0]);
}

// Decode a 24 x 24 sample in memory. No image files or new runtime dependencies.
function colours(bytes) {
  const decoder = process.platform === 'win32' ? 'magick' : 'convert';
  const sample = spawnSync(decoder, ['-limit','memory','128MiB','-limit','disk','0','-',
    '-colorspace','sRGB','-resize','24x24!','-depth','8','rgba:-'], { input: bytes, timeout: 15000, windowsHide: true });
  if (sample.error) throw sample.error;
  if (sample.status !== 0 || sample.stdout.length !== 24 * 24 * 4) throw Error('Image decode failed');
  return dominant(sample.stdout);
}

async function readPicture(p, entry) {
  let bytes;
  if (p.thumb === '/redon-the-cyclops.jpg') {
    bytes = fs.readFileSync(path.join(__dirname, '../public/redon-the-cyclops.jpg'));
  } else {
    const url = checkURL(commons(p) ? entry.thumb : p.thumb);
    const r = await request(url, 'image/*');
    if (!/^image\/(jpeg|png|webp)/i.test(r.headers.get('content-type') || '') ||
        Number(r.headers.get('content-length')) > 15000000) {
      await r.body?.cancel();
      throw new Error('Unsupported thumbnail');
    }
    const chunks = [];
    let total = 0;
    for await (const chunk of r.body) {
      if ((total += chunk.length) > 15000000) throw new Error('Thumbnail too large');
      chunks.push(chunk);
    }
    bytes = Buffer.concat(chunks);
  }
  entry.colours = colours(bytes);
}

function save(filename, data) {
  const tmp = filename + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data), { flag: 'wx' });
  fs.renameSync(tmp, filename);
}

async function collect(list, results) {
  const entry = p => results[p.id] ||= {};
  const persist = () => save(resultsFile, results);
  const failures = new Map();
  function warn(e) {
    const key = e.cause?.code || e.message;
    if (!failures.has(key)) console.warn(key);
    failures.set(key, (failures.get(key) || 0) + 1);
  }
  async function metadata() {
    const pending = list.filter(p => commons(p) && !entry(p).image);
    let errors = 0;
    // Imageinfo limits the number of scaled images per query. Never fan out.
    for (let i = 0; i < pending.length; i += 10) {
      const batch = pending.slice(i, i + 10);
      try {
        const cards = await lookup(batch, 500);
        await sleep(1200);
        const large = await lookup(batch, 960);
        for (const p of batch) {
          const a = cards.get(titleOf(p)), b = large.get(titleOf(p));
          const thumb = selectImage(a, 500), image = selectImage(b, 960);
          if (thumb && image && a.url === b.url && a.width === b.width) {
            Object.assign(entry(p), { thumb, image, width: a.width, title: titleOf(p) });
          }
        }
        errors = 0;
      } catch (e) { warn(e); if (++errors >= 3) break; }
      if (i % 100 === 0) { persist(); console.log('Commons requests processed', i + batch.length); }
      await sleep(1200);
    }
  }
  async function sample(items) {
    let failuresInRow = 0;
    for (const p of items) {
      if (p.colours || entry(p).colours || (commons(p) && !entry(p).thumb)) continue;
      try { await readPicture(p, entry(p)); failuresInRow = 0; }
      catch (e) { warn(e); if (++failuresInRow >= 8) break; }
      await sleep(400);
    }
  }
  const checkpoint = setInterval(persist, 30000);
  try {
    await Promise.all([
      metadata().then(() => sample(list.filter(commons))),
      sample(list.filter(p => !commons(p) && p.thumb.startsWith('https://images.metmuseum.org/'))),
      sample(list.filter(p => !commons(p) && p.thumb.startsWith('https://openaccess-cdn.clevelandart.org/'))),
      sample(list.filter(p => p.thumb.startsWith('/')))
    ]);
  } finally { clearInterval(checkpoint); persist(); }
  console.log('Provider errors', Object.fromEntries(failures));
}

function reviewedURL(record, key, size) {
  const url = checkURL(record[key]);
  const parts = url.pathname.split('/');
  const scaled = url.pathname.startsWith('/wikipedia/commons/thumb/');
  const filename = parts.at(scaled ? -2 : -1);
  const expected = new RegExp('^(?:(?:lossy|lossless)-page1-)?' + size + 'px-');
  const width = record.width;
  if (!url.hostname.endsWith('.wikimedia.org') || !url.pathname.startsWith('/wikipedia/commons/') ||
      normalize('File:' + decodeURIComponent(filename)) !== record.title ||
      !Number.isInteger(width) || width < 1 ||
      (scaled ? width < size || !expected.test(parts.at(-1)) : width > size)) {
    throw Error('Invalid image or width for ' + record.title);
  }
  // Commons returns thumbnail_unscaled for exact matches. Ask for that
  // width explicitly instead of retaining a direct link to the original.
  if (!scaled && width === size) {
    return 'https://commons.wikimedia.org/wiki/Special:FilePath/' + filename + '?width=' + size;
  }
  for (const key of ['utm_source', 'utm_campaign', 'utm_content']) url.searchParams.delete(key);
  return url.href;
}

function apply(list, results) {
  for (const p of list) {
    const r = results[p.id];
    if (commons(p)) {
      if (r?.title !== titleOf(p)) throw Error('Missing or different Commons file for ' + p.id);
      p.thumb = reviewedURL(r, 'thumb', 500);
      p.image = reviewedURL(r, 'image', 960);
    }
    if (Array.isArray(r?.colours) && [1, 2].includes(r.colours.length) && r.colours.every(c =>
      ['red','orange','yellow','green','blue','purple','brown','dark','light','grey'].includes(c))) p.colours = r.colours;
  }
}

// Independent of colour sampling. This path never fetches image bytes.
async function collectZoom(list, results) {
  const pending = list.filter(p => commons(p) && results[p.id]?.title !== titleOf(p));
  for (let i = 0; i < pending.length; i += 10) {
    const batch = pending.slice(i, i + 10);
    let files;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        files = await lookup(batch, 1920);
        break;
      } catch (e) {
        if (attempt === 2 || e.message.startsWith('Provider')) throw e;
        await sleep(10000 * (attempt + 1));
      }
    }
    for (const p of batch) {
      const title = titleOf(p);
      const info = files.get(title);
      const zoom = selectImage(info, 1920);
      if (zoom) results[p.id] = { title, width: info.width, zoom };
      else console.warn('No zoom URL for', p.id);
    }
    if (i % 100 === 0 || i + batch.length === pending.length) {
      save(zoomFile, results);
      console.log('Processed', i + batch.length);
    }
    if (i + batch.length < pending.length) await sleep(1200);
  }
}

function applyZoom(list, results) {
  for (const p of list.filter(commons)) {
    const row = results[p.id];
    if (row?.title !== titleOf(p)) throw Error('Missing or different Commons file for ' + p.id);
    p.zoom = reviewedURL(row, 'zoom', 1920);
  }
}

async function main() {
  const db = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (['--collect-zoom', '--apply-zoom'].includes(process.argv[2])) {
    const rows = fs.existsSync(zoomFile) ? JSON.parse(fs.readFileSync(zoomFile, 'utf8')) : {};
    if (process.argv[2] === '--collect-zoom') await collectZoom(db.paintings, rows);
    applyZoom(db.paintings, rows);
    if (process.argv[2] === '--apply-zoom') save(file, db);
    console.log('Verified zoom URLs:', db.paintings.filter(commons).length);
    return;
  }
  const results = fs.existsSync(resultsFile) ? JSON.parse(fs.readFileSync(resultsFile, 'utf8')) : {};
  if (process.argv[2] === '--collect') await collect(db.paintings, results);
  else if (process.argv[2] === '--apply') {
    if (!Object.keys(results).length) throw Error('Missing picture results');
    apply(db.paintings, results);
    save(file, db);
  }
  else throw Error('Specify --collect or --apply');
  const rows = Object.values(results);
  console.log('Verified URL pairs:', rows.filter(p => p.image).length, 'Colour samples:', rows.filter(p => p.colours).length);
}
if (require.main === module) main().catch(e => { console.error(e.message); process.exitCode = 1; });
module.exports = { selectImage, apply, applyZoom, dominant, lookup };
