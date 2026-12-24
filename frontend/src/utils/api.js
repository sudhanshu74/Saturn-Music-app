export const apiBase = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');
export const mediaUrl = url => url?.startsWith('/api/') ? apiBase + url : url;
let refreshing;

// Only opted-in catalogue reads recover from transient gateway/network failures.
async function catalogFetch(url, options) {
  const parent = options.signal;
  const ctrl = new AbortController();
  const abort = () => ctrl.abort();
  if (parent?.aborted) abort();
  parent?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 90_000);
  const delays = [3000, 7000, 15000, 25000, 30000];
  function wait(ms) {
    return new Promise((resolve, reject) => {
      if (ctrl.signal.aborted) return reject(new DOMException('Aborted', 'AbortError'));
      const cancel = () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      };
      const timer = setTimeout(() => {
        ctrl.signal.removeEventListener('abort', cancel);
        resolve();
      }, ms);
      ctrl.signal.addEventListener('abort', cancel, { once: true });
    });
  }
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(url, { ...options, signal: ctrl.signal });
        if (![502, 503, 504].includes(res.status) || attempt === delays.length) {
          // Buffer this small JSON response while the deadline is still active.
          const body = await res.arrayBuffer();
          return new Response([204, 205, 304].includes(res.status) ? null : body, {
            status: res.status, statusText: res.statusText, headers: res.headers,
          });
        }
        await res.body?.cancel().catch(() => {});
      } catch (err) {
        if (ctrl.signal.aborted || !(err instanceof TypeError) || attempt === delays.length) throw err;
      }
      await wait(delays[attempt]);
    }
  } catch (err) {
    if (ctrl.signal.aborted && !parent?.aborted) {
      throw new Error('Saturn is taking too long to respond. Please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timeout);
    parent?.removeEventListener('abort', abort);
  }
}

export function saveSession(data) {
  if (data) {
    localStorage.setItem('saturn_user', JSON.stringify(data.user));
    localStorage.setItem('saturn_token', data.accessToken);
  } else {
    localStorage.removeItem('saturn_token');
    localStorage.removeItem('saturn_user');
  }
  window.dispatchEvent(new Event('saturn-session'));
}

function currentToken(account) {
  const stored = localStorage.getItem('saturn_token');
  if (!stored || !account || JSON.parse(localStorage.getItem('saturn_user'))?.id !== account) {
    throw new Error('The signed-in account changed.');
  }
  return stored;
}

// Only one tab may spend a refresh cookie. Recheck storage inside the lock
// so queued tabs use the token that the first tab has already renewed.
async function refresh(token, account) {
  const current = currentToken(account);
  if (current !== token) return current;
  const res = await fetch(apiBase + '/api/auth/refresh', { method: 'POST', credentials: 'include' });
  if (token !== currentToken(account)) return currentToken(account);
  if (!res.ok) {
    if ([401, 403].includes(res.status)) saveSession(null);
    throw new Error('Your session expired. Please log in again.');
  }
  const session = await res.json();
  if (token !== currentToken(account)) return currentToken(account);
  if (session.user?.id !== account) {
    saveSession(null);
    throw new Error('Please log in again.');
  }
  saveSession(session);
  return session.accessToken;
}

// Share a single refresh across concurrent requests. Browsers supply multipart boundaries.
export async function api(path, { method = 'GET', body, signal, auth = true, onPartial, onHeaders, recover = false } = {}) {
  const token = auth && localStorage.getItem('saturn_token');
  const account = token && JSON.parse(localStorage.getItem('saturn_user'))?.id;
  const json = body && !(body instanceof FormData);
  const request = recover && method === 'GET' ? catalogFetch : fetch;
  const send = access => request(apiBase + '/api' + path, {
    method, credentials: 'include', signal, body: json ? JSON.stringify(body) : body,
    headers: {
      ...(json && { 'Content-Type': 'application/json' }),
      ...(access && { Authorization: 'Bearer ' + access }),
    },
  });
  let res;
  try {
    res = await send(token);
    if (res.status === 401 && token && path !== '/auth/logout') {
      if (token === currentToken(account) && !refreshing) {
        const renew = () => refresh(token, account);
        const task = navigator.locks?.request ? navigator.locks.request('saturn-session', renew) : renew();
        refreshing = task.finally(() => { refreshing = null; });
      }
      if (refreshing) await refreshing;
      res = await send(currentToken(account));
    }
  } catch (err) {
    if (err instanceof TypeError) throw new Error('Could not reach Saturn. Check your connection and try again.');
    throw err;
  }
  if (res.ok) onHeaders?.(res.headers);
  if (res.ok && res.headers.get('X-Saturn-Catalog') === 'partial') onPartial?.();
  if (res.status === 204) return;
  const data = await res.json().catch(() => null);
  if (!res.ok || data == null) throw new Error(data?.message || 'The server could not complete this request.');
  return data;
}
