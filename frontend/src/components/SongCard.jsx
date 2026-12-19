import { Ellipsis, Play, Trash2 } from 'lucide-react';
import { Artwork, Equalizer, PlayIcon, Like } from './Common';
import { useAudio } from '../context/AudioContext';
import { useLibrary } from '../context/LibraryContext';
import { clock } from '../utils/music';

export default function SongCard({ song, songs, index, playlist, remove, row = false }) {
  const { song: current, playing, choose } = useAudio();
  const { options } = useLibrary();
  const playingHere = current?._id === song._id && playing;
  const label = (playingHere ? 'Pause ' : 'Play ') + song.title;
  const metadata = <div className="track-copy">
    <strong title={song.title}>{song.title}</strong>
    <small title={song.artist}>{song.preview && <span className="preview-tag">Preview</span>}{song.artist}</small>
  </div>;
  const more = <button aria-label={'Options for ' + song.title} className="icon more" onClick={() => options(song, playlist)}><Ellipsis /></button>;
  if (row) return <div className={'track-row' + (playingHere ? ' current' : '')}>
    <button className="row-main" onClick={() => choose(song, songs)} aria-label={label}>
      <span className="row-index">{playingHere ? <Equalizer /> : index + 1}<Play size={15} fill="currentColor" /></span>
      <Artwork song={song} />{metadata}
    </button>
    <span className="row-genre truncate">{song.genre || song.album}</span>
    <span className="row-time">{song.duration ? clock(song.duration) : 'Preview'}</span>
    <Like song={song} />{more}
    {remove && <button className="icon" aria-label={'Remove ' + song.title} onClick={() => remove(song)}><Trash2 size={18} /></button>}
  </div>;

  return <article style={{ '--i': Math.min(index, 8) }} className={'song-card' + (playingHere ? ' current' : '')}>
    <button className="card-main" onClick={() => choose(song, songs)} aria-label={label}>
      <div className="art"><Artwork song={song} />
        <span className="hover-play"><PlayIcon playing={playingHere} /></span>
        {playingHere && <Equalizer />}
      </div>
      {metadata}
    </button>
    {more}
  </article>;
}
