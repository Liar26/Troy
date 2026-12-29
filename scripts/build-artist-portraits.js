'use strict';
// Offline, owner-run asset builder. Node 22; no packages, no API keys.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const manifestPath = path.join(root, 'public', 'artist-portraits.json');
const folder = path.join(root, 'public', 'artist-portraits');
const reportPath = path.join(root, 'data', 'artist-portrait-report.json');
const { USER_AGENT: ua } = require('../lib/http');
const slug = n => n.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const norm = n => String(n || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const read = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (e.code === 'ENOENT' && fallback !== undefined) return fallback; throw e; } };
function write(f, data) { fs.writeFileSync(f + '.tmp', JSON.stringify(data, null, 2) + '\n'); fs.renameSync(f + '.tmp', f); }
// Match the gallery's canonical artist links so a refresh doesn't recreate copies.
const portraitAliases = new Map([
  ['joseph-mallord-william-turner', 'j-m-w-turner'],
  ['joseph-mallord-w-turner', 'j-m-w-turner'],
  ['caravaggio-michelangelo-merisi', 'caravaggio'],
  ['michelangelo-merisi-da-caravaggio', 'caravaggio']
]);
function groups(list) {
  const map = new Map();
  for (const p of list) {
    if (typeof p.artist !== 'string' || !slug(p.artist)) continue;
    const key = slug(p.artist);
    const k = portraitAliases.get(key) || key;
    if (!map.has(k)) map.set(k, { key: k, name: p.artist, names: new Set(), list: [] });
    const a = map.get(k); a.names.add(p.artist); a.list.push(p);
  }
  return [...map.values()].sort((a,b) => b.list.length - a.list.length || a.name.localeCompare(b.name));
}
function lifePairs(a) {
  const pairs = [];
  for (const p of a.list) {
    const bio = p.artistBio || '';
    if (/\b(?:active|fl\.|school|workshop)\b/i.test(bio)) continue;
    // Require two explicit life years joined by a dash, not an activity date.
    for (const m of bio.matchAll(/\b(\d{4})\s*[–—-]\s*(\d{4})\b/g)) {
      const b = +m[1], d = +m[2];
      if (d > b && d-b <= 110 && b >= 1000) pairs.push([b,d]);
    }
  }
  return pairs;
}
const values = (e,p) => (e.claims?.[p] || []).filter(x => x.rank !== 'deprecated').map(x => x.mainsnak?.datavalue?.value).filter(x => x != null);
const years = (e,p) => values(e,p).filter(x => x.precision >= 9).map(x => Number(/^\+(\d+)-/.exec(x.time || '')?.[1]));
function matches(a,e) {
  if (!values(e,'P31').some(x => x.id === 'Q5')) return false;
  const names = new Set([...a.names].map(norm));
  const en = [e.labels?.en?.value, ...(e.aliases?.en || []).map(x => x.value)].filter(Boolean);
  if (!en.some(x => names.has(norm(x)))) return false;
  const b = years(e,'P569'), d = years(e,'P570');
  return lifePairs(a).some(([birth,death]) => b.includes(birth) && d.includes(death));
}
function nonPerson(name) {
  return /\b(?:unidentified|unknown|anonymous|school|workshop|circle|follower|attributed to|after|manner of|studio of|master of)\b/i.test(name) || /\bpainter(?:s)?$/i.test(name);
}
function isPD(s) { return /^(?:public domain(?: mark)?(?: 1\.0)?|pd|pdm(?: 1\.0)?|cc0(?: 1\.0)?|cc-zero)$/i.test(String(s || '').trim()); }
function imageType(b) {
  if (b.length > 12 && b[0] === 255 && b[1] === 216 && b[2] === 255) return 'jpg';
  if (b.length > 12 && b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'png';
  if (b.length > 12 && b.toString('ascii',0,4) === 'RIFF' && b.toString('ascii',8,12) === 'WEBP') return 'webp';
  throw new Error('Not a supported raster image');
}
// Curated, public-domain self-portraits, independent of the live lookup APIs.
const seeds = new Map([
  ['Gustave Courbet', 'Courbet Selfportrait.jpg', true],
  ['Katsushika Hokusai', 'Hokusai selfportrait.jpg', true],
  ['Paul Cézanne', 'Self-portrait by Paul Cézanne.jpg', false],
  ['Edgar Degas', 'Self-portrait by Edgar Degas.jpg', false],
  ['James McNeill Whistler', 'James McNeill Whistler.jpg', true],
  ['Camille Corot', 'Jean-Baptiste Camille Corot - autoportrait.jpg', false],
  ['Thomas Gainsborough', 'Thomas Gainsborough by Thomas Gainsborough.jpg', false],
  ['Paul Gauguin', 'Paul Gauguin - Self-Portrait - Google Art Project.jpg', false],
  ['Eugène Delacroix', 'Eugene delacroix.jpg', true],
  ['Edouard Manet', 'Édouard Manet - Self-Portrait with Scull-Cap.JPG', true],
  ['Georges Seurat', 'Georges Seurat 1888.jpg', true, 'historical photograph', 'Unknown photographer'],
  ['Alfred Sisley', 'Alfred Sisley photo.jpg', true, 'historical photograph', 'Unknown photographer'],
  ['Claude Monet', 'Autoportret Claude Monet.jpg', false],
  ['Jacques Louis David', 'Jacques-Louis David - Self-Portrait - WGA6066.jpg', false],
  ['John Constable', 'ConstableSelfPortrait.png', false],
  ['Pierre-Auguste Renoir', 'Renoir Self-Portrait 1910.jpg', true],
  ['Auguste Renoir', 'Renoir Self-Portrait 1910.jpg', true, 'self-portrait', 'Pierre-Auguste Renoir'],
  ['Peter Paul Rubens', 'Peter Paul Rubens - Self-Portrait - WGA20374.jpg', false],
  ['Titian', 'Titian - Self-Portrait - WGA22973.jpg', false],
  ['Titian (Tiziano Vecellio)', 'Titian - Self-Portrait - WGA22973.jpg', false, 'self-portrait', 'Titian'],
  ['Vincent van Gogh', 'Van Gogh self portrait 1889.jpg', true],
  ['Rembrandt', 'Rembrandt Self-portrait.jpg', true],
  ['Rembrandt van Rijn', 'Rembrandt Self-portrait.jpg', true, 'self-portrait', 'Rembrandt'],
  ['Raphael', 'Raffaello Sanzio.jpg', true],
  ['Raphael (Raffaello Sanzio or Santi)', 'Raffaello Sanzio.jpg', true, 'self-portrait', 'Raphael'],
].map(([name,file,small,kind='self-portrait',creator=name]) => [slug(name), {name,file,small,kind,creator}]));
function seedAsset(a) {
  const seed=seeds.get(a.key);
  if(!seed || ![...a.names].some(n=>norm(n)===norm(seed.name))) return null;
  const file=seed.file.replace(/ /g,'_').normalize('NFC');
  const hash=crypto.createHash('md5').update(file).digest('hex');
  const encoded=encodeURIComponent(file);
  const part=hash[0]+'/'+hash.slice(0,2)+'/'+encoded;
  const url=seed.small?'https://upload.wikimedia.org/wikipedia/commons/'+part:'https://thumb.wikimedia.org/wikipedia/commons/thumb/'+part+'/250px-'+encoded;
  return {url, source:'https://commons.wikimedia.org/wiki/File:'+encoded, title:seed.file, license:'Public domain (Commons)', creator:seed.creator, method:'curated '+seed.kind};
}
const recovery = {
  "jean-francois-millet": {
    "file": "Jean-François Millet. Auto-retrato.jpg",
    "creator": "Jean-François Millet",
    "kind": "self-portrait"
  },
  "utagawa-hiroshige": {
    "file": "Memorial Portrait of Hiroshige, by Kunisada.jpg",
    "creator": "Utagawa Kunisada",
    "kind": "historical memorial portrait"
  },
  "antoine-watteau": {
    "file": "Rosalba Carriera Portrait Antoine Watteau.jpg",
    "creator": "Rosalba Carriera",
    "kind": "historical portrait"
  },
  "jean-antoine-watteau": {
    "file": "Rosalba Carriera Portrait Antoine Watteau.jpg",
    "creator": "Rosalba Carriera",
    "kind": "historical portrait"
  },
  "pieter-bruegel-the-elder": {
    "file": "Wierix, Johannes (attributed to) - Portrait of Pieter Bruegel (I) - 1571 - WGA12414.jpg",
    "creator": "Attributed to Johannes Wierix",
    "kind": "historical engraving"
  },
  "edvard-munch": {
    "file": "Edvard Munch - Self-Portrait (1895) G0192-59 - Google Art Project.jpg",
    "creator": "Edvard Munch",
    "kind": "self-portrait"
  },
  "francisco-goya": {
    "file": "Goya Self-portrait.jpg",
    "creator": "Francisco Goya",
    "kind": "self-portrait"
  },
  "francisco-de-goya": {
    "file": "Goya Self-portrait.jpg",
    "creator": "Francisco Goya",
    "kind": "self-portrait"
  },
  "j-m-w-turner": {
    "file": "Turner selfportrait.jpg",
    "creator": "J. M. W. Turner",
    "kind": "self-portrait"
  },
  "michelangelo": {
    "file": "Michelangelo Daniele da Volterra.jpg",
    "creator": "Daniele da Volterra",
    "kind": "historical portrait"
  },
  "john-singer-sargent": {
    "file": "John Singer Sargent - autoportrait 1906.jpg",
    "creator": "John Singer Sargent",
    "kind": "self-portrait"
  },
  "theodore-gericault": {
    "file": "Portrait of Théodore Gericault MET DP879349.jpg",
    "creator": "",
    "kind": "historical portrait"
  },
  "honore-daumier": {
    "file": "Honore Daumier-Nadar.jpg",
    "creator": "Nadar",
    "kind": "historical photograph"
  },
  "salvator-rosa": {
    "file": "Self-Portrait MET DP323414.jpg",
    "creator": "Salvator Rosa",
    "kind": "self-portrait"
  },
  "jean-simeon-chardin": {
    "file": "Jean Siméon Chardin - Self-Portrait - WGA04785.jpg",
    "creator": "Jean Siméon Chardin",
    "kind": "self-portrait"
  },
  "rosa-bonheur": {
    "file": "Anna Klumpke - Portrait Rosa Bonheur (1898).jpg",
    "creator": "Anna Elizabeth Klumpke",
    "kind": "historical portrait"
  },
  "benjamin-west": {
    "file": "Benjamin West - Self-Portrait - WGA25557.jpg",
    "creator": "Benjamin West",
    "kind": "self-portrait"
  },
  "edouard-vuillard": {
    "file": "Édouard Vuillard 001.jpg",
    "creator": "Édouard Vuillard",
    "kind": "self-portrait"
  },
  "eugene-boudin": {
    "file": "Eugène Boudin, 1896.jpg",
    "creator": "Unknown photographer",
    "kind": "historical photograph"
  },
  "william-bouguereau": {
    "file": "Self portrait, by William Bouguereau.jpg",
    "creator": "William-Adolphe Bouguereau",
    "kind": "self-portrait"
  },
  "william-adolphe-bouguereau": {
    "file": "Self portrait, by William Bouguereau.jpg",
    "creator": "William-Adolphe Bouguereau",
    "kind": "self-portrait"
  },
  "claude-lorrain": {
    "file": "Claude Gellée, dit le Lorrain, Self-portrait.jpg",
    "creator": "Claude Lorrain",
    "kind": "self-portrait"
  },
  "claude-lorrain-claude-gellee": {
    "file": "Claude Gellée, dit le Lorrain, Self-portrait.jpg",
    "creator": "Claude Lorrain",
    "kind": "self-portrait"
  },
  "adriaen-brouwer": {
    "file": "Portrait of Adriaen Brouwer by Anthony van Dyck.jpg",
    "creator": "Anthony van Dyck",
    "kind": "historical portrait"
  },
  "elisabeth-louise-vigee-lebrun": {
    "file": "Elisabeth Vigée-Lebrun - Self-Portrait - WGA25086.jpg",
    "creator": "Elisabeth Vigée-Lebrun",
    "kind": "self-portrait"
  },
  "henri-rousseau": {
    "file": "Henri Rousseau - Self-portrait of the Artist with a Lamp.jpg",
    "creator": "Henri Rousseau",
    "kind": "self-portrait"
  }
};
const recoveryV5 = {
  "maurice-denis": {
    "file": "115 Maurice Denis Portrait de l'artiste à l'âge de 18 ans.jpg",
    "creator": "Maurice Denis",
    "kind": "self-portrait"
  },
  "alexandre-gabriel-decamps": {
    "file": "Alexandre Gabriel Decamps autoportrait.jpg",
    "creator": "Alexandre-Gabriel Decamps",
    "kind": "self-portrait"
  },
  "samuel-cooper": {
    "file": "Samuel Cooper self-portrait.jpg",
    "creator": "Samuel Cooper",
    "kind": "self-portrait"
  },
  "sir-william-beechey": {
    "file": "Sir William Beechey by Sir William Beechey.jpg",
    "creator": "William Beechey",
    "kind": "self-portrait"
  },
  "ernest-meissonier": {
    "file": "Jean-Louis Ernest Meissonier autoportrait.jpg",
    "creator": "Ernest Meissonier",
    "kind": "self-portrait"
  },
  "ferdinand-georg-waldmuller": {
    "file": "Ferdinand Georg Waldmüller - Selbstporträt in jungen Jahren (1828).jpg",
    "creator": "Ferdinand Georg Waldmüller",
    "kind": "self-portrait"
  },
  "giovanni-boldini": {
    "file": "Giovanni Boldini01.jpg",
    "creator": "Giovanni Boldini",
    "kind": "self-portrait"
  },
  "john-sloan": {
    "file": "Self-Portrait Sloan.jpg",
    "creator": "John Sloan",
    "kind": "self-portrait"
  },
  "jules-breton": {
    "file": "Jules Breton - Autoportrait.jpg",
    "creator": "Jules Breton",
    "kind": "self-portrait"
  },
  "albert-besnard": {
    "file": "Albert Besnard, Self-Portrait, 1893, NGA 83882.jpg",
    "creator": "Albert Besnard",
    "kind": "self-portrait"
  },
  "amedeo-modigliani": {
    "file": "Selbstbildnis Modigliani.jpg",
    "creator": "Amedeo Modigliani",
    "kind": "self-portrait"
  },
  "andrea-del-sarto": {
    "file": "Andredelsartoselfportrait.jpeg",
    "creator": "Andrea del Sarto",
    "kind": "self-portrait"
  },
  "asher-b-durand": {
    "file": "Asher B. Durand - Self-portrait (1835).jpg",
    "creator": "Asher B. Durand",
    "kind": "self-portrait"
  },
  "felix-vallotton": {
    "file": "Félix Vallotton autoportrait 1.jpg",
    "creator": "Félix Vallotton",
    "kind": "self-portrait"
  },
  "friedrich-amerling": {
    "file": "Friedrich von Amerling 019.jpg",
    "creator": "Friedrich von Amerling",
    "kind": "self-portrait"
  },
  "george-inness": {
    "file": "Daniel Huntington - Portrait of George Inness (National Academy of Design).jpg",
    "creator": "Daniel Huntington",
    "kind": "historical portrait"
  },
  "giovanni-battista-piazzetta": {
    "file": "Giovanni Battista Piazzetta - Self-Portrait, 1735 - Google Art Project.jpg",
    "creator": "Giovanni Battista Piazzetta",
    "kind": "self-portrait"
  },
  "giovanni-segantini": {
    "file": "Segantini Selbstportrait1893.jpg",
    "creator": "Giovanni Segantini",
    "kind": "self-portrait"
  },
  "hans-baldung": {
    "file": "Hans Baldung, Self-Portrait.jpg",
    "creator": "Hans Baldung",
    "kind": "self-portrait"
  },
  "hans-baldung-called-hans-baldung-grien": {
    "file": "Hans Baldung, Self-Portrait.jpg",
    "creator": "Hans Baldung",
    "kind": "self-portrait"
  },
  "ivan-konstantinovich-aivazovsky-hovhannes-aivazian": {
    "file": "Aivazovsky - Self-portrait 1874.jpg",
    "creator": "Ivan Aivazovsky",
    "kind": "self-portrait"
  },
  "jacopo-tintoretto": {
    "file": "Jacopo Tintoretto - Self-Portrait - WGA22702.jpg",
    "creator": "Jacopo Tintoretto",
    "kind": "self-portrait"
  },
  "john-james-audubon": {
    "file": "Audubon, John James (Healy, 1838).jpg",
    "creator": "George Peter Alexander Healy",
    "kind": "historical portrait"
  },
  "piet-mondrian": {
    "file": "Mondrian, Piet - Self-portrait 1918.jpg",
    "creator": "Piet Mondrian",
    "kind": "self-portrait"
  },
  "thomas-eakins": {
    "file": "Eakins self portrait.jpg",
    "creator": "Thomas Eakins",
    "kind": "self-portrait"
  },
  "marie-guillemine-benoist": {
    "file": "Portrait of the artist (Self-portrait) - Marie-Guillemine Benoist.jpg",
    "creator": "Marie-Guillemine Benoist",
    "kind": "self-portrait"
  },
  "maerten-van-heemskerck": {
    "file": "Heemskerck-zelfp-detail.jpg",
    "creator": "Maerten van Heemskerck",
    "kind": "self-portrait detail"
  },
  "simon-vouet": {
    "file": "Simon Vouet - Self-Portrait - WGA25344.jpg",
    "creator": "Simon Vouet",
    "kind": "self-portrait"
  },
  "giovanni-battista-pittoni": {
    "file": "Giambattista Pittoni, portrait by Bartolomeo Nazari.jpg",
    "creator": "Bartolomeo Nazari",
    "kind": "historical portrait"
  },
  "hippolyte-jean-flandrin": {
    "file": "Self-portrait with hat-Hyppolyte Flandrin-B1278-IMG 0461.jpg",
    "creator": "Hippolyte Flandrin",
    "kind": "self-portrait"
  },
  "sir-edward-burne-jones": {
    "file": "Frederick Hollyer portrait of Edward Burne-Jones c1882 - cropped and downsized.jpg",
    "creator": "Frederick Hollyer",
    "kind": "historical photograph"
  }
};
Object.assign(recovery,recoveryV5);
const recoveryAliases = {
  "botticelli": "sandro-botticelli",
  "botticelli-alessandro-di-mariano-filipepi": "sandro-botticelli",
  "gerard-ter-borch-the-younger": "gerard-ter-borch"
};
const blocked = new Map();
const hosts = new Set(['en.wikipedia.org','www.wikidata.org','commons.wikimedia.org','upload.wikimedia.org','thumb.wikimedia.org','collectionapi.metmuseum.org','images.metmuseum.org','openaccess-api.clevelandart.org','openaccess-cdn.clevelandart.org','api.artic.edu','www.artic.edu']);
async function request(url, binary = false) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !hosts.has(u.hostname) || u.username || u.password) throw Error('Unapproved source URL');
  if(blocked.has(u.hostname)) throw Error('Provider paused: '+u.hostname+' — '+blocked.get(u.hostname));
  for (let i=0; i<3; i++) {
    // Sequential, deliberately slow; only the owner's computer calls these APIs.
    await sleep(700);
    let r;
    try { r = await fetch(u, {headers: {'User-Agent':ua, Accept: binary ? 'image/jpeg,image/png,image/webp' : 'application/json'}, signal: AbortSignal.timeout(25000), redirect:'error'}); }
    catch(e) { if (i===2) { blocked.set(u.hostname,'connection failed'); throw e; } await sleep(2000*(i+1)); continue; }
    if (r.status===429 || r.status===503) {
      const h=r.headers.get('retry-after'); const delay=h ? (/^\d+$/.test(h) ? +h*1000 : Math.max(0,Date.parse(h)-Date.now())) : 10000*(i+1);
      await r.body?.cancel();
      if (!Number.isFinite(delay) || delay>120000 || i===2) { blocked.set(u.hostname,'rate limited'); throw Error('Provider rate limited: '+u.hostname+'; rerun later to resume'); }
      await sleep(Math.max(5000,delay)); continue;
    }
    if (!r.ok) { await r.body?.cancel(); throw Error('HTTP '+r.status+' '+u.hostname); }
    if (!binary) {
      const j=await r.json();
      if (j.error?.code==='maxlag') {
        const h=r.headers.get('retry-after');
        const delay=h ? (/^\d+$/.test(h) ? +h*1000 : Math.max(0,Date.parse(h)-Date.now())) : 5000*(i+1);
        if (!Number.isFinite(delay) || delay>120000 || i===2) {
          blocked.set(u.hostname,'maxlag');
          throw Error('Provider busy (maxlag): '+u.hostname+'; other sources will continue');
        }
        console.log('  '+u.hostname+' busy; retry after '+Math.max(5000,delay)/1000+'s');
        await sleep(Math.max(5000,delay)); continue;
      }
      if(j.error) throw Error(j.error.code || 'API error');
      return j;
    }
    if (!/^image\/(?:jpeg|png|webp)(?:;|$)/i.test(r.headers.get('content-type')||'')) { await r.body?.cancel(); throw Error('Unexpected image content type'); }
    const max=4*1024*1024; if (Number(r.headers.get('content-length'))>max) { await r.body?.cancel(); throw Error('Image exceeds 4 MB'); }
    const reader=r.body.getReader(), chunks=[]; let size=0;
    try { while(true) { const {done,value}=await reader.read(); if(done) break; size+=value.length; if(size>max) { await reader.cancel(); throw Error('Image exceeds 4 MB'); } chunks.push(Buffer.from(value)); } } finally { reader.releaseLock(); }
    return Buffer.concat(chunks);
  }
}
const api = (host, params) => request('https://'+host+'/w/api.php?'+new URLSearchParams({format:'json',maxlag:'5',...params}));
const plain = s => String(s || '').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,500);
async function commonsFile(file, curated = false) {
  const r = await api('commons.wikimedia.org',{action:'query',titles:'File:'+file,prop:'imageinfo',iiprop:'url|mime|size|extmetadata',iiurlwidth:'330',iiextmetadatalanguage:'en',formatversion:'2',redirects:'1'});
  const p = r.query?.pages?.[0], info = p?.imageinfo?.[0], m=info?.extmetadata;
  if (!info || !isPD(m?.LicenseShortName?.value)) return null;
  const title=p.title?.replace(/^File:/,'') || file;
  if (!curated && /\b(?:grave|tomb|signature|memorial|plaque|birthplace|death mask|house|monument|workshop|stamp|coin|autograph|atelier)\b/i.test(title)) return null;
  if (!info.descriptionurl) return null;
  const imageUrl = info.url && info.size > 0 && info.size <= 350000 ? info.url : info.thumburl;
  if (!imageUrl) return null;
  return {url:imageUrl, source:info.descriptionurl, title, license:m.LicenseShortName.value, creator:plain(m.Artist?.value),description:plain(m.ImageDescription?.value),objectName:plain(m.ObjectName?.value)};
}
async function ownPortrait(a) {
  // Exact self-portrait title; the museum's current catalogue verifies rights and identity.
  for (const p of a.list.filter(p => /^self[- ]portrait(?:$|\s+(?:with|in|as|at)\b)/i.test((p.title||'').trim()))) {
    try {
      if (p.museum==='The Metropolitan Museum of Art' && /^\d+$/.test(String(p.id))) {
        const d=await request('https://collectionapi.metmuseum.org/public/collection/v1/objects/'+p.id);
        if (d.isPublicDomain===true && /^self[- ]portrait(?:$|\s+(?:with|in|as|at)\b)/i.test(d.title||'') && [...a.names].some(n=>norm(n)===norm(d.artistDisplayName)) && d.primaryImageSmall) return {url:d.primaryImageSmall,source:d.objectURL,title:d.title,license:'Public domain (Met Open Access)',creator:d.artistDisplayName,method:'museum self-portrait'};
      }
      if (p.museum==='The Cleveland Museum of Art') {
        const acc=/\/art\/([\d.]+)\/?$/.exec(p.objectURL||'')?.[1]; if (!acc) continue;
        const d=(await request('https://openaccess-api.clevelandart.org/api/artworks/?accession_number='+encodeURIComponent(acc))).data?.[0];
        if (d && d.accession_number===acc && /^self[- ]portrait(?:$|\s+(?:with|in|as|at)\b)/i.test(d.title||'') && d.share_license_status==='CC0' && d.creators?.some(c=>[...a.names].some(n=>norm(c.description).startsWith(norm(n)+' ') || norm(c.description)===norm(n))) && d.images?.web?.url) return {url:d.images.web.url,source:p.objectURL,title:d.title,license:'CC0 (Cleveland Museum of Art)',creator:a.name,method:'museum self-portrait'};
      }
      const u=new URL(p.thumb||'https://invalid.invalid');
      if (u.hostname==='commons.wikimedia.org' && u.pathname.startsWith('/wiki/Special:FilePath/')) {
        const c=await commonsFile(decodeURIComponent(u.pathname.slice('/wiki/Special:FilePath/'.length)));
        if(c) return {...c,method:'catalogue self-portrait'};
      }
    } catch(e) { /* Independent museum or identity-based sources may still work. */ }
  }
  return null;
}
// Independent read-only Wikipedia lookup. Keep maxlag protection on every API.
// No guessing from similarly named people: exact title or name in lead, life dates,
// artistic occupation and explicit portrait evidence on the Commons file page.
function wikiIdentity(a,p) {
  if (!p || p.missing || p.ns!==0 || p.pageprops?.disambiguation!==undefined) return false;
  const names=[...a.names].map(norm);
  const lead=String(p.extract||'').slice(0,650);
  const heading=norm(String(p.title||'').replace(/\s*\([^)]*\)\s*$/,''));
  const early=norm(lead.slice(0,140));
  if(!names.some(n=>heading===n || early===n || early.startsWith(n+' '))) return false;
  if(!/\b(?:painter|artist|printmaker|miniaturist|draughtsman|draftsman|illustrator)\b/i.test(lead)) return false;
  return lifePairs(a).some(([b,d])=>new RegExp('\\b'+b+'\\b[^0-9]*(?:[0-9]{1,2}[^0-9]+){0,2}'+d+'\\b').test(lead.slice(0,300)) || new RegExp('\\b'+b+'\\b.{0,100}\\b'+d+'\\b','s').test(lead.slice(0,240)));
}
function portraitEvidence(a,p,c) {
  const names=[...a.names,p.title].map(n=>norm(String(n).replace(/\s*\([^)]*\)\s*$/,''))).filter(n=>n.length>2);
  const label=norm([c.title,c.description,c.objectName].join(' '));
  const named=names.some(n=>(' '+label+' ').includes(' '+n+' '));
  if(!named) return false;
  const title=norm(c.title.replace(/\.[^.]+$/,''));
  // Page-image association alone is insufficient; require portrait metadata or exact filename.
  return /\b(?:portrait|selfportrait|autoportrait|autorretrato|selbstbildnis|photograph|photo|headshot|bust|engraving|portraiture)\b/i.test(label) || names.includes(title);
}
async function wikipediaLookup(a) {
  if(!lifePairs(a).length) return {status:'needs identity review'};
  for(const name of a.names) {
    const r=await api('en.wikipedia.org',{action:'query',titles:name,redirects:'1',prop:'extracts|pageimages|pageprops',exintro:'1',explaintext:'1',piprop:'name',pilicense:'free',formatversion:'2'});
    const p=r.query?.pages?.[0];
    if(!wikiIdentity(a,p) || !p.pageimage) continue;
    const c=await commonsFile(p.pageimage);
    if(c && portraitEvidence(a,p,c)) return {asset:{...c,method:'Wikipedia biography + Commons portrait',entity:'https://en.wikipedia.org/wiki/'+encodeURIComponent(p.title.replace(/ /g,'_'))}};
  }
  return {status:'no verified portrait from Wikipedia; manual review'};
}
async function lookup(a) {
  if (!lifePairs(a).length) return {status:'needs identity review'};
  let ids = [];
  for (const name of a.names) {
    const r=await api('www.wikidata.org',{action:'wbsearchentities',search:name,language:'en',type:'item',limit:'10'});
    ids.push(...(r.search||[]).map(x=>x.id).filter(id=>/^Q\d+$/.test(id)));
  }
  ids=[...new Set(ids)]; if(!ids.length) return {status:'no identity match'};
  const r=await api('www.wikidata.org',{action:'wbgetentities',ids:ids.join('|'),props:'labels|aliases|claims',languages:'en'});
  const found=Object.values(r.entities||{}).filter(e=>matches(a,e));
  if(found.length!==1) return {status:found.length?'ambiguous identity':'no exact name and life dates match'};
  const e=found[0], pics=values(e,'P18').filter(x=>typeof x==='string');
  pics.sort((x,y)=>Number(/self[- ]portrait/i.test(y))-Number(/self[- ]portrait/i.test(x)));
  for (const file of [...new Set(pics)].slice(0,5)) {
    const c=await commonsFile(file);
    if(c) return {asset:{...c,method:'Wikidata identity + Commons image',entity:'https://www.wikidata.org/wiki/'+e.id}};
  }
  return {status:'no eligible public-domain image',entity:e.id};
}
async function install(a, candidate) {
  const b=await request(candidate.url,true), ext=imageType(b);
  const hash=crypto.createHash('sha256').update(b).digest('hex').slice(0,12);
  const base=a.key+'-'+hash+'.'+ext;
  fs.writeFileSync(path.join(folder,base),b);
  return {name:a.name,file:'/artist-portraits/'+base,title:candidate.title,source:candidate.source,license:candidate.license,creator:candidate.creator||'',method:candidate.method,entity:candidate.entity||null,visualReview:'pending'};
}
// Explicitly selected sources only; no automatic weakening of identity rules.
async function recoveryAsset(a) {
  const item = recovery[a.key];
  if (!item) return null;
  const c = await commonsFile(item.file, true);
  if (!c) return null;
  // Require the exact selected file, not an unrelated redirect.
  if (c.title.normalize('NFC').replace(/_/g,' ') !== item.file.normalize('NFC').replace(/_/g,' ')) return null;
  return {...c, creator:c.creator || item.creator, method:'curated recovery '+item.kind};
}
function copyAlias(a, manifest) {
  const key = recoveryAliases[a.key];
  if (!key || !installed({key},manifest)) return null;
  const original=manifest[key];
  const b=fs.readFileSync(path.join(folder,path.basename(original.file)));
  const ext=imageType(b), hash=crypto.createHash('sha256').update(b).digest('hex').slice(0,12);
  if (!original.file.endsWith('-'+hash+'.'+ext)) return null;
  const base=a.key+'-'+hash+'.'+ext;
  fs.writeFileSync(path.join(folder,base),b);
  return {...original,name:a.name,file:'/artist-portraits/'+base,method:'explicit alias of '+key,visualReview:'pending'};
}
function installed(a,manifest) {
  const f=manifest[a.key]?.file;
  return typeof f==='string' && new RegExp('^/artist-portraits/'+a.key+'-[a-f0-9]{12}\\.(jpg|png|webp)$').test(f) && fs.existsSync(path.join(folder,path.basename(f)));
}

function artistLifeMatch(a, display) {
  const text = String(display || '');
  return lifePairs(a).some(([b,d])=>new RegExp('\\b'+b+'\\s*[–—-]\\s*'+d+'\\b').test(text));
}
function exactSelfTitle(t) { return /^self[- ]portrait$/i.test(String(t||'').trim()); }
function aicPortrait(a,d) {
  if(!d || d.is_public_domain !== true || !exactSelfTitle(d.title) || ![...a.names].some(n=>norm(n)===norm(d.artist_title)) || !artistLifeMatch(a,d.artist_display) || !/^[a-f0-9-]{36}$/i.test(String(d.image_id||'')) || !Number.isSafeInteger(d.id) || d.id<1) return null;
  return {url:'https://www.artic.edu/iiif/2/'+d.image_id+'/full/400,/0/default.jpg',source:'https://www.artic.edu/artworks/'+d.id,title:d.title,license:'CC0 (Art Institute of Chicago Open Access)',creator:d.artist_title,method:'museum self-portrait (AIC)'};
}
function metPortrait(a,d) {
  if(!d || d.isPublicDomain !== true || !exactSelfTitle(d.title) || ![...a.names].some(n=>norm(n)===norm(d.artistDisplayName)) || !lifePairs(a).some(([b,e])=>String(b)===String(d.artistBeginDate).trim()&&String(e)===String(d.artistEndDate).trim()) || !d.primaryImageSmall || !/^https:\/\/www\.metmuseum\.org\/art\/collection\/search\/\d+/.test(d.objectURL||'')) return null;
  return {url:d.primaryImageSmall,source:d.objectURL,title:d.title,license:'Public domain (Met Open Access)',creator:d.artistDisplayName,method:'museum self-portrait (Met)'};
}
async function museumRecovery(a) {
  if(!lifePairs(a).length) return {status:'needs identity review; no exact life dates',v5:'complete'};
  const failures=[];
  // Independent, read-only museum searches outside the TROY catalogue; one AIC query and at most five Met object requests.
  try {
    const p=new URLSearchParams({q:a.name+' self portrait',limit:'12',fields:'id,title,artist_title,artist_display,image_id,is_public_domain','query[term][is_public_domain]':'true'});
    const r=await request('https://api.artic.edu/api/v1/artworks/search?'+p);
    for(const d of r.data||[]) { const c=aicPortrait(a,d); if(c) return {asset:c}; }
  } catch(e) { failures.push('AIC: '+e.message); }
  try {
    const p=new URLSearchParams({q:a.name+' self portrait',hasImages:'true'});
    const r=await request('https://collectionapi.metmuseum.org/public/collection/v1/search?'+p);
    for(const id of (r.objectIDs||[]).filter(x=>Number.isSafeInteger(x)&&x>0).slice(0,5)) {
      const d=await request('https://collectionapi.metmuseum.org/public/collection/v1/objects/'+id);
      const c=metPortrait(a,d); if(c) return {asset:c};
    }
  } catch(e) { failures.push('Met: '+e.message); }
  return failures.length?{status:'museum scan incomplete',detail:failures.join('; '),v5:'retry'}:{status:'no exact museum self-portrait; manual review',v5:'complete'};
}
function reviewQueue(all,manifest,report) {
  const rows=all.filter(a=>!installed(a,manifest)).map(a=>({name:a.name,key:a.key,status:report[a.key]?.status||'not processed',commons:nonPerson(a.name)||/^(?:budapest master|northern or central highlands artist|d\. b\.)$/i.test(a.name)?null:'https://commons.wikimedia.org/w/index.php?'+new URLSearchParams({search:a.name+' portrait',title:'Special:MediaSearch',type:'image'})}));
  write(path.join(root,'data','artist-portrait-review-queue.json'),rows);
}

async function main() {
  const raw=read(path.join(root,'data','paintings.json'));
  const list=Array.isArray(raw)?raw:raw.paintings;
  if(!Array.isArray(list)||!list.length) throw Error('No paintings in data/paintings.json');
  const all=groups(list), args=process.argv.slice(2);
  const v5=args.includes('--v5-only') || args.includes('--v5-curated');
  const priority=a=>v5?recoveryV5[a.key]:recovery[a.key]||recoveryAliases[a.key]||seedAsset(a);
  const ordered=[...all.filter(priority), ...all.filter(a=>!priority(a))];
  console.log(`${list.length} paintings; ${all.length} existing artist groups.`);
  if(args.includes('--dry-run')) { console.log('Dry run only; no downloads or file changes.'); return; }
  const manifest=read(manifestPath,{}), report=read(reportPath,{});
  if(!manifest || Array.isArray(manifest) || typeof manifest!=='object' || !report || Array.isArray(report) || typeof report!=='object') throw Error('Invalid existing manifest or report');
  fs.mkdirSync(folder,{recursive:true});
  const limitArg=args.find(s=>s.startsWith('--limit='));
  const limit=limitArg?Number(limitArg.slice(8)):Infinity;
  if(limit!==Infinity && (!Number.isSafeInteger(limit)||limit<1)) throw Error('Invalid --limit');
  let tried=0;
  for (const a of ordered) {
    if(args.includes('--v5-curated') && !recoveryV5[a.key]) continue;
    if(args.includes('--seed-only') && !seedAsset(a)) continue;
    if(args.includes('--recovery-only') && !recovery[a.key] && !recoveryAliases[a.key]) continue;
    if(installed(a,manifest)) continue;
    if(v5 && !args.includes('--retry') && !args.includes('--v5-curated') && report[a.key]?.v5==='complete' && !recoveryV5[a.key]) continue;
    if(tried>=limit) break;
    tried++;
    try {
      let result;
      if(nonPerson(a.name) || /^(?:budapest master|northern or central highlands artist|d\. b\.)$/i.test(a.name)) result={status:'anonymous or group; initials retained',...(v5?{v5:'complete'}:{})};
      else if(v5) {
        let failure='';
        if(recoveryV5[a.key]) {
          try { const asset=await recoveryAsset(a); if(asset) result={asset}; else failure='selected source not eligible or missing'; }
          catch(e) { failure=e.message; }
        }
        if(!result) {
          if(args.includes('--v5-curated')) result={status:'curated source unavailable; manual review',detail:failure,v5:'retry'};
          else { result=await museumRecovery(a); if(failure && !result.asset) { result.detail=[failure,result.detail].filter(Boolean).join('; '); result.v5='retry'; } }
        }
      } else {
        const alias=copyAlias(a,manifest);
        if(alias) manifest[a.key]=alias;
        if(!installed(a,manifest) && recovery[a.key]) {
          try { const asset=await recoveryAsset(a); if(asset) manifest[a.key]=await install(a,asset); }
          catch(e) { console.log('  Recovery source failed: '+e.message); if(args.includes('--recovery-only')) throw e; }
        }
        const seed=seedAsset(a);
        if(seed && !installed(a,manifest)) {
          try { manifest[a.key]=await install(a,seed); }
          catch(e) {
            if(args.includes('--seed-only')) throw e;
            console.log('  Curated download failed: '+e.message+'; trying other sources');
          }
        }
        if(manifest[a.key] && installed(a,manifest)) result={installed:true};
        else if(args.includes('--recovery-only')) result={status:'curated recovery unavailable; manual review'};
        else {
          const own=await ownPortrait(a);
          if(own) result={asset:own};
          else if(args.includes('--seed-only')) result={status:'curated download unavailable'};
          else {
            // The previous default depended on Wikidata for virtually every person.
            // Wikipedia is now the default; Wikidata is opt-in and never used to evade a pause.
            if(blocked.has('en.wikipedia.org') || blocked.has('commons.wikimedia.org')) result={status:'deferred: portrait provider paused'};
            else result=await wikipediaLookup(a);
            if(args.includes('--wikidata') && !result.asset && !blocked.has('www.wikidata.org') && !blocked.has('commons.wikimedia.org') && !blocked.has('en.wikipedia.org')) result=await lookup(a);
          }
        }
      }
      if(result.asset || result.installed) {
        if(result.asset) manifest[a.key]=await install(a,result.asset);
        write(manifestPath,manifest);
        report[a.key]={name:a.name,status:'installed; visual review pending',source:manifest[a.key].source};
      } else report[a.key]={name:a.name,...result};
    } catch(e) { report[a.key]={name:a.name,status:'error',detail:String(e.message||e),...(v5?{v5:'retry'}:{})}; }
    write(reportPath,report);
    console.log(`[${tried}] ${a.name}: ${report[a.key].status}${report[a.key].detail?' — '+report[a.key].detail:''}`);
  }
  write(manifestPath,manifest);
  if(v5) reviewQueue(all,manifest,report);
  const covered=all.filter(a=>installed(a,manifest)).length;
  console.log(`Artist portraits installed: ${covered} of ${all.length}. Others retain initials. Report: data/artist-portrait-report.json`);
  if(blocked.size) console.log('Paused providers: '+[...blocked].map(([h,r])=>h+' ('+r+')').join(', ')+'. Rerun later to retry missing artists.');
  console.log('Review the actual portraits and sources before deployment. Rerunning skips installed images and retries missing entries.');
}
if(require.main===module) main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={groups,lifePairs,matches,nonPerson,isPD,imageType,installed,seedAsset,request,main,wikiIdentity,portraitEvidence,wikipediaLookup,aicPortrait,metPortrait,artistLifeMatch,recoveryV5};
