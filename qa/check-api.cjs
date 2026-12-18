// Read-only check for the Render deployment before merging the UI.
// Run with the Render origin and the Vercel origin, in that order.
const assert = require('node:assert/strict');

function origin(value) {
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
      (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) {
    throw new Error('Use a public HTTPS origin without a path, or a local test server.');
  }
  return url.origin;
}

async function check() {
  const api = origin(process.argv[2]);
  const web = origin(process.argv[3]);
  async function get(path, status = 200) {
    const response = await fetch(api + '/api/' + path, {
      headers: { Origin: web }, redirect: 'error', signal: AbortSignal.timeout(90000),
    });
    assert.equal(response.status, status, path + ' returned HTTP ' + response.status);
    assert.equal(response.headers.get('access-control-allow-origin'), web, 'Check FRONTEND_URL on Render');
    assert.equal(response.headers.get('access-control-allow-credentials'), 'true', 'Check credentialed CORS');
    return response.json();
  }
  assert.equal((await get('health')).status, 'ok', 'Database unavailable');
  console.log('Database and browser origin checks passed');
  await get('playlists', 401);
  await get('songs/daily-mix', 401);
  assert.ok(Array.isArray(await get('releases')), 'New releases endpoint unavailable');
  console.log('Protected endpoints and artist catalog checks passed');
  const songs = await get('songs/trending');
  assert.ok(Array.isArray(songs) && songs.some(song => song.preview && song.audioUrl?.startsWith('https://')),
    'No playable chart previews');
  console.log('Chart returned ' + songs.length + ' previews. Continue with a browser login check.');
}
check().catch(err => {
  console.error('Hold the UI release. ' + err.message);
  process.exitCode = 1;
});
