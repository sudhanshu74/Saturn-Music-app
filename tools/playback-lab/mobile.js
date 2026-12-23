const $ = id => document.getElementById(id);
const audio = document.querySelector('audio');
const track = () => $('track').value;
const mode = () => $('mode').value;
const sw = navigator.serviceWorker;
let id, token, grant, blob, controller, startup, epoch = 0, rows = [], events = [];
function render() {
  $('log').value = [navigator.userAgent, ...events, 'HTTP · last 80 requests (server body bytes)',
    ...rows.map(r => [r.action, r.track, r.status, r.mime, r.range ? r.start + '-' + r.last : '',
      r.sent + ' B'].join(' '))].join('\n');
}
function log(message) {
  $('status').textContent = message;
  events.unshift(new Date().toISOString().slice(11,23) + ' ' + mode() + '/' + track() + ' ' + message);
  events.length = Math.min(events.length, 160);
  render();
  $('log').scrollTop = 0;
}
function click(name, fn) {
  $(name).onclick = async () => {
    try { await fn(); } catch (e) { log(e.name + ' ' + e.message); }
  };
}
function headers() { return { Authorization: 'Bearer ' + token, 'X-Tab': id, 'X-Playback': grant || '' }; }
async function command(path, extra = {}) {
  const res = await fetch('/' + path, { method: 'POST', headers: { ...headers(), ...extra } });
  log(path + ' HTTP ' + res.status);
  if (!res.ok) throw Error('command rejected ' + res.status);
  return res;
}
async function authorize(song, renew = false) {
  if (!token || song !== track()) return null;
  const current = epoch;
  if (!grant || renew) {
    const value = await (await command('grant/' + song)).text();
    if (current !== epoch) return null;
    grant = value;
  }
  return headers();
}
if (sw) {
  sw.onmessage = async e => {
    if (e.source !== sw.controller) return;
    e.ports[0].postMessage(mode() === 'worker'
      ? await authorize(e.data.track, e.data.renew).catch(() => null) : null);
  };
  sw.oncontrollerchange = () => log('Worker controlling page');
  sw.register('/worker.js').then(() => log(sw.controller ? 'Worker ready' : 'Worker installing'))
    .catch(e => log('Worker registration ' + e.name));
} else log('Worker unavailable');
function stop() {
  epoch++;
  startup = null;
  controller?.abort();
  sw?.controller?.postMessage('stop');
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  if (blob) URL.revokeObjectURL(blob);
  blob = grant = null;
}
async function stats() {
  const res = await fetch('/stats/1', { headers: headers() });
  if (!res.ok) return log('Stats HTTP ' + res.status);
  rows = await res.json();
  const last = rows.at(-1);
  $('bytes').textContent = last ? 'HTTP ' + last.status + ' · last body ' + last.sent +
    ' B · window ' + rows.reduce((n,r) => n + r.sent, 0) + ' B' : 'No audio requests';
  render();
}
click('pair', async () => {
  stop();
  $('panel').disabled = true;
  const res = await command('pair', { 'X-Code': $('code').value.trim() });
  ({ id, token } = await res.json());
  $('code').value = '';
  rows = [];
  $('panel').disabled = false;
  log('Paired · worker ' + (sw?.controller ? 'ready' : 'unavailable'));
});
const path = kind => '/' + kind + '/' + track() + '/' + id;
async function play(offset = 0) {
  stop();
  if (offset) $('track').selectedIndex = ($('track').selectedIndex + offset + 3) % 3;
  const current = epoch;
  startup = performance.now();
  controller = new AbortController();
  log('Starting');
  if (mode() === 'control') audio.src = path('control');
  else if (mode() === 'worker') {
    if (!sw?.controller) throw Error('Wait for worker or reload and pair again');
    audio.src = '/protected/' + track() + '/' + crypto.randomUUID();
  } else {
    const proof = await authorize(track());
    if (!proof || current !== epoch) return;
    if (mode() === 'native') audio.src = path('native');
    else {
      const res = await fetch('/audio/' + track(), { headers: proof, credentials: 'omit', signal: controller.signal });
      log('Download HTTP ' + res.status);
      if (!res.ok) return;
      const data = await res.blob();
      if (current !== epoch) return;
      log('Downloaded ' + data.size + ' B');
      audio.src = blob = URL.createObjectURL(data);
    }
  }
  await audio.play();
}
for (const name of ['mode','track']) $(name).onchange = stop;
click('play', () => play());
click('prev', () => play(-1));
click('next', () => play(1));
click('pause', () => audio.paused ? audio.play() : audio.pause());
for (const [key, delta] of [['forward',3],['back',-3]]) click(key, () => {
  if (!Number.isFinite(audio.duration)) throw Error('Wait for metadata');
  audio.currentTime = Math.max(0, Math.min(audio.duration - 0.2, audio.currentTime + delta));
});
for (const name of ['playing','seeked','pause','ended','waiting','stalled','error']) {
  audio.addEventListener(name, () => {
    let detail = audio.currentTime.toFixed(2) + ' s';
    if (name === 'playing' && startup != null) {
      detail += ' · startup ' + Math.round(performance.now() - startup) + ' ms';
      startup = null;
    }
    if (name === 'error') detail += ' · media code ' + audio.error?.code + ' ' + (audio.error?.message || '');
    log(name + ' ' + detail);
    if (token) stats().catch(() => log('Stats unavailable'));
  });
}
document.onvisibilitychange = () => log(document.visibilityState + ' ' + audio.currentTime.toFixed(2) + ' s');
async function probe(copy = false, expected = 206) {
  if (mode() === 'control') throw Error('Choose a protected transport');
  const native = mode() === 'native';
  const res = await fetch(native ? path('native') : '/audio/' + track(), {
    credentials: native && !copy ? 'same-origin' : 'omit', cache: 'no-store',
    headers: { Range: 'bytes=0-1', ...(native || copy ? {} : headers()) },
  });
  const size = (await res.arrayBuffer()).byteLength;
  log((copy ? 'No proof' : 'Access') + ' HTTP ' + res.status + ' · ' + size + ' B · ' +
    (res.status === expected && size === (expected === 206 ? 2 : 0) ? 'PASS' : 'CHECK'));
}
click('probe', () => probe());
click('copy', () => probe(true, 403));
click('expire', async () => { await command('expire/' + track()); await probe(false, 401); });
click('renew', async () => { await authorize(track(), true); await probe(); });
click('logout', async () => {
  try {
    await command('logout');
    if (mode() !== 'control') await probe(false, 403);
  } finally { stop(); token = null; $('panel').disabled = true; }
});
click('stats', stats);
click('export', async () => {
  try { await navigator.clipboard.writeText($('log').value); $('status').textContent = 'Report copied'; }
  catch { $('log').select(); $('status').textContent = 'Select all and copy manually'; }
});
click('clear', () => { events = []; render(); });
window.addEventListener('pagehide', () => { if (blob) URL.revokeObjectURL(blob); });
