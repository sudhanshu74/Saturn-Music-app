// Run from the repository root with Node 22. Virtual milliseconds, no network or credentials.
// Model authenticated homepage effects. Execute the actual fetch helpers from Git.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const file = 'frontend/src/utils/api.js';
const paths = ['/songs/trending', '/releases', '/playlists', '/songs/daily-mix'];
const scenarios = ['healthy', 'wake60', 'wake90', '429', 'retryAfter', 'network', 'html',
  '502', '503', '504', 'one', 'jwt', 'down'];
const revisions = process.argv.slice(2);
for (const ref of revisions.length ? revisions : ['b442dc4', '55f9a19', 'local']) {
  const july = ref === 'b442dc4';
  const source = ref === 'local' ? readFileSync(file, 'utf8') :
    execFileSync('git', ['show', ref + ':' + file], { encoding: 'utf8' });
  console.log(ref, 'scenario / requests / peak / successful sections / last completion ms / start times ms');
  for (const scenario of scenarios) {
    let now = 0, active = 0, peak = 0, ok = 0, last = 0;
    const tasks = new Map(), starts = [];
    const schedule = (fn, delay) => {
      const id = Symbol();
      tasks.set(id, { fn, at: now + delay });
      return id;
    };
    const store = new Map([['saturn_user', '{"id":"fixture"}'], ['saturn_token', 'old']]);
    const storage = { getItem: k => store.get(k), setItem: (k,v) => store.set(k,v) };
    function fetch(url, opts = {}) {
      assert.ok(!url.endsWith('/health'));
      starts.push(now);
      peak = Math.max(peak, ++active);
      const wake = scenario.startsWith('wake') ? Number(scenario.slice(4)) * 1000 : 0;
      const failed = scenario === 'down' || (now < 60000 &&
        (scenario !== 'one' || url.endsWith('/daily-mix')));
      const delay = Math.max(1, wake - now);
      return new Promise((resolve, reject) => {
        const timer = schedule(() => {
          active--;
          opts.signal?.removeEventListener('abort', abort);
          if (scenario === 'jwt') {
            if (url.endsWith('/refresh')) return resolve(Response.json({ user: { id: 'fixture' }, accessToken: 'new' }));
            if (opts.headers?.Authorization === 'Bearer old') return resolve(Response.json({}, { status: 401 }));
          }
          if (failed) {
            if (scenario === 'network') return reject(new TypeError('offline'));
            if (scenario === 'html') return resolve(new Response('<html/>', { headers: { 'Content-Type': 'text/html' } }));
            if (scenario === 'retryAfter') return resolve(Response.json({}, { status: 429, headers: { 'Retry-After': '60' } }));
            if (['429', '502', '503', '504', 'one', 'down'].includes(scenario))
              return resolve(Response.json({}, { status: Number(scenario) || 429 }));
          }
          resolve(Response.json([]));
        }, delay);
        function abort() {
          active--;
          tasks.delete(timer);
          reject(new DOMException('aborted', 'AbortError'));
        }
        opts.signal?.addEventListener('abort', abort, { once: true });
      });
    }
    // Inject the fake clock and storage into the standalone ESM helper.
    const invoke = new Function('fetch', 'setTimeout', 'clearTimeout', 'Date', 'Math',
      'localStorage', 'window', 'navigator', source.replaceAll('import.meta.env', '({VITE_API_URL:""})')
        .replace(/^export /gm, '') + '\nreturn ' + (july ? 'fetchWithAuth' : 'api'))(
      fetch, schedule, id => tasks.delete(id), class extends Date { static now() { return now; } },
      Object.assign(Object.create(Math), { random: () => 0 }), storage, new EventTarget(), {});
    async function read(path) {
      if (!july) return invoke(path, { recover: ref === '55f9a19', auth: paths.indexOf(path) >= 2 });
      const res = path.includes('search') ? await fetch('/api' + path) : await invoke('/api' + path);
      if (!res.ok) throw Error('request failed');
      return res.json();
    }
    const run = path => read(path).then(() => { ok++; }, () => {}).finally(() => { last = now; });
    if (july) {
      paths.slice(2).forEach(run);
      schedule(() => run('/songs/search?q='), 500);
    } else paths.forEach(run);
    for (;;) {
      await new Promise(setImmediate);
      if (!tasks.size) break;
      const [id, task] = [...tasks].sort((a,b) => a[1].at - b[1].at)[0];
      tasks.delete(id);
      now = task.at;
      assert.ok(now < 200000 && starts.length < 100);
      task.fn();
    }
    assert.equal(active, 0);
    if (ref === 'local') {
      assert.equal(starts.length, scenario === 'jwt' ? 7 : 4);
      assert.equal(peak, 4);
      assert.equal(ok, scenario === 'one' ? 3 : ['healthy','wake60','wake90','jwt'].includes(scenario) ? 4 : 0);
    }
    console.log(scenario, starts.length, peak, ok, last, [...new Set(starts)].join(','));
  }
}
