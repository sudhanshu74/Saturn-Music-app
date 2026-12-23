const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

function tone(size, frequency) {
  const b = Buffer.alloc(size);
  b.write('RIFF');
  b.writeUInt32LE(size - 8, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(44100, 24);
  b.writeUInt32LE(88200, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(size - 44, 40);
  for (let i = 44; i < size; i += 2) b.writeInt16LE(Math.round(500 * Math.sin(i * Math.PI * frequency / 44100)), i);
  return b;
}

async function listen(handler, tls) {
  const server = tls ? require('node:https').createServer(tls, handler) : http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { origin: (tls ? 'https' : 'http') + '://127.0.0.1:' + server.address().port,
    close() { server.close(); server.closeAllConnections(); } };
}

module.exports = async function mock({ tls, samples } = {}) {
  const files = [null, tone(500000, 220), tone(1000000, 330), tone(1999998, 440), tone(2000000, 550)];
  if (samples) {
    for (const [key, sample] of Object.entries(samples)) files[key] = sample.data;
  }
  const cookies = new Map();
  const state = { sessions: new Map(), transfers: [], grants: 0, preflights: 0, leaks: 0,
    session() {
      const token = randomUUID();
      this.sessions.set(token, {});
      return token;
    },
    bytes() { return this.transfers.reduce((sum, row) => sum + row.sent, 0); },
  };
  const gateway = await listen((req, res) => {
    const end = (status, data) => { res.statusCode = status; res.end(data); };
    const headers = req.headers;
    res.setHeader('Cache-Control', 'no-store');
    if (req.url.includes('?') || headers.cookie) state.leaks++;
    if (headers.origin !== site.origin) return end(403);
    res.setHeader('Access-Control-Allow-Origin', site.origin);
    res.setHeader('Access-Control-Allow-Headers', 'Authorization,X-Playback,Range');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range,Accept-Ranges');
    if (req.method === 'OPTIONS') { state.preflights++; return end(204); }
    const match = /^\/(grant|audio)\/([1234])$/.exec(req.url);
    if (!match) return end(404);
    const track = match[2];
    const session = state.sessions.get(headers.authorization?.match(/^Bearer (.+)$/)?.[1]);
    if (!session) return end(403);
    if (match[1] === 'grant' && req.method === 'POST') {
      state.grants++;
      session.track = track;
      session.grant = randomUUID();
      session.expiry = state.expireNext ? 0 : Date.now() + 60000;
      state.expireNext = false;
      return end(200, session.grant);
    }
    if (req.method !== 'GET' || !session.grant || headers['x-playback'] !== session.grant ||
        session.track !== track || session.expiry <= Date.now()) return end(401);
    return stream(req, res, track);
  }, tls);
  const stream = streamer(state, files, samples);
  const site = await listen((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (tls && req.url === '/bind' && req.method === 'POST') {
      const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
      if (!state.sessions.has(token) || req.headers.origin !== site.origin) return res.writeHead(403).end();
      const sid = randomUUID();
      cookies.set(sid, token);
      res.setHeader('Set-Cookie', 'mock=' + sid + '; Path=/native/; Secure; HttpOnly; SameSite=Strict');
      return res.writeHead(204).end();
    }
    const native = /^\/native\/([123])\/[a-f0-9-]+$/.exec(req.url);
    if (tls && /^\/control\/[123]$/.test(req.url)) {
      return stream(req, res, req.url.at(-1));
    }
    if (tls && native && req.method === 'GET') {
      const sid = req.headers.cookie?.match(/(?:^|; )mock=([a-f0-9-]+)/)?.[1];
      if (!state.sessions.has(cookies.get(sid))) {
        state.denied = (state.denied || 0) + 1;
        return res.writeHead(403).end();
      }
      return stream(req, res, native[1]);
    }
    if (req.url === '/codec-control.wav') {
      // A separate short, unprotected test tone to detect unavailable decoders.
      res.setHeader('Content-Type', 'audio/wav');
      return res.end(tone(44144, 180));
    }
    if (req.url === '/') {
      res.setHeader('Content-Type', 'text/html');
      return res.end('<!doctype html><script src="/client.js"></script>');
    }
    if (['/worker.js', '/client.js'].includes(req.url)) {
      res.setHeader('Content-Type', 'application/javascript');
      return res.end('const GATEWAY=' + JSON.stringify(gateway.origin) + ';\n' + readFileSync(join(__dirname, req.url)));
    }
    res.writeHead(404).end();
  }, tls);
  return Object.assign(state, { origin: site.origin, gateway: gateway.origin,
    close() { site.close(); gateway.close(); } });
};

module.exports.tone = tone;

function streamer(state, files, samples) {
  return function stream(req, res, track) {
    const headers = req.headers;
    const end = status => res.writeHead(status).end();
    const file = files[track];
    const range = headers.range;
    const parts = /^bytes=(\d+)-(\d*)$/.exec(range);
    let start = 0, last = file.length - 1;
    res.setHeader('Accept-Ranges', 'bytes');
    if (range) {
      if (parts) {
        start = Number(parts[1]);
        if (parts[2]) last = Math.min(last, Number(parts[2]));
      }
      if (!parts || start > last) {
        res.setHeader('Content-Range', 'bytes */' + file.length);
        return end(416);
      }
      res.statusCode = 206;
      res.setHeader('Content-Range', 'bytes ' + start + '-' + last + '/' + file.length);
    }
    const row = { track, start, last, sent: 0, range: !!range };
    state.transfers.push(row);
    res.setHeader('Content-Type', samples?.[track]?.mime || 'audio/wav');
    res.setHeader('Content-Length', last - start + 1);
    res.flushHeaders();
    let timer;
    res.on('close', () => { clearTimeout(timer); row.closed = true; });
    function write() {
      if (res.destroyed) return;
      if (state.interrupt && row.sent) { state.interrupt = false; return res.destroy(); }
      const chunk = file.subarray(start, Math.min(last + 1, start + 16384));
      start += chunk.length;
      row.sent += chunk.length;
      const ready = res.write(chunk);
      if (start > last) return res.end();
      const schedule = () => { timer = setTimeout(write, 20); };
      if (ready) schedule();
      else res.once('drain', schedule);
    }
    write();
  };
}
module.exports.streamer = streamer;
