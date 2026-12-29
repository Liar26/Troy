// One-off cleanup of the December 20 catalogue. No network or importer.
// Preview with node scripts/clean-data.js. Use --write only to apply the review.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const review = require('./commons-rights.json');
const root = path.resolve(__dirname, '..');
const dbPath = path.join(root, 'data', 'paintings.json');
const reportPath = path.join(root, 'reports', 'stage-1-unconfirmed.csv');
const original = fs.readFileSync(dbPath, 'utf8');
const db = JSON.parse(original);
const byId = new Map(db.paintings.map(p => [p.id, p]));
assert.equal(db.paintings.length, 4231);
assert.equal(byId.size, db.paintings.length, 'Duplicate IDs');
assert.equal(review.records.length, 542);
assert.equal(new Set(review.records.map(r => r.id)).size, review.records.length);
assert.ok(process.argv.length === 2 || (process.argv.length === 3 && process.argv[2] === '--write'));

// Wikidata labels at https://www.wikidata.org/wiki/Q214867 and /wiki/Q1117704.
// The five blank-node URLs have no reliable collection label. Keep their
// original values here for auditing. Never change an object or image URL.
const names = new Map([
  ['Q214867', 'National Gallery of Art'],
  ['Q1117704', 'Indianapolis Museum of Art'],
  ['Collection not recorded', ''],
  ['http://www.wikidata.org/.well-known/genid/96339d00960f46af8f0348af5c1d2d2b', ''],
  ['http://www.wikidata.org/.well-known/genid/862ed4639e71a3f925f45072629c211f', ''],
  ['http://www.wikidata.org/.well-known/genid/5cb94a9cbe24b9b1ddcd5d5b81fe206a', ''],
  ['http://www.wikidata.org/.well-known/genid/3482c689e4e1acff43f36e492af5844e', ''],
  ['http://www.wikidata.org/.well-known/genid/0a2330500176415932689991034663d6', ''],
  ['Metropolitan Museum of Art', 'The Metropolitan Museum of Art'],
  ['Cleveland Museum of Art', 'The Cleveland Museum of Art'],
  ['Museum of Fine Arts, Rouen', 'Musée des Beaux-Arts de Rouen'],
  ['Gemäldegalerie', 'Gemäldegalerie Berlin'],
]);

function counts() {
  const all = db.paintings;
  return {
    paintings: all.length,
    placeholders: all.filter(p => p.museum === 'Collection not recorded').length,
    raw: all.filter(p => /^(Q\d+$|https?:\/\/)/i.test(p.museum)).length,
    museumOptions: new Set(all.map(p => p.museum).filter(Boolean)).size,
    unnamed: all.filter(p => !p.museum).length,
    missingRights: all.filter(p => !p.rights).length,
    missingCommons: review.records.filter(r => !byId.get(r.id).rights).length
  };
}
const before = counts();
for (const p of db.paintings) {
  if (names.has(p.museum)) p.museum = names.get(p.museum);
}

// Pin every decision to the reviewed file, including the single local JPEG.
// The rights of the photographed painting and of its image can differ.
const pending = new Map();
for (const {id, file, rights, basis, credit} of review.records) {
  const p = byId.get(id);
  if (id === 33793426) {
    assert.equal(p.image, '/redon-the-cyclops.jpg');
    const bytes = fs.readFileSync(path.join(root, 'public', p.image));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),
      '1b89371abacf105f1f28ef91a79567080c49bc6de894084db35910ac2493223f');
  } else {
    const image = new URL(p.image);
    const prefix = '/wiki/Special:FilePath/';
    let name;
    if (image.origin === 'https://commons.wikimedia.org') {
      assert.ok(image.pathname.startsWith(prefix));
      name = image.pathname.slice(prefix.length);
    } else {
      assert.ok(['https://upload.wikimedia.org', 'https://thumb.wikimedia.org'].includes(image.origin));
      const match = /^\/wikipedia\/commons\/(?:thumb\/)?[0-9a-f]\/[0-9a-f]{2}\/([^/]+)(?:\/[^/]+)?$/.exec(image.pathname);
      assert.ok(match, 'Unexpected Commons image for ' + id);
      name = match[1];
    }
    assert.equal(decodeURIComponent(name).replaceAll(' ', '_'), file, 'Different file for ' + id);
  }
  const page = 'https://commons.wikimedia.org/wiki/File:' + encodeURIComponent(file);
  if (p.sourceImagePage) assert.equal(p.sourceImagePage, page);
  else p.sourceImagePage = page;
  if (!rights) {
    if (!p.rights) pending.set(id, basis);
    continue;
  }
  assert.match(rights, /^(Public domain|CC0|CC BY(?:-SA)? [234]\.0)$/);
  assert.equal(!!credit, rights.startsWith('CC BY'));
  if (p.rights) assert.equal(p.rights, rights, 'Rights conflict for ' + id);
  else p.rights = rights;
  if (credit) {
    if (p.imageCredit) assert.equal(p.imageCredit, credit);
    else p.imageCredit = credit;
  }
}
const after = counts();
assert.equal(after.raw + after.placeholders, 0);
assert.equal(after.missingCommons, pending.size);
console.table({before, after});

// Put Commons cases first. A museum CDN URL alone is not a licence.
function cell(value) {
  const s = String(value ?? '').replace(/[\r\n]+/g, ' ');
  return '"' + (/^\s*[=+@-]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"';
}
const unresolved = db.paintings.filter(p => !p.rights)
  .sort((a,b) => Number(pending.has(b.id)) - Number(pending.has(a.id)) || a.id - b.id);
const hidden = new Set(require('../data/hidden.json'));
const rows = unresolved.map(p => [p.id, p.title, p.artist, p.museum, p.sourceImagePage || '',
  p.objectURL, p.image, pending.get(p.id) || 'Museum API did not confirm rights for this image',
  hidden.has(p.id) ? 'Hidden' : 'Visible']);
const report = '\uFEFF' + [['ID','Title','Artist','Collection','Commons file','Record','Image','Reason','Visibility'], ...rows]
  .map(row => row.map(cell).join(',')).join('\n') + '\n';
const updated = JSON.stringify(db);

function writeIfChanged(filename, content) {
  if (fs.existsSync(filename) && fs.readFileSync(filename, 'utf8') === content) return;
  fs.mkdirSync(path.dirname(filename), {recursive:true});
  const temp = filename + '.' + process.pid + '.tmp';
  fs.writeFileSync(temp, content, {flag:'wx'});
  fs.renameSync(temp, filename);
}
if (process.argv[2] === '--write') {
  writeIfChanged(reportPath, report);
  writeIfChanged(dbPath, updated);
  console.log('Applied the review. Unconfirmed images hidden:', unresolved.filter(p => hidden.has(p.id)).length);
} else {
  console.log(original === updated ? 'Catalogue already clean.' : 'Dry run. No files written.');
}
