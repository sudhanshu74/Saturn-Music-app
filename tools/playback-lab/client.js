// No app imports. Only one in-memory session per test page.
const audio = new Audio();
audio.preload = 'none';
let token, grant, generation = 0, pending, blob, selected, mode, next = 'stop';
const stats = { auth: 0, created: 0, revoked: 0, started: 0, errors: 0 };
// Distinguish native media loads from an earlier in-memory decoder source.
const route = track => '/protected/' + track + '/' + crypto.randomUUID();
const options = { credentials: 'omit', cache: 'no-store', redirect: 'error' };

async function authorize(track, renew = false) {
  if (!token || selected !== track) return null;
  const epoch = generation;
  if (renew || !grant) {
    stats.auth++;
    const res = await fetch(GATEWAY + '/grant/' + track, {
      ...options, method: 'POST', headers: { Authorization: 'Bearer ' + token },
    });
    if (!res.ok) return null;
    const value = await res.text();
    if (epoch !== generation) return null;
    grant = value;
  }
  return { Authorization: 'Bearer ' + token, 'X-Playback': grant };
}
navigator.serviceWorker.onmessage = async event => {
  if (event.source !== navigator.serviceWorker.controller) return;
  const { track, renew } = event.data;
  event.ports[0].postMessage(await authorize(track, renew).catch(() => null));
};
async function init() {
  await navigator.serviceWorker.register('/worker.js');
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) await new Promise(resolve => {
    navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
  });
}
function stop() {
  generation++;
  pending?.controller.abort();
  pending = null;
  navigator.serviceWorker.controller?.postMessage('stop');
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  if (blob) { URL.revokeObjectURL(blob); stats.revoked++; }
  blob = grant = selected = null;
}
async function download(track, signal) {
  for (const retry of [false, true]) {
    const headers = await authorize(track, retry);
    if (!headers) throw Error('denied');
    const res = await fetch(GATEWAY + '/audio/' + track, { ...options, headers, signal });
    if (res.status === 401 && !retry) continue;
    const size = Number(res.headers.get('Content-Length'));
    if (res.status !== 200 || !Number.isSafeInteger(size) || size <= 0 || size >= 2000000) {
      await res.body?.cancel();
      throw Error('invalid response');
    }
    const reader = res.body.getReader();
    const bytes = new Uint8Array(size);
    let length = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.length > size) { await reader.cancel(); throw Error('overflow'); }
      bytes.set(value, length);
      length += value.length;
    }
    if (length !== size) throw Error('incomplete');
    return new Blob([bytes], { type: res.headers.get('Content-Type') });
  }
  throw Error('expired');
}
function play(transport, track) {
  if (mode === transport && selected === track) return pending?.promise || audio.play();
  stop();
  mode = transport;
  selected = track;
  const epoch = generation;
  const controller = new AbortController();
  const promise = (async () => {
    if (mode === 'cookie') audio.src = '/native/' + track + '/' + crypto.randomUUID();
    else if (mode === 'worker') audio.src = route(track);
    else {
      const data = await download(track, controller.signal);
      if (epoch !== generation) throw Error('superseded');
      blob = URL.createObjectURL(data);
      stats.created++;
      audio.src = blob;
    }
    await audio.play();
  })().finally(() => { if (generation === epoch) pending = null; });
  pending = { promise, controller };
  return promise;
}
function skip(direction) {
  const step = direction === 'shuffle' ? 1 + Math.floor(Math.random() * 2) : direction;
  return play(mode, String((Number(selected) - 1 + step + 3) % 3 + 1));
}
audio.onplaying = () => stats.started++;
audio.onerror = () => stats.errors++;
audio.onended = () => {
  if (next === 'repeat') audio.play();
  if (next === 'advance') skip(1);
};
window.lab = { init, play, stop, skip, audio, stats, authorize,
  login(value) { token = value; },
  logout() { token = null; stop(); },
  select(track) { stop(); selected = track; },
  current: () => selected,
  ended(action) { next = action; },
  memory: () => performance.memory?.usedJSHeapSize ?? null,
};
