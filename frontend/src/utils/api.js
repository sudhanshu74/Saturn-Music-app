
export const apiBase = (import.meta.env?.VITE_API_URL || '').trim().replace(/\/+$/, '');
export const mediaUrl = url => url?.startsWith('/api/') ? apiBase + url : url;

let refreshing;

// Recovery applies only to explicitly opted-in GET requests.
const RECOVERY_TIMEOUT = 180_000;
const REQUEST_TIMEOUT = 30_000;
const RETRY_DELAYS = [1500, 4000, 9000, 16000, 25000, 32000, 32000];
const TRANSIENT_STATUS = new Set([429, 502, 503, 504]);

function abortError() {
  return new DOMException('Aborted', 'AbortError');
}

// Only the failed GET waits.
function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }

    const cancel = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      reject(abortError());
    };

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', cancel);
      resolve();
    }, ms);

    signal?.addEventListener('abort', cancel, { once: true });
  });
}

// Retry-After may contain seconds or an HTTP date.
function retryAfter(response) {
  const value = response.headers.get('Retry-After');

  if (!value) return 0;

  if (/^\d+$/.test(value.trim())) {
    return Number(value) * 1000;
  }

  const date = Date.parse(value);

  return Number.isFinite(date)
    ? Math.max(0, date - Date.now())
    : 0;
}

// Bound each individual network attempt, including response reading.
async function timedFetch(url, options, parent, timeout = REQUEST_TIMEOUT) {
  const ctrl = new AbortController();
  let timedOut = false;

  const abort = () => ctrl.abort();

  if (parent?.aborted) abort();

  parent?.addEventListener('abort', abort, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, timeout);

  try {
    const response = await fetch(url, {
      ...options,
      signal: ctrl.signal,
    });

    const body = await response.arrayBuffer();

    return new Response(
      [204, 205, 304].includes(response.status) ? null : body,
      {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      }
    );
  } catch (err) {
    if (timedOut && !parent?.aborted) {
      throw new TypeError('Request timed out.');
    }

    throw err;
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', abort);
  }
}

// One deadline per logical read, including any authenticated replay.
async function catalogFetch(url, options, budget, account) {
  const { deadline } = budget;
  const { signal } = options;
  for (;;) {
    const attempt = budget.retries;
    if (signal?.aborted) throw abortError();
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    if (account) options.headers.Authorization = 'Bearer ' + currentToken(account);
    let serverDelay = 0;
    try {
      const response = await timedFetch(url, options, signal, Math.min(REQUEST_TIMEOUT, remaining));
      // A waking host can serve an HTML splash instead of the JSON catalogue.
      const splash = response.ok && response.headers.get('content-type')?.includes('text/html');
      if ((!splash && !TRANSIENT_STATUS.has(response.status)) || attempt === RETRY_DELAYS.length) return response;
      serverDelay = retryAfter(response);
    } catch (err) {
      if (signal?.aborted || !(err instanceof TypeError) || attempt === RETRY_DELAYS.length) throw err;
    }
    const delay = Math.max(RETRY_DELAYS[attempt], serverDelay);
    const jittered = Math.ceil(delay * (1 + Math.random() * 0.3));
    if (Date.now() + jittered >= deadline) break;
    budget.retries++;
    await wait(jittered, signal);
  }
  throw new Error('Saturn is taking too long to respond. Please try again.');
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

  const res = await timedFetch(apiBase + '/api/auth/refresh', {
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

async function renewAccess(token, account, signal, deadline) {
  if (signal?.aborted) throw abortError();
  if (token === currentToken(account) && !refreshing) {
    const renew = () => refresh(token, account);
    const task = navigator.locks?.request ? navigator.locks.request('saturn-session', renew) : renew();
    refreshing = task.finally(() => { refreshing = null; });
  }
  if (refreshing) {
    // Cancel only this caller's wait, never another request's refresh.
    let timer, abort;
    try {
      await Promise.race([refreshing, new Promise((_, reject) => {
        abort = () => reject(abortError());
        signal?.addEventListener('abort', abort, { once: true });
        timer = setTimeout(() => reject(new TypeError('Refresh timed out')), Math.max(0, deadline - Date.now()));
      })]);
    } finally {
      signal?.removeEventListener('abort', abort);
      clearTimeout(timer);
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
    recover = false,
  } = {}
) {
  const token = auth && localStorage.getItem('saturn_token');

  const account =
    token &&
    JSON.parse(localStorage.getItem('saturn_user'))?.id;

  const json = body && !(body instanceof FormData);

  const deadline = Date.now() + RECOVERY_TIMEOUT;
  const budget = { deadline, retries: 0 };
  const request =
    recover && method === 'GET'
      ? (url, options) => catalogFetch(url, options, budget, account)
      : fetch;

  const send = access =>
    request(apiBase + '/api' + path, {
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
    res = await send(preflight ? await renewAccess(token, account, signal, deadline) : token);
    if (res.status === 401 && token && method === 'GET') {
      res = await send(await renewAccess(token, account, signal, deadline));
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

  if (!res.ok || data == null) {
    throw new Error(
      data?.message ||
      'The server could not complete this request.'
    );
  }

  if (signal?.aborted) throw abortError();
  if (account && method === 'GET') currentToken(account);
  return data;
}
