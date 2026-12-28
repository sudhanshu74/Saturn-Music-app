import { useContext, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Check, Heart, ListPlus, ListMusic, Plus, Trash2, ExternalLink, Music2 } from 'lucide-react';
import { Artwork, Dialog } from './Common';
import { AuthContext } from '../context/AuthContext';
import { useLibrary } from '../context/LibraryContext';

export default function Dialogs() {
  const { modal, setModal, close, guarded, playlists, createPlaylist, deletePlaylist,
    changePlaylist, isLiked, toggleLike, create, notify, libraryUnavailable,
    libraryMessage, playlistError, playlistLoading, retryFailedCatalog } = useLibrary();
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
    {libraryUnavailable && ['song', 'add', 'create', 'delete'].includes(type) && <p className="status" role="status">
      {libraryMessage}{!playlistLoading && playlistError && <> <button type="button" className="text-link" onClick={retryFailedCatalog}>Retry</button></>}
    </p>}
    {type === 'song' && <div className="action-list">
      <button disabled={libraryUnavailable} onClick={() => toggleLike(song)}><Heart />
        {libraryUnavailable ? 'Liked Songs unavailable' : isLiked(song) ? 'Remove from Liked Songs' : 'Like song'}</button>
      <button disabled={libraryUnavailable} onClick={() => guarded(() => setModal({ type: 'add', song }))}><ListPlus />Add to playlist</button>
      <button onClick={() => { close(); navigate('/search?q=' + encodeURIComponent(song.artist)); }}><Music2 />More from this artist</button>
      {song.trackUrl?.startsWith('https://music.apple.com/') && <a href={song.trackUrl} target="_blank" rel="noreferrer"><ExternalLink />Open track link</a>}
      {playlist && <button disabled={busy || libraryUnavailable} className="danger-text" onClick={() => perform(() => changePlaylist(playlist, song, true))}><Trash2 />Remove from playlist</button>}
    </div>}
    {type === 'add' && <div className="action-list">
      <button disabled={libraryUnavailable} onClick={() => create(song)}><Plus />New playlist</button>
      {playlists.map(p => {
        const added = p.songs.some(s => s._id === song._id);
        return <button key={p._id} disabled={added || busy || libraryUnavailable} onClick={() => perform(() => changePlaylist(p, song))}>
          {added ? <Check /> : <ListMusic />}<span className="truncate">{p.name}</span>
        </button>;
      })}
    </div>}
    {type === 'create' && <form onSubmit={e => {
      e.preventDefault();
      if (libraryUnavailable || busy) return;
      perform(async () => {
        const p = await createPlaylist(name.trim());
        if (song) await changePlaylist(p, song);
        else { notify('Playlist created'); navigate('/playlist/' + p._id); }
      });
    }}>
      <label>Playlist name<input autoFocus required maxLength={80} value={name} onChange={e => setName(e.target.value)} placeholder="My playlist" /></label>
      <button disabled={!name.trim() || busy || libraryUnavailable} className="primary wide">Create playlist</button>
    </form>}
    {type === 'delete' && <>
      <p>Delete “{playlist.name}” from {user.username}’s library? This cannot be undone.</p>
      <button className="danger wide" disabled={busy || libraryUnavailable} onClick={() => perform(async () => { await deletePlaylist(playlist._id); navigate('/playlists'); })}>Delete playlist</button>
    </>}
    {type === 'remove' && <>
      <p>This will remove the track from Saturn and everyone’s playlists. This cannot be undone.</p>
      <button className="danger wide" disabled={busy} onClick={() => perform(modal.action)}>Remove release</button>
    </>}
    {['delete','remove'].includes(type) && <button className="outline wide" onClick={close} disabled={busy}>Cancel</button>}
    {error && <p className="error" role="alert">{error}</p>}
  </Dialog>;
}
