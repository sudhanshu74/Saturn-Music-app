import { createContext, useContext, useEffect, useState, useMemo, useRef } from 'react';
import { catalogGroups, storedTracks } from '../utils/music';
import { api } from '../utils/api';
import { AuthContext } from './AuthContext';
import { useAudio } from './AudioContext';

const LibraryContext = createContext();
export const useLibrary = () => useContext(LibraryContext);

const CATALOG_REFRESH_INTERVAL = 15 * 60 * 1000;
const MIX_WINDOW_SPAN = 6 * 3600_000;
const IST_OFFSET = 330 * 60_000;

function getMixWindow() {
  return Math.floor((Date.now() + IST_OFFSET) / MIX_WINDOW_SPAN);
}

export function LibraryProvider({ children }) {
  const { user } = useContext(AuthContext);
  const { forget, error, setError, prime, song } = useAudio();
  const [lists, setLists] = useState([]);
  const [playlistStatus, setPlaylistStatus] = useState({
    account: null, phase: 'loading', error: '',
  });
  const [playlistRetry, setPlaylistRetry] = useState(0);
  const playlistRequest = useRef(null);
  const [releases, setReleases] = useState([]);
  const [chart, setChart] = useState([]);
  const [mixWindow, setMixWindow] = useState(getMixWindow);
  const [mix, setMix] = useState(null);
  const daily = useMemo(() => mix && mix.account === user?.id && mix.window === mixWindow
    ? mix.songs : [], [mix, user?.id, mixWindow]);
  const [chartError, setChartError] = useState('');
  const [dailyError, setDailyError] = useState('');
  const [loading, setLoading] = useState(true);
  const [releaseLoading, setReleaseLoading] = useState(true);
  const [dailyLoading, setDailyLoading] = useState(true);
  const releaseController = useRef(null);
  const [revision, setRevision] = useState(0);
  const [chartRetry, setChartRetry] = useState(0);
  const [dailyRetry, setDailyRetry] = useState(0);
  const [releaseRevision, setReleaseRevision] = useState(0);
  const requestId = useRef(0);

  // Track catalogue refresh attempts to avoid unnecessary background requests.
  const lastCatalogRefresh = useRef(Date.now());

  const { genres, mixes } = useMemo(
    () => catalogGroups(chart, releases, daily),
    [chart, releases, daily]
  );

  const [modal, setModal] = useState(null);
  const [toast, setToast] = useState('');
  const [menu, setMenu] = useState(false);
  const [releaseError, setReleaseError] = useState('');
  // An empty library is meaningful only after a successful read for this account.
  const sameAccount = Boolean(user && playlistStatus.account === user.id);
  const playlistLoading = Boolean(user && (!sameAccount || playlistStatus.phase === 'loading'));
  const playlistError = sameAccount ? playlistStatus.error : '';
  const libraryReady = sameAccount && playlistStatus.phase === 'ready';
  const libraryUnavailable = Boolean(user && !libraryReady);
  const libraryMessage = playlistLoading
    ? 'Loading your library…'
    : 'Your library is unavailable. Please try again.';
  const visibleLists = libraryReady ? lists : [];
  const liked = visibleLists.find(p => p.isLikes);
  const playlists = visibleLists.filter(p => !p.isLikes);
  const likes = liked?.songs || [];
  const isLiked = song => libraryUnavailable ? null : likes.some(track => track._id === song._id);
  const close = () => setModal(null);

  // Prevent writes while a recovering GET could overwrite them.
  // Capture the request identity so a late mutation from an old session
  // cannot update another account's library.
  function requireLibrary() {
    const request = playlistRequest.current;
    if (!libraryReady || request?.account !== user?.id ||
        request?.phase !== 'ready' || request.ctrl.signal.aborted) {
      throw new Error(user ? libraryMessage : 'Please log in again.');
    }
    return request;
  }

  function confirmLibrary(request) {
    if (playlistRequest.current !== request || request.phase !== 'ready' ||
        request.ctrl.signal.aborted) {
      throw new Error('The library changed. Please try again.');
    }
  }

  useEffect(() => {
    if (!toast && !error) return;

    const timer = setTimeout(() => {
      setToast('');
      setError('');
    }, 3500);

    return () => clearTimeout(timer);
  }, [toast, error]);

  // Full catalogue refresh remains available for scheduled refreshes.
  function refreshCatalog() {
    lastCatalogRefresh.current = Date.now();
    setMixWindow(getMixWindow());
    setRevision(n => n + 1);
  }

  // Retry all failed, idle catalogue sections without refreshing healthy ones.
  function retryFailedCatalog() {
    if (chartError && !loading) {
      setChartError('');
      setLoading(true);
      setChartRetry(n => n + 1);
    }
    if (user && dailyError && !dailyLoading) {
      setDailyError('');
      setDailyLoading(true);
      setDailyRetry(n => n + 1);
    }
    if (releaseError && !releaseLoading) {
      syncReleases(false);
    }
    const request = playlistRequest.current;
    if (user && playlistError && !playlistLoading &&
        request?.account === user.id && request.phase === 'error') {
      request.phase = 'loading';
      setPlaylistStatus({ account: user.id, phase: 'loading', error: '' });
      setPlaylistRetry(n => n + 1);
    }
  }

  useEffect(() => {
    const ctrl = new AbortController();

    setChartError('');
    setLoading(true);

    api('/songs/trending', {
      signal: ctrl.signal,
      auth: false,
      recover: true,
    })
      .then(data => {
        if (!ctrl.signal.aborted) setChart(data);
      })
      .catch(err => {
        if (!ctrl.signal.aborted) setChartError(err.message);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });

    return () => ctrl.abort();
  }, [revision, chartRetry]);

  // Explicit release refreshes revalidate Daily Mix.
  // Routine catalogue refreshes already refresh Daily Mix independently.
  function syncReleases(revalidateDaily = true) {
    releaseController.current?.abort();

    const ctrl = new AbortController();
    releaseController.current = ctrl;

    const id = ++requestId.current;

    setReleaseLoading(true);
    setReleaseError('');

    return api('/releases', {
      auth: false,
      signal: ctrl.signal,
      recover: true,
    })
      .then(data => {
        if (id !== requestId.current || ctrl.signal.aborted) return;

        setReleases(data);
        setReleaseError('');

        if (revalidateDaily !== false) {
          setReleaseRevision(n => n + 1);
        }
      })
      .catch(err => {
        if (id === requestId.current && !ctrl.signal.aborted) {
          setReleaseError(err.message);
        }
      })
      .finally(() => {
        if (id === requestId.current && !ctrl.signal.aborted) {
          setReleaseLoading(false);
        }
      });
  }

  useEffect(() => {
    syncReleases(false);

    return () => releaseController.current?.abort();
  }, [revision]);

  // Refresh stale catalogue data without interrupting pending requests.
  useEffect(() => {
    function refreshIfStale() {
      if (document.hidden) return;

      if (loading || releaseLoading || dailyLoading) return;

      const elapsed = Date.now() - lastCatalogRefresh.current;

      if (elapsed < CATALOG_REFRESH_INTERVAL) return;

      refreshCatalog();
    }

    // Schedule against the previous refresh attempt rather than
    // restarting a full 15-minute interval after every loading change.
    const remaining = Math.max(
      1000,
      CATALOG_REFRESH_INTERVAL -
        (Date.now() - lastCatalogRefresh.current)
    );

    const timer = setTimeout(refreshIfStale, remaining);

    window.addEventListener('focus', refreshIfStale);
    document.addEventListener('visibilitychange', refreshIfStale);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', refreshIfStale);
      document.removeEventListener('visibilitychange', refreshIfStale);
    };
  }, [loading, releaseLoading, dailyLoading, revision]);

  useEffect(() => {
    setLists([]);
    setMix(null);
    setDailyError('');
    close();
  }, [user?.id]);

  useEffect(() => {
    if (!user) {
      playlistRequest.current = null;
      setPlaylistStatus({ account: null, phase: 'idle', error: '' });
      return;
    }

    const ctrl = new AbortController();
    const account = user.id;
    const request = { account, ctrl, phase: 'loading', likeBusy: false };
    playlistRequest.current = request;
    const current = () => playlistRequest.current === request && !ctrl.signal.aborted;
    setPlaylistStatus({ account, phase: 'loading', error: '' });

    api('/playlists', {
      signal: ctrl.signal,
      recover: true,
    })
      .then(data => {
        if (!current()) return;
        const mapped = data.map(p => ({ ...p, songs: storedTracks(p.songs) }));
        setLists(mapped);
        request.phase = 'ready';
        setPlaylistStatus({ account, phase: 'ready', error: '' });
      })
      .catch(err => {
        if (!current()) return;
        const message = err.message || 'Your library is unavailable. Please try again.';
        request.phase = 'error';
        setPlaylistStatus({ account, phase: 'error', error: message });
        setToast(message);
      });

    return () => {
      ctrl.abort();
      if (playlistRequest.current === request) playlistRequest.current = null;
    };
  }, [user?.id, playlistRetry]);

  // Refresh Daily Mix at midnight, 6 AM, noon and 6 PM IST.
  // Also detect a missed boundary when returning to a hidden tab.
  useEffect(() => {
    if (!user) return;

    let timer;

    function checkWindow() {
      if (document.hidden) return;

      setMixWindow(getMixWindow());
    }

    function schedule() {
      const delay =
        MIX_WINDOW_SPAN -
        ((Date.now() + IST_OFFSET) % MIX_WINDOW_SPAN);

      timer = setTimeout(() => {
        checkWindow();
        schedule();
      }, delay);
    }

    checkWindow();
    schedule();

    window.addEventListener('focus', checkWindow);
    document.addEventListener('visibilitychange', checkWindow);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', checkWindow);
      document.removeEventListener('visibilitychange', checkWindow);
    };
  }, [user?.id]);

  useEffect(() => {
    if (!user) {
      setDailyLoading(false);
      return;
    }

    const ctrl = new AbortController();

    setDailyLoading(true);
    setDailyError('');

    api('/songs/daily-mix', {
      signal: ctrl.signal,
      recover: true,
      onPartial: () => {
        if (!ctrl.signal.aborted) setDailyError('Some recommendations are unavailable.');
      },
    })
      .then(data => {
        if (!ctrl.signal.aborted) setMix({ account: user.id, window: mixWindow, songs: data });
      })
      .catch(err => {
        if (!ctrl.signal.aborted) setDailyError(err.message);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setDailyLoading(false);
      });

    return () => ctrl.abort();
  }, [user?.id, mixWindow, releaseRevision, revision, dailyRetry]);

  useEffect(() => {
    if (!song) {
      prime(
        chart.length
          ? chart
          : releases.length
            ? releases
            : daily
      );
    }
  }, [song, chart, releases, daily, prime, user?.id]);

  function guarded(action) {
    setMenu(false);

    if (user) action();
    else setModal({ type: 'auth' });
  }

  function create(song = null) {
    guarded(() => {
      try {
        requireLibrary();
        setModal({ type: 'create', song });
      } catch (err) {
        setToast(err.message);
      }
    });
  }

  function options(song, playlist) {
    setModal({ type: 'song', song, playlist });
  }

  async function createPlaylist(name) {
    const request = requireLibrary();
    const item = await api('/playlists', {
      method: 'POST',
      body: { name },
    });

    confirmLibrary(request);
    setLists(old => [...old, item]);

    return item;
  }

  async function changePlaylist(playlist, song, remove = false) {
    const request = requireLibrary();
    const path = '/playlists/' + playlist._id;

    const result = remove
      ? await api(
          path + '/remove-song/' + encodeURIComponent(song._id),
          { method: 'DELETE' }
        )
      : await api(path + '/add-song', {
          method: 'POST',
          body: { song },
        });

    confirmLibrary(request);
    setLists(old =>
      old.map(p =>
        p._id === result._id
          ? { ...result, songs: storedTracks(result.songs) }
          : p
      )
    );

    setToast(
      (remove ? 'Removed from ' : 'Added to ') + playlist.name
    );
  }

  async function toggleLike(song) {
    if (!user) return setModal({ type: 'auth' });
    let request;
    try {
      const ready = requireLibrary();
      if (ready.likeBusy) return;
      request = ready;
      request.likeBusy = true;
      const remove = isLiked(song);

      const playlist =
        liked ||
        await api('/playlists/likes', {
          method: 'POST',
        });

      confirmLibrary(request);
      if (!liked) {
        setLists(old => [
          ...old.filter(p => !p.isLikes),
          playlist,
        ]);
      }

      await changePlaylist(playlist, song, remove);

      confirmLibrary(request);
      close();
    } catch (err) {
      setToast(err.message);
    } finally {
      if (request) request.likeBusy = false;
    }
  }

  async function deletePlaylist(id) {
    const request = requireLibrary();
    await api('/playlists/' + id, {
      method: 'DELETE',
    });

    confirmLibrary(request);
    setLists(old => old.filter(p => p._id !== id));

    setToast('Playlist deleted');
  }

  async function unpublish(id) {
    await api('/releases/' + id, {
      method: 'DELETE',
    });

    const without = tracks =>
      tracks.filter(s => s._id !== id);

    // Artist release removal must remain available even while the library
    // is loading. Discard any pre-removal GET and read a fresh snapshot.
    const pendingLibrary = playlistRequest.current;
    if (pendingLibrary?.phase === 'loading' && !pendingLibrary.ctrl.signal.aborted) {
      pendingLibrary.ctrl.abort();
      setPlaylistRetry(n => n + 1);
    }

    setLists(old =>
      old.map(p => ({
        ...p,
        songs: without(p.songs),
      }))
    );

    setMix(previous => previous && { ...previous, songs: without(previous.songs) });

    ++requestId.current;
    releaseController.current?.abort();

    setReleaseLoading(false);
    setReleases(without);
    setReleaseRevision(n => n + 1);

    forget(id);

    setToast('Release removed');
  }

  return (
    <LibraryContext.Provider
      value={{
        playlists,
        likes,
        isLiked,
        toggleLike,
        createPlaylist,
        changePlaylist,
        deletePlaylist,
        mixes,
        genres,
        loading,
        releaseLoading,
        dailyLoading,
        chartError,
        dailyError,
        refreshCatalog,
        retryFailedCatalog,
        playlistError,
        playlistLoading,
        libraryUnavailable,
        libraryMessage,
        unpublish,
        releases,
        syncReleases,
        releaseError,
        daily,
        chart,
        create,
        options,
        guarded,
        modal,
        setModal,
        close,
        menu,
        setMenu,
        notify: setToast,
      }}
    >
      {children}

      {(error || toast) && (
        <div role="status" className="toast">
          {error || toast}
        </div>
      )}
    </LibraryContext.Provider>
  );
}
