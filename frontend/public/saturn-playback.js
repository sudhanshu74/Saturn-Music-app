// No caching, no arbitrary URL forwarding and no interception of unrelated traffic.
const active = new Map();
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('message', event => {
  for (const transfer of active.get(event.source.id) || []) {
    if (transfer.path === event.data?.stop) transfer.controller.abort();
  }
});

function ask(client, path, action) {
  const channel = new MessageChannel();
  return new Promise(resolve => {
    const finish = value => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 15000);
    channel.port1.onmessage = event => finish(event.data);
    client.postMessage({ path, action }, [channel.port2]);
  });
}

async function serve(event, id, path) {
  const deny = () => new Response(null, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  const client = event.clientId && await self.clients.get(event.clientId);
  if (!client || new URL(client.url).origin !== location.origin) return deny();
  const controller = new AbortController();
  const transfers = active.get(client.id) || new Set();
  const transfer = { path, controller };
  transfers.add(transfer);
  active.set(client.id, transfers);
  const done = () => {
    transfers.delete(transfer);
    if (!transfers.size && active.get(client.id) === transfers) active.delete(client.id);
    clearTimeout(timeout);
  };
  const timeout = setTimeout(() => controller.abort(), 100000);
  controller.signal.addEventListener('abort', done, { once: true });
  event.request.signal.addEventListener('abort', () => controller.abort(), { once: true });
  try {
    const source = await ask(client, path, 'source');
    if (!source) throw Error();
    const range = event.request.headers.get('Range');
    const fetchAudio = (route, proof = {}) => fetch(source.backend + '/api/' + route + '/' + id + '/audio', {
      credentials: 'omit', cache: 'no-store', redirect: 'error', signal: controller.signal,
      headers: { ...proof, ...(range && { Range: range }) },
    });
    let response;
    if (!source.protected) {
      response = await fetchAudio('releases');
      if (response.status === 404 && response.headers.get('X-Saturn-Protected') === '1') {
        await response.body?.cancel();
        response = null;
      }
    }
    if (!response) {
      const proof = await ask(client, path, 'proof');
      if (!proof) throw Error();
      response = await fetchAudio('playback', proof);
    }
    const headers = new Headers({ 'Cache-Control': 'no-store' });
    for (const name of ['Content-Type','Content-Length','Content-Range','Accept-Ranges']) {
      if (response.headers.has(name)) headers.set(name, response.headers.get(name));
    }
    if (response.status === 416) {
      controller.abort();
      return new Response(null, { status: 416, headers });
    }
    if (![200,206].includes(response.status)) throw Error();
    const reader = response.body.getReader();
    const body = new ReadableStream({
      async pull(stream) {
        try {
          const chunk = await reader.read();
          if (chunk.done) { done(); stream.close(); }
          else stream.enqueue(chunk.value);
        } catch (error) { done(); stream.error(error); }
      },
      cancel() { controller.abort(); return reader.cancel(); },
    });
    return new Response(body, { status: response.status, headers });
  } catch { controller.abort(); return deny(); }
}

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  const match = /^\/__saturn_audio\/([a-f0-9]{24})\/[a-f0-9-]{36}$/.exec(url.pathname);
  if (match && url.origin === location.origin && !url.search && event.request.method === 'GET') {
    event.respondWith(serve(event, match[1], url.pathname));
  }
});
