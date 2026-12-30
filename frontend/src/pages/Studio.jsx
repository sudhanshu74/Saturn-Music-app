import { useContext, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Disc3, FileAudio, ImagePlus, UploadCloud, LoaderCircle, Plus, Mic2 } from 'lucide-react';
import { AuthContext } from '../context/AuthContext';
import { useLibrary } from '../context/LibraryContext';
import { useAudio } from '../context/AudioContext';
import { api } from '../utils/api';
import { Dialog, Empty } from '../components/Common';
import { Section, Tracks } from '../components/MainContent';

// Read storage at completion too: a cross-tab change can precede React's
// storage event. The session ID survives access-token renewal, unlike the JWT.
function studioSession(account) {
  if (!account) return null;
  let token;
  try {
    token = localStorage.getItem('saturn_token');
    if (!token || JSON.parse(localStorage.getItem('saturn_user'))?.id !== account) return null;
  } catch { return null; }
  try {
    const payload = token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/');
    return account + ':' + (JSON.parse(atob(payload)).sid || '');
  } catch { return account + ':'; }
}

function StudioIntro({ current }) {
  const { user, login } = useContext(AuthContext);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function enable() {
    if (!current()) return;
    setBusy(true);
    try {
      const session = await api('/auth/become-artist', { method: 'POST' });
      if (current() && session.user.id === user.id) login(session);
    } catch (err) {
      if (current()) setError(err.message);
    } finally {
      if (current()) setBusy(false);
    }
  }
  return <section className="studio-intro">
    <div>
      <span className="eyebrow"><Mic2 size={18} />Saturn for Artists</span>
      <h1>Artist Studio</h1>
      {user?.role === 'admin' ? <p>Sign in with an artist account to publish music.</p> : user ? <>
        <p>Enable publishing on this account. Your songs will be public under <b>{user.username}</b>. You’ll keep your library and all listener features.</p>
        {user.role === 'user' && <button disabled={busy} className="primary" onClick={enable}>Enable artist access</button>}
        {error && <p className="error" role="alert">{error}</p>}
      </> : <>
        <p>Upload original tracks, add cover art and publish to listeners across Saturn. Artist accounts also include every listening feature.</p>
        <div className="inline">
          <Link className="primary" to="/auth?mode=signup&role=artist">Sign up as an artist</Link>
          <Link className="outline" to="/auth">Log in</Link>
        </div>
      </>}
    </div>
  </section>;
}

function FilePicker({ name, file, onSelect, accept, hint, label, cover }) {
  const [hover, setHover] = useState(false);
  const Icon = file ? FileAudio : UploadCloud;
  return <label className={'picker' + (hover ? ' dragging' : '') + (file ? ' filled' : '')}
    onDragOver={e => { e.preventDefault(); setHover(true); }} onDragLeave={() => setHover(false)}
    onDrop={e => { e.preventDefault(); setHover(false); onSelect(e.dataTransfer.files[0]); }}>
    <input aria-label={label} type="file" name={name} accept={accept}
      onChange={e => { onSelect(e.target.files[0]); e.target.value = ''; }} />
    {name === 'cover' ? cover ? <img src={cover} alt="Cover preview" /> : <ImagePlus /> : <Icon />}
    <span><strong>{file ? file.name : label}</strong><small>{file ? 'Click to replace' : hint}</small></span>
  </label>;
}

function usePreview(file) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!file) { setUrl(''); return; }
    const path = URL.createObjectURL(file);
    setUrl(path);
    return () => URL.revokeObjectURL(path);
  }, [file]);
  return url;
}

function Upload({ onPublished, close, mp3Only, current }) {
  const { user } = useContext(AuthContext);
  const { audio } = useAudio();
  const [sound, setSound] = useState();
  const [cover, setCover] = useState();
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const imageUrl = usePreview(cover);
  const audioUrl = usePreview(sound);
  function choose(file, image = false) {
    if (!file || busy) return;
    setError('');
    if (!image && mp3Only && !/\.mp3$/i.test(file.name)) {
      return setError('Cloud uploads require an MP3 file under 2 MB.');
    }
    if (image ? file.size > 100_000 : file.size >= 2_000_000) {
      return setError(image ? 'Choose cover art up to 100 KB.' : 'Choose audio smaller than 2 MB.');
    }
    if (image) setCover(file);
    else {
      setSound(file);
      if (!title) setTitle(file.name.replace(/\.[^.]+$/, '').slice(0, 100));
    }
  }
  async function submit(e) {
    e.preventDefault();
    if (!current()) return;
    if (!sound || !title.trim()) return setError('Choose audio and enter a track title.');
    const form = new FormData(e.currentTarget);
    form.set('audio', sound);
    if (cover) form.set('cover', cover);
    else form.delete('cover');
    setBusy(true);
    setError('');
    try {
      const song = await api('/releases', { method: 'POST', body: form });
      if (current()) onPublished(song);
    } catch (err) {
      if (current()) { setError(err.message); setBusy(false); }
    }
  }
  return <Dialog title="Upload track" className="upload-dialog" close={() => !busy && close()}>
    <h2>Upload track</h2>
    <p>Publish a public release as <b>{user.username}</b>.</p>
    <form onSubmit={submit}>
      <fieldset disabled={busy}>
        <FilePicker name="audio" file={sound} onSelect={file => choose(file)} accept={mp3Only ? '.mp3' : '.mp3,.wav,.m4a'}
          label="Choose audio or drop it here" hint={mp3Only ? 'MP3 only · Under 2 MB' : 'MP3, WAV or M4A · Under 2 MB'} />
        {audioUrl && <audio controls src={audioUrl} onPlay={() => audio.pause()} preload="metadata" />}
        <FilePicker name="cover" file={cover} cover={imageUrl} onSelect={file => choose(file, true)} accept=".png,.jpg,.jpeg,.webp"
          label="Add cover art (optional)" hint="JPG, PNG or WebP · Up to 100 KB" />
        {cover && <button type="button" className="text-link" onClick={() => setCover(null)}>Remove cover</button>}
        <label>Track title<input name="title" required maxLength={100} placeholder="Track title" value={title} onChange={e => setTitle(e.target.value)} /></label>
        <div className="fields">
          <label>Genre<input name="genre" maxLength={40} placeholder="Electronic" /></label>
          <label>Album<input name="album" maxLength={100} placeholder="Single" /></label>
        </div>
        <label className="rights"><input type="checkbox" required />I have the rights to publish this music and artwork.</label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary wide" disabled={busy || !sound || !title.trim()}>
          {busy ? <><LoaderCircle className="spin" />Publishing…</> : <><UploadCloud size={18} />Publish track</>}
        </button>
      </fieldset>
    </form>
  </Dialog>;
}

export default function Studio() {
  const { user } = useContext(AuthContext);
  const session = studioSession(user?.id);
  const current = () => session !== null && session === studioSession(user.id);
  // Discard the previous session's pending form, busy and error state.
  return <StudioSession key={session} user={user} current={current} />;
}

function StudioSession({ user, current }) {
  const { notify, syncReleases, setModal, unpublish } = useLibrary();
  const [songs, setSongs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [mp3Only, setMp3Only] = useState(true);
  const [upload, setUpload] = useState(false);
  const [error, setError] = useState('');
  const artist = user?.role === 'artist';
  useEffect(() => {
    if (!artist) return;
    const ctrl = new AbortController();
    setLoading(true);
    setSongs([]);
    api('/releases/mine', { signal: ctrl.signal,
      onHeaders: headers => setMp3Only(headers.get('X-Saturn-Audio-Format') === 'mp3'),
    }).then(setSongs)
      .catch(err => { if (!ctrl.signal.aborted) setError(err.message); })
      .finally(() => { if (!ctrl.signal.aborted) setLoading(false); });
    return () => ctrl.abort();
  }, [artist, user?.id]);
  if (!artist) return <StudioIntro current={current} />;

  function remove(song) {
    setModal({ type: 'remove', song, action: async () => {
      await unpublish(song._id);
      setSongs(old => old.filter(s => s._id !== song._id));
    } });
  }
  function published(song) {
    setSongs(old => [song, ...old]);
    syncReleases();
    setUpload(false);
    notify('Published “' + song.title + '” to Saturn');
  }
  return <>
    <section className="studio-header">
      <div className="eyebrow"><Mic2 size={17} />{user.username}</div>
      <h1>Artist Studio</h1>
      <button className="primary" onClick={() => setUpload(true)} disabled={loading}><Plus size={19} />Upload track</button>
    </section>
    <Section title="Your releases">
      {error && <p className="error">{error}</p>}
      {loading ? <div className="status">Loading releases…</div> : songs.length ?
        <Tracks songs={songs} remove={remove} row /> :
        <Empty title="Your first release starts here" icon={Disc3}>Upload a track to share it on Home and in search.</Empty>}
    </Section>
    {upload && <Upload mp3Only={mp3Only} current={current} onPublished={published} close={() => setUpload(false)} />}
  </>;
}
