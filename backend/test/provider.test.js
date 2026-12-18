const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.ITUNES_COUNTRY = 'GB';
const provider = require('../services/musicService');

test('the configured storefront is used by both Apple endpoints and unavailable previews are excluded', async t => {
  const urls = [];
  t.mock.method(global, 'fetch', async url => {
    urls.push(new URL(url));
    if (url.includes('/search?')) {
      const entry = {
        trackId: 40, trackName: 'Test', artistName: 'Example',
        previewUrl: 'https://example.test/preview', artworkUrl100: 'https://example.test/100x100bb.jpg',
      };
      return Response.json({ results: [entry, { ...entry, trackId: 41, previewUrl: undefined }] });
    }
    return Response.json({ feed: { entry: [{
      id: { attributes: { 'im:id': '44' } }, 'im:artist': { label: 'Artist' },
      'im:name': { label: 'Title' }, 'im:image': [{ label: 'https://example.test/170x170bb.png' }],
      link: [{ attributes: { 'im:assetType': 'preview', href: 'https://example.test/track.m4a' },
        'im:duration': { label: '28000' } }],
    }] } });
  });
  const results = await provider.searchSongs('A & B + C');
  assert.equal(results.length, 1);
  assert.equal(urls[0].searchParams.get('country'), 'GB');
  assert.equal(urls[0].searchParams.get('term'), 'A & B + C');
  assert.equal(results[0].coverUrl, 'https://example.test/600x600bb.jpg');
  assert.equal(results[0].preview, true);
  const songs = await provider.topSongs();
  assert.match(urls[1].pathname, /^\/gb\/rss\/topsongs\//);
  assert.equal(songs[0].duration, 28);
  assert.equal(songs[0]._id, '44');
});
