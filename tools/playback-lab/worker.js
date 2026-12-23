// Served only by run.cjs on a disposable loopback origin.
const transfers = new Map();
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('message', event => {
  if (event.data === 'stop') {
    for (const controller of transfers.get(event.source.id) || []) controller.abort();
    event.ports[0]?.postMessage('stopped');
  }
});

async function proof(client, track, renew) {
  const channel = new MessageChannel();
  return new Promise(resolve => {
    const finish = data => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(data);
    };
    const timer = setTimeout(() => finish(null), 2500);
    channel.port1.onmessage = event => finish(event.data);
    client.postMessage({ track, renew }, [channel.port2]);
  });
}

async function serve(event, track) {
  const client = event.clientId && await self.clients.get(event.clientId);
  const deny = status => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
  if (!client || client.url !== location.origin + '/') return deny(403);
  const controller = new AbortController();
  const active = transfers.get(client.id) || new Set();
  transfers.set(client.id, active);
  active.add(controller);
  const done = () => {
    active.delete(controller);
    if (!active.size && transfers.get(client.id) === active) transfers.delete(client.id);
  };
  event.request.signal.addEventListener('abort', () => controller.abort(), { once: true });
  try {
    for (const renew of [false, true]) {
      const auth = await proof(client, track, renew);
      if (!auth) break;
      const headers = new Headers(auth);
      const range = event.request.headers.get('Range');
      if (range) headers.set('Range', range);
      const upstream = await fetch(GATEWAY + '/audio/' + track, {
        headers, signal: controller.signal, credentials: 'omit', cache: 'no-store', redirect: 'error',
      });
      if (![200, 206].includes(upstream.status)) {
        await upstream.body?.cancel();
        if (upstream.status === 401 && !renew && !controller.signal.aborted) continue;
        done();
        return new Response(null, { status: upstream.status === 416 ? 416 : 403,
          headers: { 'Cache-Control': 'no-store', 'Content-Range': upstream.headers.get('Content-Range') || '' } });
      }
      const out = new Headers({ 'Cache-Control': 'no-store' });
      for (const name of ['Content-Type', 'Content-Length', 'Content-Range', 'Accept-Ranges']) {
        if (upstream.headers.has(name)) out.set(name, upstream.headers.get(name));
      }
      const reader = upstream.body.getReader();
      const body = new ReadableStream({
        async pull(stream) {
          try {
            const chunk = await reader.read();
            if (chunk.done) { done(); stream.close(); }
            else stream.enqueue(chunk.value);
          } catch (err) { done(); stream.error(err); }
        },
        cancel() { controller.abort(); done(); return reader.cancel(); },
      });
      return new Response(body, { status: upstream.status, headers: out });
    }
    done();
    return deny(403);
  } catch { done(); return deny(502); }
}

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  const match = /^\/protected\/([123])(?:\/[a-f0-9-]{36})?$/.exec(url.pathname);
  if (url.origin === location.origin && !url.search && match && event.request.method === 'GET') {
    event.respondWith(serve(event, match[1]));
  }
});
