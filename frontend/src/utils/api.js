
export const apiBase = (import.meta.env?.VITE_API_URL || '').trim().replace(/\/+$/, '');
export const mediaUrl = url => url?.startsWith('/api/') ? apiBase + url : url;

let refreshing;

function abortError() {
  return new DOMException('Aborted', 'AbortError');
}

export function saveSession(data) {
  if (data) {
    localStorage.setItem(
      'saturn_user',
      JSON.stringify(data.user)
    );

    localStorage.setItem(
      'saturn_token',
      data.accessToken
    );
  } else {
    localStorage.removeItem('saturn_token');
    localStorage.removeItem('saturn_user');
  }

  window.dispatchEvent(new Event('saturn-session'));
}

function currentToken(account) {
  const stored = localStorage.getItem('saturn_token');

  if (
    !stored ||
    !account ||
    JSON.parse(localStorage.getItem('saturn_user'))?.id !== account
  ) {
    throw new Error('The signed-in account changed.');
  }

  return stored;
}

// Only one tab may spend a refresh cookie. Recheck storage inside the lock
// so queued tabs use the token that the first tab has already renewed.
async function refresh(token, account) {
  const current = currentToken(account);

  if (current !== token) return current;

  const res = await fetch(apiBase + '/api/auth/refresh', {
    method: 'POST',
    credentials: 'include',
  });

  if (token !== currentToken(account)) {
    return currentToken(account);
  }

  const session = await res.json().catch(() => null);
  if (token !== currentToken(account)) return currentToken(account);

  if (!res.ok) {
    const rejected = (res.status === 401 && ['Please log in again.', 'Session expired. Please log in.'].includes(session?.message)) ||
      (res.status === 403 && session?.message === 'Invalid session.');
    if (rejected) {
      saveSession(null);
      throw new Error('Your session expired. Please log in again.');
    }
    throw new Error('Saturn could not refresh your session. Please try again.');
  }
  if (!session?.user?.id || !session.accessToken) {
    throw new Error('Saturn could not refresh your session. Please try again.');
  }

  if (session.user?.id !== account) {
    saveSession(null);

    throw new Error('Please log in again.');
  }

  saveSession(session);

  return session.accessToken;
}

// Expiry is a scheduling hint only. The API still verifies every JWT.
function expiring(token) {
  try {
    const payload = token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/');
    return JSON.parse(atob(payload)).exp * 1000 <= Date.now() + 5000;
  } catch { return false; }
}

async function renewAccess(token, account, signal) {
  if (signal?.aborted) throw abortError();
  if (token === currentToken(account) && !refreshing) {
    const renew = () => refresh(token, account);
    const task = navigator.locks?.request ? navigator.locks.request('saturn-session', renew) : renew();
    refreshing = task.finally(() => { refreshing = null; });
  }
  if (!signal) await refreshing;
  else if (refreshing) {
    // Cancel only this caller's wait, never another request's refresh.
    let abort;
    try {
      await Promise.race([refreshing, new Promise((_, reject) => {
        abort = () => reject(abortError());
        signal.addEventListener('abort', abort, { once: true });
      })]);
    } finally {
      signal.removeEventListener('abort', abort);
    }
  }
  return currentToken(account);
}

// Share a single refresh across concurrent requests.
// Browsers supply multipart boundaries.
export async function api(
  path,
  {
    method = 'GET',
    body,
    signal,
    auth = true,
    onPartial,
    onHeaders,
  } = {}
) {
  const token = auth && localStorage.getItem('saturn_token');

  const account =
    token &&
    JSON.parse(localStorage.getItem('saturn_user'))?.id;

  const json = body && !(body instanceof FormData);

  const send = access =>
    fetch(apiBase + '/api' + path, {
      method,
      credentials: 'include',
      signal,
      body: json ? JSON.stringify(body) : body,
      headers: {
        ...(json && {
          'Content-Type': 'application/json',
        }),
        ...(access && {
          Authorization: 'Bearer ' + access,
        }),
      },
    });

  let res;

  try {
    // Renew before sending writes, never replay a mutation.
    const preflight = token && method !== 'GET' && path !== '/auth/logout' && expiring(token);
    res = await send(preflight ? await renewAccess(token, account, signal) : token);
    if (res.status === 401 && token && method === 'GET') {
      res = await send(await renewAccess(token, account, signal));
    }
  } catch (err) {
    if (err instanceof TypeError) {
      throw new Error(
        'Could not reach Saturn. Check your connection and try again.'
      );
    }

    throw err;
  }

  if (signal?.aborted) throw abortError();
  if (account && method === 'GET') currentToken(account);
  if (res.ok) onHeaders?.(res.headers);

  if (
    res.ok &&
    res.headers.get('X-Saturn-Catalog') === 'partial'
  ) {
    onPartial?.();
  }

  if (res.status === 204) return;

  const data = await res.json().catch(() => null);

  if (signal?.aborted) throw abortError();
  if (account && method === 'GET') currentToken(account);
  if (!res.ok || data == null) {
    throw new Error(
      data?.message ||
      'The server could not complete this request.'
    );
  }

  return data;
}
