const crypto = require('node:crypto');
const SignupChallenge = require('../models/SignupChallenge');

const lifetime = 15 * 60_000;
const cooldown = 60_000;
const writeConcern = { w: 'majority' };

class ChallengeError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const invalid = () => new ChallengeError(400, 'Invalid or expired code. Check the code or sign up again.');
const unavailable = () => new ChallengeError(503, 'Verification is temporarily unavailable. Please try again later.');
function digest(...parts) {
  const key = crypto.hkdfSync('sha256', process.env.JWT_SECRET, '', 'saturn/otp/v1', 32);
  return crypto.createHmac('sha256', key).update(JSON.stringify(parts)).digest('hex');
}

// Require an unexpired challenge on both read and conditional write. MongoDB's
// clock also fences writes delayed past expiry. TTL is only for reclamation.
function live(time) {
  return { expires: { $gt: new Date(time) }, $expr: { $gt: ['$expires', '$$NOW'] } };
}

function createChallenges(now = () => Date.now()) {
  async function update(email, starting, change) {
    if (typeof email !== 'string' || email.length > 254 || !email.trim()) throw invalid();
    const _id = digest('email', email.trim().toLowerCase());
    try {
      for (let i = 0; i < 6; i++) {
        // A new signup must observe prior sends even after the proof expires.
        const current = await SignupChallenge.findOne({ _id, ...(!starting && live(now())) }).lean();
        if (!current && !starting) throw invalid();
        const state = current || {};
        const result = change(state, now());
        const { sends, next } = state;
        const record = {
          ...(state.sealed ? state : { sends, next }),
          _id, revision: crypto.randomUUID(), purgeAt: new Date(sends.at(-1) + lifetime),
        };
        if (!current) {
          try {
            await SignupChallenge.create([record], { writeConcern });
          } catch (error) {
            // A simultaneous first send won the unique _id. Recheck its limits.
            if (error.code === 11000) continue;
            throw error;
          }
        } else {
          // A fresh revision on every write prevents stale decisions, even
          // when TTL deletes a row and another request recreates it.
          const saved = await SignupChallenge.replaceOne({
            _id, revision: current.revision, ...(!starting && live(now())),
          }, record, { writeConcern });
          if (!saved.matchedCount) continue;
        }
        if (result instanceof ChallengeError) throw result;
        return result;
      }
    } catch (error) {
      if (error instanceof ChallengeError) throw error;
    }
    throw unavailable();
  }
  function active(s, id, time) {
    if (typeof id !== 'string' || id !== s.id || !s.sealed || s.expires <= time) throw invalid();
  }
  function issue(email, { sealed, challenge }) {
    return update(email, !!sealed, (s, time) => {
      if (!sealed) active(s, challenge, time);
      if (s.next > time) throw new ChallengeError(429, 'Wait 60 seconds between codes.');
      const sends = (s.sends || []).filter(t => t > time - lifetime);
      if (sends.length >= 6) throw new ChallengeError(429, 'Too many codes. Try again in 15 minutes.');
      if (sealed) {
        Object.assign(s, { id: crypto.randomUUID(), sealed, expires: new Date(time + lifetime),
          attempts: 0, resends: 0, used: [] });
      } else if (++s.resends > 3) {
        throw new ChallengeError(429, 'Resend limit reached. Sign up again.');
      }
      s.sends = [...sends, time];
      s.next = time + cooldown;
      let code, hash;
      do {
        code = String(crypto.randomInt(100000, 1000000));
        hash = digest('signup', email, s.id, code);
      } while (s.used.includes(hash));
      s.used.push(hash);
      return { challenge: s.id, code, sealed: s.sealed };
    });
  }
  function consume(email, id, code) {
    return update(email, false, (s, time) => {
      active(s, id, time);
      const expected = Buffer.from(s.used.at(-1), 'hex');
      const valid = typeof code === 'string' && /^\d{6}$/.test(code) &&
        crypto.timingSafeEqual(expected, Buffer.from(digest('signup', email, id, code), 'hex'));
      const payload = s.sealed;
      if (valid || ++s.attempts >= 5) {
        delete s.sealed;
        delete s.used;
        delete s.id;
      }
      return valid ? payload : invalid();
    });
  }
  return { issue, consume };
}

module.exports = { createChallenges, ChallengeError, digest };
