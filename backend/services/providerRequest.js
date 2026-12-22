const { createHash } = require('node:crypto');
const TIMEOUT = 12_000;
const checksum = data => createHash('sha256').update(data).digest('hex');

// SDK errors can include authorization headers, signed URLs or request bodies.
// Bound total waiting time as well as each SDK's own network timeout.
async function request(send, allowMissing = false) {
  let timer;
  try {
    return await Promise.race([
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error()), TIMEOUT); }),
      send(),
    ]);
  } catch (error) {
    const status = error?.http_code ?? error?.error?.http_code ?? error?.status;
    if (allowMissing && status === 404) return null;
    throw new Error('Media provider request failed');
  } finally {
    clearTimeout(timer);
  }
}

function validate(condition) {
  if (!condition) throw new Error('Unexpected media provider response');
}

// Never blindly resend a write. A lost response or an overwrite refusal can
// both mean the exact asset already exists. Look it up by its reserved name.
async function put(send, verify, lookup) {
  let result;
  try { result = await request(send); }
  catch (error) {
    const found = await lookup();
    if (found) return found;
    throw error;
  }
  return verify(result);
}

module.exports = { TIMEOUT, checksum, request, validate, put };
