'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { selectImage, apply, applyZoom, dominant, lookup } = require('../scripts/prepare-pictures');

const base = 'https://upload.wikimedia.org/wikipedia/commons/';
const url = base + '3/32/Example.jpg';
const scaled = n => base + 'thumb/3/32/Example.jpg/' + n + 'px-Example.jpg';
const painting = { id: 1, source: 'wikimedia', sourceImagePage: 'https://commons.wikimedia.org/wiki/File:Example.jpg' };

test('use an original only for a smaller native width', () => {
  const info = { url, width: 640, thumbwidth: 500, thumburl: scaled(500) };
  assert.equal(selectImage(info, 500), scaled(500));
  assert.equal(selectImage(info, 960), url);
  assert.equal(selectImage({ ...info, width: 500 }, 500), scaled(500));
  assert.equal(selectImage({ ...info, thumbwidth: 499 }, 500), undefined);
  assert.equal(selectImage({ ...info, thumburl: url }, 500), undefined);
  assert.throws(() => selectImage({ ...info, thumburl: 'https://example.org/file' }, 500));
});

test('imageinfo uses the site identity and maps Commons redirects back to the requested title', async t => {
  t.mock.method(globalThis, 'fetch', async (address, options) => {
    const u = new URL(address);
    assert.equal(u.origin, 'https://commons.wikimedia.org');
    assert.equal(u.searchParams.get('iiurlwidth'), '960');
    assert.equal(u.searchParams.get('titles'), 'File:Example.jpg');
    assert.equal(options.headers['User-Agent'], 'TROY-gallery/0.2 (https://github.com/Liar26/Troy)');
    return Response.json({ query: {
      redirects: [{ from: 'File:Example.jpg', to: 'File:New name.jpg' }],
      pages: [{ title: 'File:New name.jpg', imageinfo: [{ width: 640 }] }]
    } });
  });
  const images = await lookup([painting], 960);
  assert.equal(images.get('File:Example.jpg').width, 640);
});

test('apply checks file and width, preserves provenance and never assigns a guessed colour', () => {
  const result = { title: 'File:Example.jpg', thumb: scaled(500), image: url, width: 640, colours: ['blue', 'grey'] };
  const list = [{ ...painting }, { id: 2, image: 'museum.jpg' }];
  apply(list, { 1: result });
  assert.deepEqual(list[0], { ...painting, thumb: scaled(500), image: url, colours: ['blue','grey'] });
  assert.deepEqual(list[1], { id: 2, image: 'museum.jpg' });
  assert.throws(() => apply(list, { 1: { ...result, title: 'File:Other.jpg' } }));
  assert.throws(() => apply(list, { 1: { ...result, thumb: scaled(900) } }));
  assert.throws(() => apply(list, {}));
  const exact = { ...painting };
  apply([exact], { 1: { ...result, width: 500, thumb: url, image: url + '?utm_source=commons', colours: ['grey'] } });
  assert.equal(new URL(exact.thumb).searchParams.get('width'), '500');
  assert.equal(exact.image, url);
  assert.deepEqual(exact.colours, ['grey']);
});

test('offline sample keeps the two strongest colour groups', () => {
  assert.deepEqual(dominant([255,0,0,255, 0,0,255,255, 255,0,0,255, 0,0,0,255]), ['red','blue']);
});

test('zoom lookup requests only imageinfo, never the image itself', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async address => {
    calls.push(new URL(address));
    return Response.json({ query: { pages: [{ title: 'File:Example.jpg', imageinfo: [{
      url, width: 3000, thumburl: scaled(1920), thumbwidth: 1920
    }] }] } });
  });
  const files = await lookup([painting], 1920);
  assert.equal(selectImage(files.get('File:Example.jpg'), 1920), scaled(1920));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].pathname, '/w/api.php');
  assert.equal(calls[0].searchParams.get('prop'), 'imageinfo');
  assert.equal(calls[0].searchParams.get('iiurlwidth'), '1920');
});

test('zoom metadata leaves card, page and museum images alone', () => {
  const original = { ...painting, thumb: scaled(500), image: scaled(960) };
  const met = { id: 2, image: 'museum.jpg' };
  const list = [{ ...original }, { ...met }];
  const row = { title: 'File:Example.jpg', width: 3300, zoom: scaled(1920) + '?utm_campaign=imageinfo' };
  applyZoom(list, { 1: row });
  assert.deepEqual(list, [{ ...original, zoom: scaled(1920) }, met]);
  applyZoom(list, { 1: { ...row, width: 1320, zoom: url } });
  assert.deepEqual(list[0], { ...original, zoom: url });
  assert.throws(() => applyZoom(list, { 1: { ...row, zoom: scaled(960) } }));
  assert.throws(() => applyZoom(list, { 1: { ...row, zoom: url } }));
  assert.throws(() => applyZoom(list, { 1: { ...row, title: 'File:Other.jpg' } }));
  assert.throws(() => applyZoom(list, {}));
});
