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

test('Brevo receives plain text with the direct verification URL and no HTML tracking target', async t => {
  const text = 'Verify\n\nhttps://example.invalid/api/auth/verify/fixture';
  let payload;
  t.mock.method(global, 'fetch', async (_, options) => {
    payload = JSON.parse(options.body);
    return Response.json({});
  });
  await require('../services/emailService').sendEmail('test@example.invalid', 'Verify', text);
  assert.equal(payload.textContent, text);
  assert.ok(!('htmlContent' in payload));
});

test('signup mail sends the same code in both formats with a 12-second delivery deadline', async t => {
  const mail = require('../services/emailService');
  const timeout = t.mock.method(AbortSignal, 'timeout');
  const send = t.mock.method(global, 'fetch', async () => Response.json({}));
  const code = '123456';
  await mail.sendEmail('test@example.invalid', 'Verify', code, mail.resetEmail(code, true));
  const options = send.mock.calls[0].arguments[1];
  assert.equal(timeout.mock.calls[0].arguments[0], 12000);
  assert.equal(options.signal, timeout.mock.calls[0].result);
  const body = JSON.parse(options.body);
  assert.equal(body.textContent, code);
  assert.ok(body.htmlContent.includes(code) && body.htmlContent.includes('15 minutes of signup'));
  assert.doesNotMatch(body.htmlContent, /href=|reset your password/i);
});

test('reset email includes matching plain and HTML codes without links', async t => {
  const mail = require('../services/emailService');
  const otp = '012345';
  t.mock.method(global, 'fetch', async (_, options) => {
    const body = JSON.parse(options.body);
    assert.match(body.textContent, /012345/);
    assert.match(body.htmlContent, />012345</);
    assert.match(body.htmlContent, /10 minutes/);
    assert.doesNotMatch(body.htmlContent, /href=/);
    return Response.json({});
  });
  await mail.sendEmail('test@example.invalid', 'Reset', otp, mail.resetEmail(otp));
  assert.throws(() => mail.resetEmail('<script>'));
});
