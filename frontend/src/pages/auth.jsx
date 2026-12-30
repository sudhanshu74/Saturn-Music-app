import { useContext, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Eye, EyeOff, Headphones, Mic2, ArrowLeft, LoaderCircle } from 'lucide-react';
import { AuthContext } from '../context/AuthContext';
import { api } from '../utils/api';
import { useAudio } from '../context/AudioContext';
import { Logo } from '../components/Common';

const titles = { login: 'Welcome back', signup: 'Join Saturn', forgot: 'Reset password', reset: 'Set a new password',
  confirm: 'Verify your email', verified: 'Account verified!', invalid: 'Verification link unavailable', done: 'Password reset successful' };
const labels = { confirm: 'Verify account', login: 'Log in', signup: 'Sign up', forgot: 'Send code', reset: 'Reset password' };
const routes = { confirm: 'signup/verify', login: 'login', signup: 'signup', forgot: 'forgot-password', reset: 'reset-password' };

function CodeInput() {
  const [digits, setDigits] = useState(Array(6).fill(''));
  function focus(input, index) {
    const target = input.parentElement.children[index];
    target?.focus();
    target?.select();
  }
  function enter(input, index, value) {
    const numbers = value.replace(/\D/g, '').slice(0, 6);
    if (value && !numbers) return;
    const start = numbers.length === 6 ? 0 : index;
    const next = [...digits];
    if (numbers) next.splice(start, numbers.length, ...numbers);
    else next[start] = '';
    setDigits(next.slice(0, 6));
    if (numbers) focus(input, Math.min(5, start + numbers.length));
  }
  return <div role="group" aria-label="Six-digit code">
    <span>Six-digit code</span>
    <input type="hidden" style={{ display: 'none' }} name="otp" value={digits.join('')} />
    <div className="reset-digits">
      {digits.map((digit, i) => <input key={i} aria-label={`Digit ${i + 1} of 6`} required
        inputMode="numeric" pattern="[0-9]" autoComplete={i ? 'off' : 'one-time-code'}
        value={digit} onFocus={e => e.target.select()}
        onChange={e => enter(e.target, i, e.target.value)}
        onPaste={e => { e.preventDefault(); enter(e.target, i, e.clipboardData.getData('text')); }}
        onKeyDown={e => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || (e.key === 'Backspace' && !digit)) {
            e.preventDefault();
            focus(e.target, i + (e.key === 'ArrowRight' ? 1 : -1));
          }
        }} />)}
    </div>
  </div>;
}

export default function Auth() {
  const [params, setParams] = useSearchParams();
  const { audio } = useAudio();
  useEffect(() => { audio.pause(); }, [audio]);
  const { login } = useContext(AuthContext);
  const [mode, setMode] = useState(params.get('verified') === '1' ? 'verified' :
    params.get('verified') === '0' ? 'invalid' : params.get('mode') === 'signup' ? 'signup' : 'login');
  const [role, setRole] = useState(params.get('role') === 'artist' ? 'artist' : 'user');
  const [email, setEmail] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [challenge, setChallenge] = useState('');
  const confirming = mode === 'confirm';
  const enteringCode = confirming || mode === 'reset';

  const [sentTo, setSentTo] = useState('');
  const [retryAt, setRetryAt] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const complete = ['verified', 'invalid', 'done'].includes(mode);
  useEffect(() => {
    if (!retryAt) return;
    const timer = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
      setSeconds(remaining);
      if (!remaining) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [retryAt]);

  function change(next, message = '') {
    if (params.has('verified')) setParams(next === 'signup' ? { mode: next } : {}, { replace: true });
    setError('');
    setSuccess(message);
    if (next !== 'confirm') {
      setChallenge('');
      if (confirming) {
        setRetryAt(0);
        setSeconds(0);
      }
    }
    setShow(false);
    setMode(next);
  }
  async function sendCode() {
    if (busy || (seconds && email.trim() === sentTo)) return;
    setBusy(true);
    setError('');
    try {
      const data = await api(confirming ? '/auth/signup/resend' : '/auth/forgot-password', {
        auth: false, method: 'POST', body: { email: email.trim(), ...(confirming && { challenge }) },
      });
      setSentTo(email.trim());
      setRetryAt(Date.now() + 60000);
      setSeconds(60);
      change(confirming ? 'confirm' : 'reset', data.message);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  async function submit(e) {
    e.preventDefault();
    if (mode === 'forgot') return sendCode();
    const values = Object.fromEntries(new FormData(e.currentTarget));
    const body = { ...values, email: email.trim() };
    if (mode === 'signup') body.role = role;
    if (confirming) body.challenge = challenge;
    setError('');
    setSuccess('');
    setBusy(true);
    try {
      const data = await api('/auth/' + routes[mode], { auth: false, method: 'POST', body });
      if (mode === 'login') login(data);
      else if (mode === 'signup' && data.challenge) {
        setChallenge(data.challenge);
        setSentTo(email.trim());
        setRetryAt(Date.now() + 60000);
        setSeconds(60);
        change('confirm', data.message);
      } else if (confirming) change('verified');
      else change(mode === 'reset' ? 'done' : 'login', data.message);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <div className="auth">
    <div className="auth-art"><Logo /><div><span className="eyebrow">Saturn Music</span><h1>Find your sound.</h1></div></div>
    <div className="auth-panel">
      <Link to="/" className="back"><ArrowLeft size={17} /> Back to music</Link>
      <div className="auth-form">
        <Logo />
        <h1>{titles[mode]}</h1>
        {complete ? <>
          <p role={mode === 'invalid' ? 'alert' : 'status'}>
            {mode === 'invalid' ? 'This link is invalid or expired. Sign up again to request a new link.' :
              mode === 'done' ? 'You can now log in with your new password.' : 'Your email is confirmed. You can now log in.'}
          </p>
          <button className="primary wide" onClick={() => change(mode === 'invalid' ? 'signup' : 'login')}>
            {mode === 'invalid' ? 'Back to signup' : 'Continue to login'}
          </button>
        </> : <>
        {mode === 'forgot' && <p>Enter your account email to request a six-digit code.</p>}
        {success && <p className="success" role="status">{success}</p>}
        {enteringCode && <p>Enter the code for <strong style={{ overflowWrap: 'anywhere' }}>{email}</strong> within {confirming ? '15 minutes of signup' : '10 minutes'}.</p>}
        {error && <p role="alert" className="error">{error}</p>}
        <form key={mode} onSubmit={submit}>
          <fieldset disabled={busy}>
            {mode === 'signup' && <>
              <div className="roles" role="group" aria-label="Account type">
                <button type="button" onClick={() => setRole('user')} aria-pressed={role === 'user'}><Headphones />Listener</button>
                <button type="button" onClick={() => setRole('artist')} aria-pressed={role === 'artist'}><Mic2 />Artist</button>
              </div>
              <p>{role === 'artist' ? 'Listen, build playlists and publish original music.' : 'Stream music, like tracks and build playlists.'}</p>
              <label>{role === 'artist' ? 'Public artist name' : 'Username'}
                <input name="username" required maxLength={64} autoComplete="nickname" /></label>
            </>}
            {!enteringCode && <label>Email address<input type="email" name="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} /></label>}
            {enteringCode && <>
              <CodeInput key={retryAt} />
              <div className="reset-links">
                <button type="button" className="text-link" onClick={() => change(confirming ? 'signup' : 'forgot')}>Change email</button>
                <button type="button" className="text-link" disabled={seconds > 0} onClick={sendCode}>
                  {seconds ? `Resend code in ${seconds}s` : 'Resend code'}
                </button>
              </div>
            </>}
            {!confirming && mode !== 'forgot' && <div>
              <label htmlFor="password">{mode === 'reset' ? 'New password' : 'Password'}</label>
              <div className="password">
                <input id="password" name={mode === 'reset' ? 'newPassword' : 'password'} type={show ? 'text' : 'password'} required
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
                <button type="button" aria-label={show ? 'Hide password' : 'Show password'} className="icon" onClick={() => setShow(!show)}>
                  {show ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              {mode !== 'login' && <small>8+ characters with an uppercase letter, number and symbol.</small>}
            </div>}
            {mode === 'login' && <button type="button" className="text-link forgot" onClick={() => change('forgot')}>Forgot password?</button>}
            <button className="primary wide" disabled={busy || (mode === 'forgot' && seconds > 0 && email.trim() === sentTo)}>{busy && <LoaderCircle className="spin" />}{mode === 'forgot' && seconds > 0 && email.trim() === sentTo ? `Send code in ${seconds}s` : labels[mode]}</button>
          </fieldset>
        </form>
        <p className="switch">
          {mode === 'login' ? 'New to Saturn? ' : mode === 'signup' ? 'Already have an account? ' : ''}
          <button disabled={busy} className="text-link" onClick={() => change(mode === 'login' ? 'signup' : 'login')}>
            {mode === 'login' ? 'Sign up' : mode === 'signup' ? 'Log in' : 'Back to login'}
          </button>
        </p>
        </>}
      </div>
    </div>
  </div>;
}
