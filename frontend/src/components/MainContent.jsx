import { useContext, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import {
  ChevronLeft, ChevronRight, ListMusic, AudioLines, Plus, ArrowRight, Trash2,
  Search, Heart, ListPlus, History, Radio, Play,
} from 'lucide-react';
import { api } from '../utils/api';
import { unique, count } from '../utils/music';
import { AuthContext } from '../context/AuthContext';
import { useAudio } from '../context/AudioContext';
import { useLibrary } from '../context/LibraryContext';
import { PlayIcon, Empty, Artwork } from './Common';
import SongCard from './SongCard';

function Hero() {
  const { mixes, loading, refreshCatalog } = useLibrary();
  const [slide, setSlide] = useState(0);
  const mix = mixes[slide] || mixes[0];
  const { playing, queueSource, play, toggle } = useAudio();
  if (!mix) return <section className="hero slide-0">
    <div className="hero-bg"><img src="/art/orbit.webp" alt="" /></div>
    <div className="hero-content">
      <span className="eyebrow"><AudioLines size={18} />Saturn Music</span>
      <h1>{loading ? 'Finding music…' : 'Explore music'}</h1>
      {loading ? <p>Loading the latest tracks</p> :
        <button className="outline" onClick={refreshCatalog}>Refresh music</button>}
    </div>
  </section>;
  const selected = queueSource === mix.id;
  const playingMix = selected && playing;
  const change = delta => setSlide(i => (i + delta + mixes.length) % mixes.length);
  return <section className={'hero slide-' + slide} aria-label="Featured mixes">
    <AnimatePresence initial={false}>
      <motion.div className="hero-bg" key={mix.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }}
        exit={{ opacity: 0 }} transition={{ duration: .65 }}>
        {slide === 0 ? <img src="/art/orbit.webp" alt="" /> : <Artwork song={mix.cover} />}
      </motion.div>
    </AnimatePresence>
    <div className="stars" aria-hidden="true">
      {Array.from({ length: 24 }, (_, i) => <i key={i} style={{ left: (i * 47 % 98) + '%', top: (i * 23 % 60) + '%', animationDelay: -(i * .78) + 's' }} />)}
    </div>
    <div key={mix.name} className="hero-content">
      <span className="eyebrow"><AudioLines size={18} /> Featured mix</span>
      <h1>{mix.name}</h1>
      <p>{mix.description}</p>
      <div className="hero-buttons">
        <button className="primary" onClick={() => selected ? toggle() : play(mix.songs[0], mix.songs, mix.id)}>
          <PlayIcon playing={playingMix} size={16} />{playingMix ? 'Pause mix' : 'Play mix'}
        </button>
        <Link to={'/mix/' + mix.id} aria-label="View mix tracks" title="View mix tracks" className="glass"><ListMusic size={21} /></Link>
      </div>
    </div>
    {mixes.length > 1 && <div className="hero-controls">
      <div className="indicators">
        {mixes.map((m, i) => <button key={m.id} onClick={() => setSlide(i)} aria-label={'Show ' + m.name} aria-current={i === slide} />)}
      </div>
      <button className="glass" aria-label="Previous mix" onClick={() => change(-1)}><ChevronLeft /></button>
      <button className="glass" aria-label="Next mix" onClick={() => change(1)}><ChevronRight /></button>
    </div>}
  </section>;
}

export function Section({ title, to, children }) {
  return <section className="section">
    <div className="section-title"><h2>{title}</h2>
      {to && <Link className="view-all" to={to}>View all <ChevronRight size={16} /></Link>}
    </div>
    {children}
  </section>;
}

export function Tracks({ songs, shelf = false, row = false, playlist, remove }) {
  const [limit, setLimit] = useState(48);
  const list = shelf ? songs.slice(0, 6) : songs.slice(0, limit);
  return <>
    <div className={row ? 'rows' : shelf ? 'cards shelf' : 'cards'}>
      {list.map((song, index) => <SongCard key={song._id} {...{ song, index, songs, row, playlist, remove }} />)}
    </div>
    {!shelf && songs.length > limit && <button className="outline load" onClick={() => setLimit(limit + 48)}>Load more</button>}
  </>;
}

function Genres({ all = false }) {
  const { genres } = useLibrary();
  return <div className="genres">
    {(all ? genres : genres.slice(0, 5)).map(({ name, id, tracks }, i) =>
      <Link to={'/genre/' + id} key={id} style={{ backgroundColor: 'hsl(' + ((268 + i * 73) % 360) + ' 32% 38%)' }}>
        <strong>{name}</strong><Artwork song={tracks[0]} />
      </Link>)}
  </div>;
}

function Retry({ message, action }) {
  return message && <p className="catalog-note" role="status">{message} <button className="text-link" onClick={action}>Retry</button></p>;
}

function Results({ query }) {
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const { releases, chart, daily } = useLibrary();
  const [retry, setRetry] = useState(0);
  const q = query.toLowerCase().trim();
  const local = [...releases, ...chart, ...daily].filter(s =>
    [s.title, s.artist, s.genre, s.album].some(field => field?.toLowerCase().includes(q)));
  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    setResults([]);
    setError('');
    const id = setTimeout(() => {
      api('/songs/search?q=' + encodeURIComponent(q), {
        auth: false, signal: ctrl.signal,
        onPartial: () => setError('Some iTunes results are unavailable.'),
      })
        .then(setResults)
        .catch(err => { if (!ctrl.signal.aborted) setError(err.message); })
        .finally(() => { if (!ctrl.signal.aborted) setLoading(false); });
    }, 300);
    return () => { clearTimeout(id); ctrl.abort(); };
  }, [q, retry]);
  const songs = unique([...local, ...results]);
  return <>
    <h1 className="page-title">Results for “{query}”</h1>
    <Tracks songs={songs} />
    {loading && <div className="status" role="status">Searching…</div>}
    {!loading && !error && !songs.length && <Empty title="No tracks found" icon={Search}>Try another title or artist.</Empty>}
    <Retry message={error} action={() => setRetry(n => n + 1)} />
  </>;
}

function Collection({ title, songs, playlist, children, row = false, label, empty, icon }) {
  const { play } = useAudio();
  const { setModal } = useLibrary();
  return <>
    {label && <div className="eyebrow">{label}</div>}
    <div className="page-heading">
      <div><h1 className="page-title">{title}</h1><p>{count(songs.length)}</p></div>
      <div className="inline">
        {songs.length > 0 && <button className="primary" onClick={() => play(songs[0], songs)}><PlayIcon size={16} /> Play all</button>}
        {playlist && <button className="icon" aria-label="Delete playlist" onClick={() => setModal({ type: 'delete', playlist })}><Trash2 /></button>}
      </div>
    </div>
    {songs.length ? <Tracks songs={songs} playlist={playlist} row={row} /> :
      <Empty title={empty || 'No music here yet'} icon={icon}><Link className="outline" to="/explore">Explore music <ArrowRight size={16} /></Link></Empty>}
    {children}
  </>;
}

function Playlists() {
  const { playlists, create } = useLibrary();
  return <>
    <div className="page-heading">
      <h1 className="page-title">Playlists</h1>
      <button className="primary" onClick={() => create()}><Plus size={18} />New playlist</button>
    </div>
    {playlists.length ? <div className="cards">
      {playlists.map(p => <Link key={p._id} className="playlist-card" to={'/playlist/' + p._id}>
        <div className="art">{p.songs.length ? <Artwork song={p.songs[0]} /> : <ListMusic size={42} />}</div>
        <strong>{p.name}</strong><small>{count(p.songs.length)}</small>
      </Link>)}
    </div> : <Empty title="Create your first playlist" icon={ListPlus}>Add songs from the ••• menu on any track.</Empty>}
  </>;
}

export default function MainContent() {
  const { pathname, search } = useLocation();
  const { user } = useContext(AuthContext);
  const { recent, queue } = useAudio();
  const { playlists, likes, releases, daily, chart, releaseError, syncReleases,
    chartError, dailyError, loading, mixes, genres, refreshCatalog } = useLibrary();
  const [, page, id] = pathname.split('/');
  const playlist = playlists.find(p => p._id === id);
  const fresh = releases.length > 0 && <Section title="New releases" to="/releases"><Tracks shelf songs={releases} /></Section>;
  const trending = chart.length > 0 && <Section title="Trending now" to="/trending"><Tracks shelf songs={chart} /></Section>;
  const failures = <>
    <Retry message={chartError} action={refreshCatalog} />
    <Retry message={releaseError} action={syncReleases} />
  </>;
  const waiting = <div className="status" role="status">Loading music…</div>;

  if (!user && ['playlist', 'playlists', 'liked', 'daily'].includes(page)) {
    return <Empty icon={Heart} title="Your library awaits">
      <p>Log in to save favorites, build playlists and hear your Daily Mix.</p>
      <Link className="primary" to="/auth">Log in</Link>
      <Link to="/auth?mode=signup" className="text-link">Create an account</Link>
    </Empty>;
  }
  switch (page) {
    case 'search': return <Results query={new URLSearchParams(search).get('q') || ''} />;
    case 'liked': return <Collection title="Liked Songs" icon={Heart} songs={likes} empty="Tap the heart on a track to save it" row />;
    case 'recent': return <Collection title="Recently Played" icon={History} songs={recent} empty="Play a song to start your history" row />;
    case 'playlists': return <Playlists />;
    case 'playlist': return playlist
      ? <Collection title={playlist.name} songs={playlist.songs} label="Playlist" playlist={playlist} row empty="Use the ••• menu to add tracks" />
      : <Link to="/playlists" className="text-link">Back to playlists</Link>;
    case 'queue': return <Collection title="Play queue" songs={queue} row />;
    case 'trending':
    case 'charts': return <>
      <Retry message={chartError} action={refreshCatalog} />
      {loading && !chart.length ? waiting : <Collection title="Trending now" label="iTunes previews" songs={chart} row />}
    </>;
    case 'daily': return <>
      <Retry message={dailyError} action={refreshCatalog} />
      <Collection title="Your Daily Mix" songs={daily} />
    </>;
    case 'mix': {
      const mix = mixes.find(item => item.id === id);
      if (!mix && loading) return waiting;
      return mix ? <Collection title={mix.name} songs={mix.songs} label="Featured mix" row />
        : <Empty title="This mix has changed"><Link className="outline" to="/explore">Browse mixes</Link></Empty>;
    }
    case 'genre': {
      const genre = genres.find(group => group.id === id);
      if (!genre && loading) return waiting;
      return genre ? <Collection title={genre.name} songs={genre.tracks} />
        : <Empty title="No tracks here yet"><Link className="outline" to="/explore">Browse genres</Link></Empty>;
    }
    case 'releases': return <>
      <Collection title="New releases" songs={releases} empty="No releases yet" icon={Radio} />
      <Retry message={releaseError} action={syncReleases} />
    </>;
    case 'explore': return <>
      <h1 className="page-title">Explore</h1>
      {failures}
      {loading && !mixes.length && waiting}
      {genres.length > 0 && <Section title="Genres"><Genres all /></Section>}
      {fresh}
      {mixes.length > 0 && <Section title="Featured mixes">
        <div className="mixes">{mixes.map(mix => <Link to={'/mix/' + mix.id} key={mix.id}>
          <Artwork song={mix.cover} /><span><Play size={18} fill="currentColor" />{mix.name}</span>
        </Link>)}</div>
      </Section>}
      {trending}
    </>;
    default: return <>
      <Hero />
      {failures}
      {fresh}
      {user && daily.length > 0 && <Section title="Your Daily Mix" to="/daily"><Tracks shelf songs={daily} /></Section>}
      {user && !chartError && <Retry message={dailyError} action={refreshCatalog} />}
      {trending}
      {genres.length > 0 && <Section title="Explore genres" to="/explore"><Genres /></Section>}
    </>;
  }
}
