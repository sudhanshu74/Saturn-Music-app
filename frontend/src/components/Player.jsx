import { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import {
  Shuffle, SkipBack, SkipForward, Volume2, VolumeX, Volume1, Maximize2,
  ListMusic, Repeat1, Repeat, LoaderCircle,
} from 'lucide-react';
import { useAudio } from '../context/AudioContext';
import { Artwork, PlayIcon, Like, Dialog, Equalizer } from './Common';
import { clock } from '../utils/music';

function Slider({ label, max, value, onChange }) {
  return <input aria-label={label} className="slider" type="range" min="0" max={max || 1} step=".01"
    value={value} onChange={e => onChange(+e.target.value)}
    style={{ '--pos': Math.min(100, (value / (max || 1)) * 100) + '%' }} />;
}

function Timeline() {
  const { audio, song } = useAudio();
  const [time, setTime] = useState(audio.currentTime);
  const [duration, setDuration] = useState(song.duration);
  useEffect(() => {
    const update = () => {
      setTime(audio.currentTime);
      setDuration(Number.isFinite(audio.duration) ? audio.duration : song.duration);
    };
    update();
    audio.addEventListener('timeupdate', update);
    audio.addEventListener('durationchange', update);
    return () => {
      audio.removeEventListener('timeupdate', update);
      audio.removeEventListener('durationchange', update);
    };
  }, [audio, song]);

  return <div className="timeline">
    <span>{clock(time)}</span>
    <Slider label="Seek" max={duration} value={time} onChange={n => { audio.currentTime = n; setTime(n); }} />
    <span>{clock(duration)}</span>
  </div>;
}

function Controls() {
  const { playing, buffering, toggle, skip, shuffle, setShuffle, repeat, setRepeat } = useAudio();
  return <div className="transport">
    <button aria-label="Shuffle" aria-pressed={shuffle} className="icon mode" onClick={() => setShuffle(!shuffle)}><Shuffle size={18} /></button>
    <button aria-label="Previous track" className="icon" onClick={() => skip(-1)}><SkipBack fill="currentColor" /></button>
    <button aria-label={playing ? 'Pause' : 'Play'} className="master-play" onClick={toggle}>
      {buffering ? <LoaderCircle className="spin" /> : <PlayIcon playing={playing} size={19} />}
    </button>
    <button aria-label="Next track" className="icon" onClick={() => skip()}><SkipForward fill="currentColor" /></button>
    <button aria-label="Repeat track" aria-pressed={repeat} className="icon mode" onClick={() => setRepeat(!repeat)}>
      {repeat ? <Repeat1 size={18} /> : <Repeat size={18} />}
    </button>
  </div>;
}

function Volume() {
  const { audio } = useAudio();
  const [level, setLevel] = useState(audio.volume);
  const [muted, setMuted] = useState(audio.muted);
  function mute() {
    if (level === 0) change(.72);
    else {
      audio.muted = !muted;
      setMuted(!muted);
    }
  }
  function change(n) {
    audio.muted = false;
    setMuted(false);
    audio.volume = n;
    setLevel(n);
  }
  const quiet = muted || level === 0;
  const Icon = quiet ? VolumeX : level < .5 ? Volume1 : Volume2;
  return <div className="volume">
    <button aria-label={quiet ? 'Unmute' : 'Mute'} className="icon" onClick={mute}><Icon /></button>
    <Slider label="Volume" max={1} value={muted ? 0 : level} onChange={change} />
  </div>;
}

export default function Player() {
  const { song, playing, toggle } = useAudio();
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const onKeyDown = e => {
      if (e.code === 'Space' && e.target === document.body && !e.repeat) {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggle]);
  if (!song) return <footer className="player empty-player">Choose a track to start listening</footer>;
  return <>
    <footer className="player">
      <div className="track-meta">
        <button className="song-info" onClick={() => setExpanded(true)} title="Now playing">
          <Artwork song={song} />
          <div className="track-copy">
            <strong>{song.title}</strong>
            <small>{song.preview && 'Preview · '}{song.artist}</small>
          </div>
        </button>
        <Like song={song} />
      </div>
      <div className="player-center"><Controls /><Timeline /></div>
      <div className="player-tools">
        <NavLink aria-label="Play queue" title="Play queue" to="/queue" className="icon"><ListMusic /></NavLink>
        <Volume />
        <button aria-label="Expand player" className="icon" onClick={() => setExpanded(true)}><Maximize2 size={18} /></button>
      </div>
    </footer>
    {expanded && <Dialog title="Now playing" className="expanded" close={() => setExpanded(false)}>
      <div className="eyebrow">{playing && <Equalizer />}Now playing</div>
      <Artwork song={song} className={playing ? 'breathing' : ''} />
      <div className="big-meta">
        <div className="track-copy"><h2>{song.title}</h2><small>{song.artist}</small></div>
        <Like song={song} />
      </div>
      <Timeline /><Controls />
      <NavLink className="text-link" to="/queue" onClick={() => setExpanded(false)}><ListMusic />Play queue</NavLink>
    </Dialog>}
  </>;
}
