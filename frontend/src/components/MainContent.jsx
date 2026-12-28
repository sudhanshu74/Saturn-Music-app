import { useContext, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  ChevronRight, ListMusic, Plus, ArrowRight, ArrowLeft, Trash2,
  Search, Heart, ListPlus, History, Radio, Play,
} from 'lucide-react';
import { api } from '../utils/api';
import { unique, count } from '../utils/music';
import { AuthContext } from '../context/AuthContext';
import { useAudio } from '../context/AudioContext';
import { useLibrary } from '../context/LibraryContext';
import { PlayIcon, Empty, Artwork } from './Common';
import SongCard from './SongCard';
import './Home.css';

function WelcomeBanner() {
  const { mixes } = useLibrary();
  const { playing, queueSource, play, toggle } = useAudio();
  const mix = mixes.find(item => item.id === 'chart') || mixes[0];
  const selected = mix && queueSource === mix.id;

  return <section className="welcome-banner" aria-labelledby="welcome-title">
    <h1 id="welcome-title">
      <span>Improve your</span>{' '}
      <span>Music <strong>Taste</strong></span>
    </h1>
    <div className="welcome-actions">
      <Link to="/explore">Explore</Link>
      <button type="button" aria-label={selected && playing ? 'Pause mix' : 'Play mix'} disabled={!mix}
        onClick={() => selected ? toggle() : play(mix.songs[0], mix.songs, mix.id)}>
        <svg aria-hidden="true" viewBox="0 0 112 40" stroke="currentColor" strokeWidth="2.5">
          <path d="M2 16v8 M8 9v22 M14 4v32 M20 8v24 M26 5v30 M32 16v8 M38 10v20 M44 4v32 M50 1v38 M56 6v28 M62 11v18 M68 14v12 M74 4v32 M80 1v38 M86 7v26 M92 11v18 M98 5v30 M104 10v20 M110 16v8" />
        </svg>
        <span aria-hidden="true"><PlayIcon /></span>
      </button>
    </div>
    <p>Discover new sounds.<br />Find your next favourite.</p>
  </section>;
}

const homeRowSize = 8;

function HomeLoading() {
  return <div className="home-cards home-skeletons" role="status" aria-label="Loading music">
    {Array.from({ length: homeRowSize }, (_, index) =>
      <div className="home-skeleton-card" key={index} aria-hidden="true">
        <div className="skeleton-art" />
        <div className="skeleton-title" />
        <div className="skeleton-artist" />
      </div>)}
  </div>;
}

function HomeRow({ title, to, songs, empty, error, retry, loading }) {
  return <section className="home-row" aria-label={title} aria-busy={Boolean(loading)}>
    <h2>{to ? <Link to={to}>{title}</Link> : title}</h2>
    {!loading && <Retry message={error} action={retry} />}
    {songs.length > 0 ? <div className="home-cards">
      {songs.slice(0, homeRowSize).map((song, index) =>
        <SongCard key={song._id} {...{ song, index, songs }} />)}
    </div> : loading ? <HomeLoading /> : !error && <p className="home-empty" role="status">{empty}</p>}
  </section>;
}

function Home() {
  const { user } = useContext(AuthContext);
  const { daily, chart, releases, loading, dailyLoading, releaseLoading, dailyError, chartError, releaseError, retryFailedCatalog } = useLibrary();
  // Keep the server's personalized order. Guests use the same discovery pool,
  // starting beyond the tracks already visible in Trending.
  const personalized = user && daily.length > 0;
  const originals = releases.filter(track => !track.preview);
  const suggestions = user ? daily
    : unique([...chart.slice(homeRowSize), ...originals, ...chart.slice(0, homeRowSize)]);
  const mixLoading = user ? dailyLoading : loading || releaseLoading;
  const mixError = user ? dailyError : !suggestions.length ? chartError || releaseError : '';
  return <div className="saturn-home">
    <WelcomeBanner />
    <HomeRow title="Daily Mix" to={personalized ? '/daily' : undefined} songs={suggestions}
      loading={mixLoading} empty="No tracks available yet." error={mixError} retry={retryFailedCatalog} />
    <HomeRow title="Trending Now" to="/trending" songs={chart}
      loading={loading} empty="No chart available yet." error={chartError} retry={retryFailedCatalog} />
    <HomeRow title="Artist Originals" to="/releases" songs={originals}
      loading={releaseLoading} empty="No artist uploads yet." error={releaseError} retry={retryFailedCatalog} />
  </div>;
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
  const text = message === 'iTunes is unavailable right now. Please try again.'
    ? 'Music discovery is temporarily unavailable.' : message;
  return text && <p className="catalog-note" role="status">{text} <button className="text-link" onClick={action}>Retry</button></p>;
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
        onPartial: () => setError('Some search results are unavailable.'),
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
  const { playlists, create, playlistError, playlistLoading, libraryUnavailable,
    libraryMessage, retryFailedCatalog } = useLibrary();
  return <>
    <div className="page-heading">
      <h1 className="page-title">Playlists</h1>
      <button className="primary" disabled={libraryUnavailable}
        title={libraryUnavailable ? libraryMessage : undefined} onClick={() => create()}><Plus size={18} />New playlist</button>
    </div>
    {playlistLoading && <div className="status" role="status">Loading your library…</div>}
    {!playlistLoading && <Retry message={playlistError} action={retryFailedCatalog} />}
    {playlists.length ? <div className="cards">
      {playlists.map(p => <Link key={p._id} className="playlist-card" to={'/playlist/' + p._id}>
        <div className="art"><ListMusic size={42} /></div>
        <strong>{p.name}</strong><small>{count(p.songs.length)}</small>
      </Link>)}
    </div> : !libraryUnavailable && <Empty title="Create your first playlist" icon={ListPlus}>Add songs from the ••• menu on any track.</Empty>}
  </>;
}

export default function MainContent() {
  const { pathname, search } = useLocation();
  const { user } = useContext(AuthContext);
  const { recent, queue } = useAudio();
  const { playlists, likes, releases, daily, chart, releaseError,
    chartError, dailyError, loading, mixes, genres, retryFailedCatalog,
    playlistError, playlistLoading, libraryUnavailable } = useLibrary();
  const [, page, id] = pathname.split('/');
  const playlist = playlists.find(p => p._id === id);
  const fresh = releases.length > 0 && <Section title="New releases" to="/releases"><Tracks shelf songs={releases} /></Section>;
  const trending = chart.length > 0 && <Section title="Trending now" to="/trending"><Tracks shelf songs={chart} /></Section>;
  const failures = <>
    <Retry message={chartError} action={retryFailedCatalog} />
    <Retry message={releaseError} action={retryFailedCatalog} />
  </>;
  const waiting = <div className="status" role="status">Loading music…</div>;
  const libraryWaiting = title => <>
    <h1 className="page-title">{title}</h1>
    {playlistLoading ? <div className="status" role="status">Loading your library…</div>
      : <Retry message={playlistError} action={retryFailedCatalog} />}
  </>;

  if (!user && ['playlist', 'playlists', 'liked', 'daily'].includes(page)) {
    return <Empty icon={Heart} title="Your library awaits">
      <p>Log in to save favorites, build playlists and hear your Daily Mix.</p>
      <Link className="primary" to="/auth">Log in</Link>
      <Link to="/auth?mode=signup" className="text-link">Create an account</Link>
    </Empty>;
  }
  switch (page) {
    case 'search': return <Results query={new URLSearchParams(search).get('q') || ''} />;
    case 'liked': return libraryUnavailable ? libraryWaiting('Liked Songs')
      : <Collection title="Liked Songs" icon={Heart} songs={likes} empty="Tap the heart on a track to save it" row />;
    case 'recent': return <Collection title="Recently Played" icon={History} songs={recent} empty="Play a song to start your history" row />;
    case 'playlists': return <Playlists />;
    case 'playlist': return <>
      <Link to="/playlists" className="text-link playlist-back">
        <ArrowLeft size={16} aria-hidden="true" />
        Back to playlists
      </Link>
      {libraryUnavailable ? libraryWaiting('Playlist') : playlist
        ? <Collection title={playlist.name} songs={playlist.songs} label="Playlist" playlist={playlist} row empty="Use the ••• menu to add tracks" />
        : <Empty title="Playlist not found" icon={ListMusic}>
            This playlist may have been deleted.
          </Empty>}
    </>;
    case 'queue': return <Collection title="Play queue" songs={queue} row />;
    case 'trending':
    case 'charts': return <>
      <Retry message={chartError} action={retryFailedCatalog} />
      {loading && !chart.length ? waiting : <Collection title="Trending now" songs={chart} row />}
    </>;
    case 'daily': return <>
      <Retry message={dailyError} action={retryFailedCatalog} />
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
      <Retry message={releaseError} action={retryFailedCatalog} />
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
    default: return <Home />;
  }
}