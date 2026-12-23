import { apiBase, mediaUrl } from './api';

const enabled = import.meta.env.VITE_PROTECTED_PLAYBACK === 'true';
const worker = enabled && navigator.serviceWorker;
const backend = apiBase || location.origin;
let selection;
let pending;
let tab;

// Only compare the session tag on rotation. Express verifies the signature,
// role, expiry and live session for each request.
function sessionTag(token) {
  try {
    const payload = token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/');
    const { id, sid } = JSON.parse(atob(payload));
    return id && sid && id + ':' + sid;
  } catch { return null; }
}

function current(state) {
  if (selection !== state) return false;
  const token = localStorage.getItem('saturn_token');
  if (token === state.token) return true;
  const tag = sessionTag(token);
  if (!tag || tag !== sessionTag(state.token)) return false;
  state.token = token;
  state.headers.Authorization = 'Bearer ' + token;
  return true;
}

// Only the active page can supply proof. No credentials in URLs, worker storage
// or media cookies. Session renewal remains the existing application's job.
async function proof(state) {
  if (!current(state)) return null;
  if (!state.grant || state.grant.expiresAt <= Date.now() + 3000) {
    state.request ??= (async () => {
      const response = await fetch(backend + '/api/playback/' + state.id + '/grant', {
        method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
        headers: state.headers, signal: state.controller.signal,
      });
      if (!response.ok) throw Error('Playback unavailable');
      state.grant = await response.json();
    })().finally(() => { state.request = null; });
    await state.request;
  }
  if (!current(state) || !state.grant?.permission) return null;
  return { ...state.headers, 'X-Playback': state.grant.permission };
}

if (worker) {
  worker.addEventListener('message', async event => {
    const state = selection;
    if (!event.ports[0] || event.source !== worker.controller ||
        event.source?.scriptURL !== location.origin + '/saturn-playback.js') return;
    let answer = null;
    if (state && state.path === event.data?.path) {
      if (event.data.action === 'source') answer = { backend, protected: !!state.grant };
      if (event.data.action === 'proof') answer = await proof(state).catch(() => null);
    }
    event.ports[0].postMessage(answer);
  });
  pending = worker.register('/saturn-playback.js', { updateViaCache: 'none' })
    .then(() => worker.ready)
    .then(() => worker.controller || new Promise(resolve =>
      worker.addEventListener('controllerchange', resolve, { once: true })))
    .catch(() => null);
}

export function stopPlayback() {
  selection?.controller.abort();
  if (selection) worker.controller?.postMessage({ stop: selection.path });
  selection = null;
}

export function setSource(audio, track) {
  stopPlayback();
  const url = mediaUrl(track.audioUrl);
  const match = worker && /^\/api\/releases\/([a-f0-9]{24})\/audio$/.exec(track.audioUrl);
  const token = match && localStorage.getItem('saturn_token');
  if (!token || !crypto.randomUUID) {
    audio.src = url;
    return;
  }
  const id = match[1];
  const path = '/__saturn_audio/' + id + '/' + crypto.randomUUID();
  const headers = { Authorization: 'Bearer ' + token };
  if (import.meta.env.VITE_PLAYBACK_TABS === 'true') {
    tab ??= crypto.randomUUID().replaceAll('-', '');
    headers['X-Saturn-Tab'] = tab;
  }
  const state = { path, id, headers, token, controller: new AbortController() };
  selection = state;
  const assign = () => {
    if (selection !== state) return;
    audio.src = worker.controller?.scriptURL === location.origin + '/saturn-playback.js' ? path : url;
  };
  if (worker.controller) return assign();
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  state.ready = Promise.race([pending, new Promise(resolve => setTimeout(resolve, 3000))])
    .then(assign).finally(() => { state.ready = null; });
}

export function startPlayback(audio) {
  const state = selection;
  if (!state?.ready) return audio.play();
  return state.ready.then(() => { if (selection === state) return audio.play(); });
}
