import { createContext, useContext, useEffect, useState, useMemo, useRef } from 'react';
import { catalogGroups, storedTracks } from '../utils/music';
import { api } from '../utils/api';
import { AuthContext } from './AuthContext';
import { useAudio } from './AudioContext';

const LibraryContext = createContext();
export const useLibrary = () => useContext(LibraryContext);


export function LibraryProvider({ children }) {
  const { user } = useContext(AuthContext);
  const { forget, error, setError, prime, song } = useAudio();
  const [lists, setLists] = useState([]);
  const [releases, setReleases] = useState([]);
  const [chart, setChart] = useState([]);
  const [mixWindow, setMixWindow] = useState(0);
  const [daily, setDaily] = useState([]);
  const [chartError, setChartError] = useState('');
  const [dailyError, setDailyError] = useState('');
  const [loading, setLoading] = useState(true);
  const [releaseLoading, setReleaseLoading] = useState(true);
  const [dailyLoading, setDailyLoading] = useState(true);
  const releaseController = useRef(null);
  const [revision, setRevision] = useState(0);
  const [releaseRevision, setReleaseRevision] = useState(0);
  const requestId = useRef(0);
  const { genres, mixes } = useMemo(() => catalogGroups(chart, releases, daily), [chart, releases, daily]);
  const [modal, setModal] = useState(null);
  const [toast, setToast] = useState('');
  const [menu, setMenu] = useState(false);
  const [releaseError, setReleaseError] = useState('');
  const [busy, setBusy] = useState(false);
  const liked = lists.find(p => p.isLikes);
  const playlists = lists.filter(p => !p.isLikes);
  const likes = liked?.songs || [];
  const isLiked = song => likes.some(track => track._id === song._id);
  const close = () => setModal(null);

  useEffect(() => {
    if (!toast && !error) return;
    const timer = setTimeout(() => { setToast(''); setError(''); }, 3500);
    return () => clearTimeout(timer);
  }, [toast, error]);

  function refreshCatalog() { setRevision(n => n + 1); }
  useEffect(() => {
    const ctrl = new AbortController();
    setChartError('');
    setLoading(true);
    api('/songs/trending', { signal: ctrl.signal, auth: false, recover: true })
      .then(data => { if (!ctrl.signal.aborted) setChart(data); })
      .catch(err => { if (!ctrl.signal.aborted) setChartError(err.message); })
      .finally(() => { if (!ctrl.signal.aborted) setLoading(false); });
    return () => ctrl.abort();
  }, [revision]);

  function syncReleases() {
    releaseController.current?.abort();
    const ctrl = new AbortController();
    releaseController.current = ctrl;
    const id = ++requestId.current;
    setReleaseLoading(true);
    setReleaseError('');
    return api('/releases', { auth: false, signal: ctrl.signal, recover: true }).then(data => {
      if (id !== requestId.current || ctrl.signal.aborted) return;
      setReleases(data);
      setReleaseError('');
      setReleaseRevision(n => n + 1);
    }).catch(err => {
      if (id === requestId.current && !ctrl.signal.aborted) setReleaseError(err.message);
    }).finally(() => {
      if (id === requestId.current && !ctrl.signal.aborted) setReleaseLoading(false);
    });
  }

  useEffect(() => {
    syncReleases();
    return () => releaseController.current?.abort();
  }, [revision]);

  useEffect(() => {
    const interval = setInterval(() => {
      if (!document.hidden) refreshCatalog();
    }, 15 * 60 * 1000);
    window.addEventListener('focus', refreshCatalog);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', refreshCatalog);
    };
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    setLists([]);
    setDaily([]);
    setDailyError('');
    close();
    if (user) {
      api('/playlists', { signal: ctrl.signal, recover: true })
        .then(data => {
          if (!ctrl.signal.aborted) {
            setLists(data.map(p => ({ ...p, songs: storedTracks(p.songs) })));
          }
        })
        .catch(err => {
          if (!ctrl.signal.aborted) setToast(err.message);
        });
    }
    return () => ctrl.abort();
  }, [user?.id]);

  // Refresh open tabs at the next IST boundary. Existing focus and release
  // refreshes also revalidate removals without generating a new mix.
  useEffect(() => {
    if (!user) return;
    const span = 6 * 3600_000;
    let timer;
    function schedule() {
      const delay = span - ((Date.now() + 330 * 60_000) % span);
      timer = setTimeout(() => {
        if (!document.hidden) setMixWindow(n => n + 1);
        schedule();
      }, delay);
    }
    schedule();
    return () => clearTimeout(timer);
  }, [user?.id]);

  useEffect(() => {
    if (!user) { setDailyLoading(false); return; }
    const ctrl = new AbortController();
    setDailyLoading(true);
    setDailyError('');
    const timer = setTimeout(() => {
      api('/songs/daily-mix', {
        signal: ctrl.signal, recover: true,
        onPartial: () => { if (!ctrl.signal.aborted) setDailyError('Some recommendations are unavailable.'); },
      }).then(data => { if (!ctrl.signal.aborted) setDaily(data); }).catch(err => {
        if (!ctrl.signal.aborted) {
          setDaily([]);
          setDailyError(err.message);
        }
      }).finally(() => { if (!ctrl.signal.aborted) setDailyLoading(false); });
    }, 280);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [user?.id, mixWindow, releaseRevision, revision]);

  useEffect(() => {
    if (!song) prime(chart.length ? chart : releases.length ? releases : daily);
  }, [song, chart, releases, daily, prime, user?.id]);

  function guarded(action) {
    setMenu(false);
    if (user) action();
    else setModal({ type: 'auth' });
  }
  function create(song = null) { guarded(() => setModal({ type: 'create', song })); }
  function options(song, playlist) { setModal({ type: 'song', song, playlist }); }

  async function createPlaylist(name) {
    const item = await api('/playlists', { method: 'POST', body: { name } });
    setLists(old => [...old, item]);
    return item;
  }
  async function changePlaylist(playlist, song, remove = false) {
    const path = '/playlists/' + playlist._id;
    const result = remove
      ? await api(path + '/remove-song/' + encodeURIComponent(song._id), { method: 'DELETE' })
      : await api(path + '/add-song', { method: 'POST', body: { song } });
    setLists(old => old.map(p => p._id === result._id ? { ...result, songs: storedTracks(result.songs) } : p));
    setToast((remove ? 'Removed from ' : 'Added to ') + playlist.name);
  }
  async function toggleLike(song) {
    if (!user) return setModal({ type: 'auth' });
    if (busy) return;
    setBusy(true);
    try {
      const playlist = liked || await api('/playlists/likes', { method: 'POST' });
      if (!liked) setLists(old => [...old.filter(p => !p.isLikes), playlist]);
      await changePlaylist(playlist, song, isLiked(song));
      close();
    } catch (err) { setToast(err.message); }
    finally { setBusy(false); }
  }
  async function deletePlaylist(id) {
    await api('/playlists/' + id, { method: 'DELETE' });
    setLists(old => old.filter(p => p._id !== id));
    setToast('Playlist deleted');
  }
  async function unpublish(id) {
    await api('/releases/' + id, { method: 'DELETE' });
    const without = tracks => tracks.filter(s => s._id !== id);
    setLists(old => old.map(p => ({ ...p, songs: without(p.songs) })));
    setDaily(without);
    ++requestId.current;
    releaseController.current?.abort();
    setReleaseLoading(false);
    setReleases(without);
    setReleaseRevision(n => n + 1);
    forget(id);
    setToast('Release removed');
  }

  return <LibraryContext.Provider value={{
    playlists, likes, isLiked, toggleLike, createPlaylist, changePlaylist, deletePlaylist,
    mixes, genres, loading, releaseLoading, dailyLoading, chartError, dailyError, refreshCatalog,
    unpublish, releases, syncReleases, releaseError, daily, chart, create, options, guarded,
    modal, setModal, close, menu, setMenu, notify: setToast,
  }}>
    {children}
    {(error || toast) && <div role="status" className="toast">{error || toast}</div>}
  </LibraryContext.Provider>;
}
