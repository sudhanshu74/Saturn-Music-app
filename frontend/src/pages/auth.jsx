import { useContext, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Eye, EyeOff, Headphones, Mic2, ArrowLeft, LoaderCircle } from 'lucide-react';
import { AuthContext } from '../context/AuthContext';
import { api, apiBase } from '../utils/api';
import { useAudio } from '../context/AudioContext';
import { Logo } from '../components/Common';

const titles = { login: 'Welcome back', signup: 'Join Saturn', forgot: 'Reset password', reset: 'Check your email' };
const labels = { login: 'Log in', signup: 'Sign up', forgot: 'Send code', reset: 'Reset password' };
const routes = { login: 'login', signup: 'signup', forgot: 'forgot-password', reset: 'reset-password' };

export default function Auth() {
  const [params] = useSearchParams();
  const { audio } = useAudio();
  useEffect(() => { audio.pause(); }, [audio]);
  const { login } = useContext(AuthContext);
  const [mode, setMode] = useState(params.get('mode') === 'signup' ? 'signup' : 'login');
  const [role, setRole] = useState(params.get('role') === 'artist' ? 'artist' : 'user');
  const [email, setEmail] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(params.get('verified') ? 'Email verified. Log in to get started.' : '');
  const [verify, setVerify] = useState('');

  function change(next, message = '') {
    setError('');
    setSuccess(message);
    setVerify('');
    setShow(false);
    setMode(next);
  }
  async function submit(e) {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget));
    const body = { ...values, email: email.trim() };
    if (mode === 'signup') body.role = role;
    setError('');
    setSuccess('');
    setBusy(true);
    try {
      const data = await api('/auth/' + routes[mode], { auth: false, method: 'POST', body });
      if (mode === 'login') login(data);
      else {
        change(mode === 'forgot' ? 'reset' : 'login', data.message);
        if (data.verifyPath) setVerify(data.verifyPath);
      }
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
        {success && <p className="success" role="status">{success}</p>}
        {verify && <a className="primary wide" href={apiBase + verify}>Verify demo account</a>}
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
            {mode !== 'reset' && <label>Email address<input type="email" name="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} /></label>}
            {mode === 'reset' && <label>Six-digit code<input name="otp" required pattern="[0-9]{6}" maxLength={6} inputMode="numeric" autoComplete="one-time-code" /></label>}
            {mode !== 'forgot' && <div>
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
            <button className="primary wide" disabled={busy}>{busy && <LoaderCircle className="spin" />}{labels[mode]}</button>
          </fieldset>
        </form>
        <p className="switch">
          {mode === 'login' ? 'New to Saturn? ' : mode === 'signup' ? 'Already have an account? ' : ''}
          <button disabled={busy} className="text-link" onClick={() => change(mode === 'login' ? 'signup' : 'login')}>
            {mode === 'login' ? 'Sign up' : 'Log in'}
          </button>
        </p>
      </div>
    </div>
  </div>;
}
