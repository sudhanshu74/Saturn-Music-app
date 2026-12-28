
export const apiBase = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');
export const mediaUrl = url => url?.startsWith('/api/') ? apiBase + url : url;

let refreshing;
let backendRecovery = null;

// Recovery applies only to explicitly opted-in GET requests.
const RECOVERY_TIMEOUT = 180_000;
const REQUEST_TIMEOUT = 30_000;
const RETRY_DELAYS = [3000, 7000, 15000, 25000, 30000];
const TRANSIENT_STATUS = new Set([429, 502, 503, 504]);

function abortError() {
  return new DOMException('Aborted', 'AbortError');
}

// Abortable delay used by both catalogue and readiness recovery.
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
async function timedFetch(url, options, parent) {
  const ctrl = new AbortController();
  let timedOut = false;

  const abort = () => ctrl.abort();

  if (parent?.aborted) abort();

  parent?.addEventListener('abort', abort, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, REQUEST_TIMEOUT);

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

// Check backend readiness without sending authentication credentials.
async function checkBackend(signal) {
  let attempt = 0;

  while (!signal.aborted) {
    let serverDelay = 0;

    try {
      const response = await timedFetch(
        apiBase + '/api/health',
        {
          method: 'GET',
          credentials: 'omit',
          cache: 'no-store',
        },
        signal
      );

      if (response.ok) {
        const data = await response.json().catch(() => null);

        if (data?.status === 'ok') return;
      } else {
        if (!TRANSIENT_STATUS.has(response.status)) {
          throw new Error(
            'Saturn readiness check failed. Please try again.'
          );
        }

        serverDelay = retryAfter(response);
      }
    } catch (err) {
      if (signal.aborted) throw abortError();

      if (!(err instanceof TypeError)) throw err;
    }

    const delay = RETRY_DELAYS[
      Math.min(attempt, RETRY_DELAYS.length - 1)
    ];

    attempt++;

    await wait(Math.max(delay, serverDelay), signal);
  }

  throw abortError();
}

// Share one readiness sequence across recovering requests in this tab.
// Cancel the sequence when no requests are waiting for it.
function waitForBackend(signal) {
  if (signal.aborted) {
    return Promise.reject(abortError());
  }

  if (!backendRecovery) {
    const controller = new AbortController();

    const recovery = {
      controller,
      waiters: 0,
      promise: null,
    };

    backendRecovery = recovery;

    recovery.promise = checkBackend(controller.signal)
      .finally(() => {
        if (backendRecovery === recovery) {
          backendRecovery = null;
        }
      });
  }

  const recovery = backendRecovery;

  recovery.waiters++;

  return new Promise((resolve, reject) => {
    let finished = false;

    function finish(callback, value) {
      if (finished) return;

      finished = true;

      signal.removeEventListener('abort', cancel);

      recovery.waiters--;

      if (
        recovery.waiters === 0 &&
        backendRecovery === recovery
      ) {
        backendRecovery = null;
        recovery.controller.abort();
      }

      callback(value);
    }

    function cancel() {
      finish(reject, abortError());
    }

    signal.addEventListener('abort', cancel, { once: true });

    recovery.promise.then(
      () => finish(resolve),
      err => finish(reject, err)
    );

    if (signal.aborted) cancel();
  });
}

// Only opted-in catalogue reads recover from transient failures.
async function catalogFetch(url, options) {
  const parent = options.signal;
  const ctrl = new AbortController();

  const abort = () => ctrl.abort();

  if (parent?.aborted) abort();

  parent?.addEventListener('abort', abort, { once: true });

  const timeout = setTimeout(abort, RECOVERY_TIMEOUT);

  try {
    // Requests arriving during an existing recovery can share it.
    if (backendRecovery) {
      await waitForBackend(ctrl.signal);
    }

    for (let attempt = 0; ; attempt++) {
      let response;
      let serverDelay = 0;

      try {
        response = await timedFetch(
          url,
          options,
          ctrl.signal
        );

        if (
          !TRANSIENT_STATUS.has(response.status) ||
          attempt === RETRY_DELAYS.length
        ) {
          return response;
        }

        serverDelay = retryAfter(response);
      } catch (err) {
        if (
          ctrl.signal.aborted ||
          !(err instanceof TypeError) ||
          attempt === RETRY_DELAYS.length
        ) {
          throw err;
        }
      }

      // Respect endpoint-specific throttling and avoid rapid retries.
      const delay = Math.max(
        RETRY_DELAYS[attempt],
        serverDelay
      );

      await wait(delay, ctrl.signal);

      // A healthy backend can still have an unavailable external
      // catalogue provider. The endpoint retry count remains bounded.
      await waitForBackend(ctrl.signal);
    }
  } catch (err) {
    if (ctrl.signal.aborted && !parent?.aborted) {
      throw new Error(
        'Saturn is taking too long to respond. Please try again.'
      );
    }

    throw err;
  } finally {
    clearTimeout(timeout);
    parent?.removeEventListener('abort', abort);
  }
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

  if (!res.ok) {
    if ([401, 403].includes(res.status)) {
      saveSession(null);
    }

    throw new Error('Your session expired. Please log in again.');
  }

  const session = await res.json();

  if (token !== currentToken(account)) {
    return currentToken(account);
  }

  if (session.user?.id !== account) {
    saveSession(null);

    throw new Error('Please log in again.');
  }

  saveSession(session);

  return session.accessToken;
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

  const request =
    recover && method === 'GET'
      ? catalogFetch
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
    res = await send(token);

    if (
      res.status === 401 &&
      token &&
      path !== '/auth/logout'
    ) {
      if (
        token === currentToken(account) &&
        !refreshing
      ) {
        const renew = () => refresh(token, account);

        const task = navigator.locks?.request
          ? navigator.locks.request('saturn-session', renew)
          : renew();

        refreshing = task.finally(() => {
          refreshing = null;
        });
      }

      if (refreshing) await refreshing;

      res = await send(currentToken(account));
    }
  } catch (err) {
    if (err instanceof TypeError) {
      throw new Error(
        'Could not reach Saturn. Check your connection and try again.'
      );
    }

    throw err;
  }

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

  return data;
}
