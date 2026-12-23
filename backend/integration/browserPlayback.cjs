// Invoked only by the opt-in playback test with disposable users and data.
const { once } = require('node:events');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { resolve } = require('node:path');
const express = require('express');
const cors = require('cors');
const { tone } = require('../../tools/playback-lab/mock.cjs');

module.exports = async function browserPlayback({ redis, song, account, env }) {
  const frontend = resolve(__dirname, '../../frontend');
  const pw = require('playwright');
  const audio = tone(500000, 220);
  await song.constructor.updateOne({ _id: song._id }, { $set: {
    'audioStorage.bytes': audio.length, 'audioStorage.format': 'wav',
    'audioStorage.secureUrl': song.audioStorage.secureUrl.replace('.mp4', '.wav'),
  } });
  const legacy = new (require('mongoose').Types.ObjectId)();
  const file = new (require('mongoose').Types.ObjectId)();
  await require('../services/media').storeMedia(file, audio, 'audio/wav', legacy);
  const legacyTrack = { _id: String(legacy), audioUrl: '/api/releases/' + legacy + '/audio' };
  await song.constructor.create({ ...legacyTrack, title: 'Legacy', artist: 'Fixture', audioFile: file, coverUrl: '/art/orbit.webp' });
  const web = express(), api = express();
  const site = web.listen(0, '127.0.0.1');
  const server = api.listen(0, '127.0.0.1');
  const previous = process.env.SATURN_PLAYBACK_ENABLED;
  try {
    await Promise.all([once(site, 'listening'), once(server, 'listening')]);
    const origin = 'http://localhost:' + site.address().port;
    const backend = 'http://127.0.0.1:' + server.address().port;
    process.env.SATURN_PLAYBACK_ENABLED = 'true';
    Object.assign(env, { BACKEND_URL: backend, SATURN_PLAYBACK_BYTES: '10000000',
      SATURN_PLAYBACK_ORIGIN_BYTES: '10000000', CLOUDINARY_CLOUD_NAME: 'fixture',
      CLOUDINARY_API_KEY: randomUUID(), CLOUDINARY_API_SECRET: randomUUID(),
      SATURN_PLAYBACK_CAPACITY_JSON: JSON.stringify({ backend, cloud: 'fixture', noOverages: true,
        renderBytes: 10000000, cloudBytes: 10000000, verifiedAt: new Date().toISOString() }) });
    const seen = [];
    api.use(cors({ origin, exposedHeaders: ['Content-Range','Accept-Ranges','X-Saturn-Protected'] }));
    api.use((req, res, next) => {
      seen.push({ cookie: !!req.headers.cookie, bearer: !!req.headers.authorization,
        playback: req.path.startsWith('/api/playback/'), range: req.headers.range, site: req.headers['sec-fetch-site'] });
      next();
    });
    api.use('/api/releases', require('../routes/releases'));
    api.use('/api/playback', require('../routes/playback')({ origins: [origin], env, redis,
      fetchOrigin: async (_, { headers }) => {
        const range = headers.Range;
        const [start, end] = range ? range.slice(6).split('-').map(Number) : [0, audio.length - 1];
        return new Response(audio.subarray(start, end + 1), { status: range ? 206 : 200, headers: {
          'Content-Type': 'audio/wav', 'Content-Length': String(end - start + 1),
          'Content-Range': 'bytes ' + start + '-' + end + '/' + audio.length,
        } });
      } }));
    const esbuild = require(require.resolve('esbuild', { paths: [frontend] }));
    const bundle = await esbuild.build({ bundle: true, write: false, jsx: 'automatic',
      define: { 'import.meta.env': JSON.stringify({ VITE_PROTECTED_PLAYBACK: 'true', VITE_API_URL: backend }) },
      stdin: { resolveDir: frontend, loader: 'jsx', contents: [
        "import {createRoot} from 'react-dom/client';",
        "import {AudioProvider,useAudio} from './src/context/AudioContext';",
        "import {AuthContext} from './src/context/AuthContext';",
        'function Probe(){window.player=useAudio();return <button onClick={()=>player.play(window.track)}>Play</button>}',
        'createRoot(document.body).render(<AuthContext.Provider value={{user:{id:"local"}}}><AudioProvider><Probe/></AudioProvider></AuthContext.Provider>);',
      ].join('\n') } });
    web.get('/', (_, res) => res.send('<!doctype html><body><script src="/bundle.js"></script>'));
    web.get('/bundle.js', (_, res) => res.type('js').send(bundle.outputFiles[0].text));
    web.get('/saturn-playback.js', (_, res) => res.sendFile(resolve(frontend, 'public/saturn-playback.js')));
    for (const engine of ['chromium', 'firefox']) {
      const browser = await pw[engine].launch(engine === 'chromium' ? { channel: 'chrome' } :
        { firefoxUserPrefs: { 'network.cookie.cookieBehavior': 1 } });
      try {
        const context = await browser.newContext();
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        seen.length = 0;
        await page.goto(origin);
        await page.waitForFunction(() => navigator.serviceWorker.controller && window.player);
        await page.evaluate(({ token, track }) => {
          localStorage.setItem('saturn_token', token);
          window.track = track;
        }, { token: account.token, track: { _id: String(song._id), audioUrl: song.audioUrl } });
        await page.click('button');
        await page.waitForFunction(() => player.playing && player.audio.currentTime > 0.1);
        const path = await page.evaluate(() => {
          player.audio.currentTime = 2;
          return player.audio.src;
        });
        assert.ok(path.startsWith(origin + '/__saturn_audio/'));
        await page.waitForFunction(() => player.audio.currentTime > 2.1);
        const other = await context.newPage();
        await other.goto(origin);
        assert.equal(await other.evaluate(async url => (await fetch(url)).status, path), 403);
        assert.equal(await page.evaluate(async url => {
          const res = await fetch(url, { headers: { Range: 'bytes=0-1' } });
          return res.status;
        }, path), 206);
        assert.ok(seen.some(r => r.playback && r.bearer && r.range));
        assert.ok(seen.every(r => !r.cookie && (!r.playback || r.bearer)));
        if (engine === 'chromium') assert.ok(seen.some(r => r.playback && r.site === 'cross-site'));
        await page.evaluate(() => localStorage.removeItem('saturn_token'));
        assert.equal(await page.evaluate(async url => (await fetch(url)).status, path), 403);
        await page.evaluate(() => player.forget(window.track._id));
        await page.waitForFunction(() => !player.song && !player.audio.getAttribute('src'));
        const before = seen.filter(r => r.playback).length;
        await page.evaluate(({ token, track }) => {
          localStorage.setItem('saturn_token', token);
          window.track = track;
        }, { token: account.token, track: legacyTrack });
        await page.click('button');
        await page.waitForFunction(() => player.playing && player.audio.currentTime > 0.1);
        assert.equal(seen.filter(r => r.playback).length, before);
        console.log(engine + ' player, seek, credentialless CORS, copied URL denial and GridFS passed');
      } finally { await browser.close(); }
    }
  } finally {
    if (previous === undefined) delete process.env.SATURN_PLAYBACK_ENABLED;
    else process.env.SATURN_PLAYBACK_ENABLED = previous;
    for (const listener of [site, server]) { listener.close(); listener.closeAllConnections(); }
  }
};
