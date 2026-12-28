import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Heart, Pause, Play, X, AudioLines } from 'lucide-react';
import { artworkUrl } from '../utils/artwork';
import { mediaUrl } from '../utils/api';
import { useLibrary } from '../context/LibraryContext';

export function Logo() {
  return <Link to="/" className="logo" aria-label="Saturn home"><img src="/saturnlogo.svg" alt="" />Saturn</Link>;
}
export function Artwork({ song, className = '', size = 300, lazy = false }) {
  const original = mediaUrl(song.coverUrl);
  const src = artworkUrl(original, size);
  return <img key={src} className={'cover ' + className} src={src} alt=""
    loading={lazy ? 'lazy' : 'eager'} decoding="async"
    onError={e => {
      const image = e.currentTarget;
      if (image.getAttribute('src') === src && src !== original) image.src = original;
      else if (!image.src.endsWith('/art/orbit.webp')) image.src = '/art/orbit.webp';
    }} />;
}
export function Like({ song }) {
  const { isLiked, toggleLike, libraryMessage } = useLibrary();
  const liked = isLiked(song);
  const unknown = liked === null;
  const label = unknown ? libraryMessage : liked ? 'Remove from Liked Songs' : 'Add to Liked Songs';
  return <button className={'icon ' + (liked ? 'active' : '')} onClick={() => toggleLike(song)}
    disabled={unknown} aria-pressed={unknown ? undefined : liked}
    aria-label={label} title={label}><Heart fill={liked ? 'currentColor' : 'none'} /></button>;
}
export function PlayIcon({ playing, size = 18 }) {
  const Icon = playing ? Pause : Play;
  return <Icon size={size} fill="currentColor" className={playing ? '' : 'play-icon'} />;
}
export function Equalizer() {
  return <span className="equalizer" aria-hidden="true"><i /><i /><i /><i /></span>;
}
export function Dialog({ title, children, close, className = '' }) {
  const ref = useRef();
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className={className} aria-label={title}
    onClick={e => { if (e.target === ref.current) close(); }}
    onCancel={e => { e.preventDefault(); close(); }}>
    <div className="dialog-body">
      <button className="icon close" aria-label="Close" onClick={close}><X /></button>
      {children}
    </div>
  </dialog>;
}
export function Empty({ title, children, icon: Icon = AudioLines }) {
  return <div className="empty"><Icon size={34} /><h3>{title}</h3>{children}</div>;
}
