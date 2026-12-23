import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api } from '../utils/api';
import { setSource, startPlayback, stopPlayback } from '../utils/protectedPlayback';
import { storedTracks } from '../utils/music';
import { AuthContext } from './AuthContext';

export const AudioContext = createContext();
export const useAudio = () => useContext(AudioContext);

export function AudioProvider({ children }) {
  const { user } = useContext(AuthContext);
  const [audio] = useState(() => {
    const el = new Audio();
    el.volume = .72;
    el.preload = 'none';
    return el;
  });
  const [song, setSong] = useState(null);
  const [queueSource, setQueueSource] = useState(null);
  const [queue, setQueue] = useState([]);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState(false);
  const [error, setError] = useState('');
  const [recent, setRecent] = useState([]);
  const [mixRevision, setMixRevision] = useState(0);
  const current = useRef(null);
  const logged = useRef(false);
  const key = 'saturn_recent_' + (user?.id || 'guest');

  const clear = useCallback(() => {
    audio.pause();
    stopPlayback();
    audio.removeAttribute('src');
    audio.load();
    current.current = null;
    logged.current = false;
    setSong(null);
    setQueue([]);
    setQueueSource(null);
    setPlaying(false);
    setBuffering(false);
    setError('');
  }, [audio]);

  useEffect(() => {
    clear();
    try { setRecent(storedTracks(JSON.parse(localStorage.getItem(key)) || [])); }
    catch { setRecent([]); }
    return () => audio.pause();
  }, [audio, key, clear]);

  const load = useCallback((track, list) => {
    current.current = track;
    logged.current = false;
    setSong(track);
    setQueue(list?.length ? list : [track]);
    setSource(audio, track);
  }, [audio]);
  const prime = useCallback(list => {
    if (!current.current && list.length) load(list[0], list);
  }, [load]);

  function fail() {
    if (!current.current) return;
    setPlaying(false);
    setBuffering(false);
    setError('This track could not play. Try another song.');
  }
  function resume() {
    if (!current.current) return;
    setError('');
    startPlayback(audio).catch(err => { if (err.name !== 'AbortError') fail(); });
  }
  function play(track, list, source = null) {
    if (!track) return;
    setQueueSource(source);
    load(track, list);
    resume();
  }
  function toggle() { if (audio.paused) resume(); else audio.pause(); }
  function choose(track, list) { setQueueSource(null); if (song?._id === track._id) { setQueue(list); toggle(); } else play(track, list); }
  function skip(direction = 1) {
    if (!queue.length) return;
    const i = queue.findIndex(s => s._id === song?._id);
    const jump = shuffle && direction > 0 && queue.length > 1 ? 1 + Math.floor(Math.random() * (queue.length - 1)) : direction;
    play(queue[(i + jump + queue.length) % queue.length], queue, queueSource);
  }
  function remember(next) {
    setRecent(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Private browsing may disable storage. */ }
  }
  function forget(id) {
    if (song?._id === id) clear();
    else setQueue(q => q.filter(s => s._id !== id));
    remember(recent.filter(s => s._id !== id));
  }

  useEffect(() => {
    const started = () => {
      const track = current.current;
      if (!track) return;
      setBuffering(false);
      setPlaying(true);
      // Resuming after a seek or buffering should not generate extra history entries.
      if (logged.current) return;
      logged.current = true;
      remember([track, ...recent.filter(s => s._id !== track._id)].slice(0, 40));
      if (user) api('/songs/log-play', { method: 'POST', body: { artist: track.artist } })
        .then(() => setMixRevision(n => n + 1)).catch(() => {});
    };
    const handlers = {
      playing: started, error: fail, waiting: () => setBuffering(true),
      pause: () => { setPlaying(false); setBuffering(false); },
      canplay: () => setBuffering(false),
      ended: () => repeat ? resume() : skip(),
    };
    for (const [name, fn] of Object.entries(handlers)) audio.addEventListener(name, fn);
    return () => { for (const [name, fn] of Object.entries(handlers)) audio.removeEventListener(name, fn); };
  }, [audio, song, queue, shuffle, repeat, key, recent, queueSource]);

  return <AudioContext.Provider value={{
    audio, song, queue, queueSource, playing, buffering, shuffle, setShuffle, repeat, setRepeat,
    play, toggle, choose, skip, recent, forget, error, setError, prime, mixRevision,
  }}>{children}</AudioContext.Provider>;
}
