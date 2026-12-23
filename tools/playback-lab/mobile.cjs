const https = require('node:https');
const { randomUUID, randomBytes, X509Certificate } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const privateIP = require('./certificate.cjs');
const { tone, streamer } = require('./mock.cjs');

function createLab(dir, host, phone, port = 8443) {
  const loopback = host === '127.0.0.1' && phone === host && port === 0;
  if (!loopback && (!privateIP(host) || !privateIP(phone) || phone === host || port !== 8443))
    throw Error('Specify distinct private laptop and phone IPv4 addresses');
  const read = name => readFileSync(join(dir, name));
  const cert = read('cert.pem');
  const leaf = new X509Certificate(cert);
  if (!leaf.checkIP(host) || Date.parse(leaf.validTo) <= Date.now()) throw Error('Regenerate fixtures for this IP');
  const files = [null, read('tone.mp3'), read('tone.m4a'), tone(1411244, 440)];
  if (files.slice(1).some(b => !b.length || b.length >= 2000000)) throw Error('Bad fixture size');
  const samples = { 1: { mime: 'audio/mpeg' }, 2: { mime: 'audio/mp4' }, 3: { mime: 'audio/wav' } };
  const code = randomBytes(6).toString('hex');
  const sessions = new Map();
  const tabs = new Map();
  let attempts = 0;
  const server = https.createServer({ cert, key: read('key.pem'), minVersion: 'TLSv1.2' }, (req, res) => {
    const origin = 'https://' + host + ':' + server.address().port;
    const h = req.headers;
    const end = (status, data = '') => res.writeHead(status).end(data);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; media-src 'self' blob:; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
    const post = req.method === 'POST';
    if (req.socket.remoteAddress !== phone || 'https://' + h.host !== origin ||
        (post && h.origin !== origin) || (!post && req.method !== 'GET') ||
        (h['sec-fetch-site'] && !['none','same-origin'].includes(h['sec-fetch-site']))) return end(403);
    if (req.url === '/') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return end(200, readFileSync(join(__dirname, 'mobile.html')));
    }
    if (['/mobile.js','/worker.js'].includes(req.url)) {
      res.setHeader('Content-Type', 'application/javascript');
      return end(200, "const GATEWAY=location.origin;\n" + readFileSync(join(__dirname, req.url)));
    }
    let sid = h.cookie?.match(/(?:^|; *)__Host-lab=([a-f0-9-]+)/)?.[1];
    if (post && req.url === '/pair') {
      if (attempts >= 10) return end(429);
      if (h['x-code'] !== code) { attempts++; return end(403); }
      if (!sessions.has(sid)) {
        if (sessions.size >= 12) return end(429);
        sid = randomUUID();
        sessions.set(sid, new Set());
        res.setHeader('Set-Cookie', '__Host-lab=' + sid + '; Path=/; Secure; HttpOnly; SameSite=Strict');
      }
      if (tabs.size >= 32) return end(429);
      const id = randomUUID(), token = randomUUID();
      tabs.set(id, { sid, token, transfers: [], ttl: 0 });
      sessions.get(sid).add(id);
      return end(200, JSON.stringify({ id, token }));
    }
    if (post && req.url === '/logout' && sessions.has(sid)) {
      for (const id of sessions.get(sid)) tabs.delete(id);
      sessions.delete(sid);
      res.setHeader('Set-Cookie', '__Host-lab=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0');
      return end(204);
    }
    const route = /^\/(control|native|audio|grant|expire|stats)\/([123])(?:\/([a-f0-9-]{36}))?$/.exec(req.url);
    if (!route) return end(403);
    const [, action, track, pathID] = route;
    const tab = tabs.get(pathID || h['x-tab']);
    if (!tab) return end(403);
    const bearer = h.authorization === 'Bearer ' + tab.token;
    const cookie = sid === tab.sid;
    if (action === 'stats' && bearer && !post) return end(200, JSON.stringify(tab.transfers));
    if (post && bearer && action === 'grant') {
      tab.track = track;
      tab.ttl = Date.now() + 60000;
      tab.grant = randomUUID();
      return end(200, tab.grant);
    }
    if (post && bearer && action === 'expire') { tab.ttl = 0; return end(204); }
    if (post || !['audio','native','control'].includes(action)) return end(403);
    // Only the synthetic control tone may play without cookies on the allowed phone.
    const proof = action === 'audio' ? bearer : action === 'control' || cookie;
    const valid = tab.track === track && tab.ttl > Date.now() &&
      (action !== 'audio' || h['x-playback'] === tab.grant);
    const denied = !proof ? 403 : action !== 'control' && !valid ? 401 : 0;
    if (denied) tab.transfers.push({ action, track, status: denied, sent: 0 });
    else {
      streamer(tab, files, samples)(req, res, track);
      const row = tab.transfers.at(-1);
      if (row && !row.status) Object.assign(row, { action, status: res.statusCode, mime: samples[track].mime });
      else tab.transfers.push({ action, track, status: res.statusCode, sent: 0 });
    }
    if (tab.transfers.length > 80) tab.transfers.shift();
    if (denied) return end(denied);
  });
  server.on('connection', socket => { if (socket.remoteAddress !== phone) socket.destroy(); });
  server.maxConnections = 24;
  return { code, server, start: () => server.listen(port, host) };
}
module.exports = createLab;
if (require.main === module) {
  const [dir, host, phone] = process.argv.slice(2);
  const lab = createLab(dir, host, phone);
  lab.server.once('listening', () => {
    console.log('https://' + host + ':8443/  Pairing code:', lab.code, '\nCtrl+C to stop. Automatic stop in 45 minutes.');
    setTimeout(() => { lab.server.close(); lab.server.closeAllConnections(); }, 45 * 60000).unref();
  });
  lab.start();
}
