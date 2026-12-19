import { useContext, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Check, Heart, ListPlus, ListMusic, Plus, Trash2, ExternalLink, Music2 } from 'lucide-react';
import { Artwork, Dialog } from './Common';
import { AuthContext } from '../context/AuthContext';
import { useLibrary } from '../context/LibraryContext';

export default function Dialogs() {
  const { modal, setModal, close, guarded, playlists, createPlaylist, deletePlaylist,
    changePlaylist, isLiked, toggleLike, create, notify } = useLibrary();
  const navigate = useNavigate();
  const { user } = useContext(AuthContext);
  const { type, song, playlist } = modal;
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const titles = { auth: 'Save your music', song: 'Track options', add: 'Add to playlist',
    create: 'Create playlist', delete: 'Delete playlist?', remove: 'Remove release?' };
  const title = titles[type];
  async function perform(action) {
    setBusy(true);
    setError('');
    try { await action(); close(); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  return <Dialog title={title} close={() => !busy && close()}>
    {type === 'auth' && <img src="/saturnlogo.svg" width="54" alt="" />}
    <h2>{title}</h2>
    {song && <div className="track-meta modal-track"><Artwork song={song} /><div><strong>{song.title}</strong><small>{song.artist}</small></div></div>}
    {type === 'auth' && <>
      <p>Log in to like tracks, build playlists and get your own Daily Mix.</p>
      <Link className="primary wide" to="/auth" onClick={close}>Log in</Link>
      <Link className="outline wide" to="/auth?mode=signup" onClick={close}>Sign up free</Link>
    </>}
    {type === 'song' && <div className="action-list">
      <button onClick={() => toggleLike(song)}><Heart />{isLiked(song) ? 'Remove from Liked Songs' : 'Like song'}</button>
      <button onClick={() => guarded(() => setModal({ type: 'add', song }))}><ListPlus />Add to playlist</button>
      <button onClick={() => { close(); navigate('/search?q=' + encodeURIComponent(song.artist)); }}><Music2 />More from this artist</button>
      {song.trackUrl?.startsWith('https://music.apple.com/') && <a href={song.trackUrl} target="_blank" rel="noreferrer"><ExternalLink />Open in Apple Music</a>}
      {playlist && <button disabled={busy} className="danger-text" onClick={() => perform(() => changePlaylist(playlist, song, true))}><Trash2 />Remove from playlist</button>}
    </div>}
    {type === 'add' && <div className="action-list">
      <button onClick={() => create(song)}><Plus />New playlist</button>
      {playlists.map(p => {
        const added = p.songs.some(s => s._id === song._id);
        return <button key={p._id} disabled={added || busy} onClick={() => perform(() => changePlaylist(p, song))}>
          {added ? <Check /> : <ListMusic />}<span className="truncate">{p.name}</span>
        </button>;
      })}
    </div>}
    {type === 'create' && <form onSubmit={e => {
      e.preventDefault();
      perform(async () => {
        const p = await createPlaylist(name.trim());
        if (song) await changePlaylist(p, song);
        else { notify('Playlist created'); navigate('/playlist/' + p._id); }
      });
    }}>
      <label>Playlist name<input autoFocus required maxLength={80} value={name} onChange={e => setName(e.target.value)} placeholder="My playlist" /></label>
      <button disabled={!name.trim() || busy} className="primary wide">Create playlist</button>
    </form>}
    {type === 'delete' && <>
      <p>Delete “{playlist.name}” from {user.username}’s library? This cannot be undone.</p>
      <button className="danger wide" disabled={busy} onClick={() => perform(async () => { await deletePlaylist(playlist._id); navigate('/playlists'); })}>Delete playlist</button>
    </>}
    {type === 'remove' && <>
      <p>This will remove the track from Saturn and everyone’s playlists. This cannot be undone.</p>
      <button className="danger wide" disabled={busy} onClick={() => perform(modal.action)}>Remove release</button>
    </>}
    {['delete','remove'].includes(type) && <button className="outline wide" onClick={close} disabled={busy}>Cancel</button>}
    {error && <p className="error" role="alert">{error}</p>}
  </Dialog>;
}
