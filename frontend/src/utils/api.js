export const apiBase = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');
export const mediaUrl = url => url?.startsWith('/api/') ? apiBase + url : url;
let refreshing;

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
export async function api(path, { method = 'GET', body, signal, auth = true, onPartial, onHeaders } = {}) {
  const token = auth && localStorage.getItem('saturn_token');
  const account = token && JSON.parse(localStorage.getItem('saturn_user'))?.id;
  const json = body && !(body instanceof FormData);
  const send = access => fetch(apiBase + '/api' + path, {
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
