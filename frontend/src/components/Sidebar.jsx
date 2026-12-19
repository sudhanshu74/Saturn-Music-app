import { useContext, useEffect } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { motion } from 'motion/react';
import { House, Compass, TrendingUp, Heart, History, ListMusic, Plus, X, ArrowUpRight, Disc3, AudioLines } from 'lucide-react';
import { useLibrary } from '../context/LibraryContext';
import { AuthContext } from '../context/AuthContext';
import { Logo, Artwork } from './Common';

function Waves() {
  return <svg className="waves" viewBox="0 0 220 86" preserveAspectRatio="none" aria-hidden="true">
    {Array.from({ length: 22 }, (_, i) => <path key={i}
      d={`M-6,${26 + i * 2} C48,${118 - i * 5} 63,${-45 + i * 6} 128,${39 + i} S201,${-18 + i * 6} 240,${30 + i}`} />)}
  </svg>;
}
function Item({ icon: Icon, path, children, onClick }) {
  return <NavLink to={path} onClick={onClick} className={({ isActive }) => 'nav-item' + (isActive ? ' selected' : '')}>
    {({ isActive }) => <>
      {isActive && <motion.span className="nav-fill" layoutId="navigation" transition={{ type: 'spring', stiffness: 420, damping: 36 }} />}
      <Icon /><span>{children}</span>
    </>}
  </NavLink>;
}

export default function Sidebar() {
  const { playlists, create, menu, setMenu } = useLibrary();
  const { user } = useContext(AuthContext);
  const { pathname } = useLocation();
  const artist = user?.role === 'artist';
  useEffect(() => {
    function dismiss(e) { if (e.key === 'Escape' || window.innerWidth > 800) setMenu(false); }
    window.addEventListener('resize', dismiss);
    window.addEventListener('keydown', dismiss);
    return () => {
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('keydown', dismiss);
    };
  }, []);

  return <>
    {menu && <button aria-label="Dismiss menu" className="scrim" onClick={() => setMenu(false)} />}
    <aside className={menu ? 'open' : ''}>
      <div className="brand"><Logo /><button className="mobile-menu icon" aria-label="Close menu" onClick={() => setMenu(false)}><X /></button></div>
      <nav onClick={e => { if (e.target.closest('a')) setMenu(false); }}>
        <div className="nav-label">Menu</div>
        <Item icon={House} path="/">Home</Item>
        <Item icon={Compass} path="/explore">Explore</Item>
        <Item icon={TrendingUp} path="/trending">Trending</Item>
        {artist && <Item icon={AudioLines} path="/studio">Artist Studio</Item>}
        <div className="nav-label">Your library</div>
        <Item icon={Heart} path="/liked">Liked Songs</Item>
        <Item icon={History} path="/recent">Recently Played</Item>
        <div className="playlist-link">
          <Item icon={ListMusic} path="/playlists">Playlists</Item>
          <button className="icon" title="Create playlist" aria-label="Create playlist" onClick={() => create()}><Plus size={17} /></button>
        </div>
        {playlists.map(p => <Link className={'collection ' + (pathname === '/playlist/' + p._id ? 'active' : '')} key={p._id} to={'/playlist/' + p._id}>
          {p.songs.length ? <Artwork song={p.songs[0]} /> : <Disc3 size={20} />}<span className="truncate">{p.name}</span>
        </Link>)}
      </nav>
      <Link className="artist-promo" to="/studio" onClick={() => setMenu(false)}>
        <Waves />
        <strong>{artist ? 'Your studio' : 'Saturn for Artists'}</strong>
        <span>{artist ? 'Manage releases' : 'Share your music'} <ArrowUpRight size={16} /></span>
      </Link>
    </aside>
  </>;
}
