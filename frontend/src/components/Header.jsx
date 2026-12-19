import { useContext, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Menu, Search, X, CloudUpload } from 'lucide-react';
import { useLibrary } from '../context/LibraryContext';
import { AuthContext } from '../context/AuthContext';
import UserProfile from './UserProfile';

export default function Header() {
  const { user } = useContext(AuthContext);
  const { setMenu } = useLibrary();
  const input = useRef();
  const [compact, setCompact] = useState(() => window.innerWidth < 650);
  useEffect(() => {
    const breakpoint = matchMedia('(max-width: 649px)');
    const update = () => setCompact(breakpoint.matches);
    breakpoint.addEventListener('change', update);
    return () => breakpoint.removeEventListener('change', update);
  }, []);
  const navigate = useNavigate();
  const location = useLocation();
  const query = new URLSearchParams(location.search).get('q') || '';
  function search(value) {
    navigate(value ? '/search?q=' + encodeURIComponent(value) : '/', { replace: location.pathname === '/search' });
  }
  useEffect(() => {
    function focus(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        input.current?.focus();
      }
    }
    window.addEventListener('keydown', focus);
    return () => window.removeEventListener('keydown', focus);
  }, []);
  return <header className="topbar">
    <button className="mobile-menu icon" aria-label="Open menu" onClick={() => setMenu(true)}><Menu /></button>
    <div className="search">
      <Search size={20} />
      <input aria-label="Search songs, artists, albums" placeholder={compact ? 'Search music' : 'Search songs, artists, albums...'} value={query} ref={input}
        maxLength={100} onChange={e => search(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape') { search(''); input.current.blur(); } }} />
      {query ? <button className="icon" aria-label="Clear search" onClick={() => search('')}><X size={17} /></button> :
        <kbd>{/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'} K</kbd>}
    </div>
    <div className="account">
      <Link className="upload-link" to="/studio" aria-label="Upload music"><CloudUpload size={19} /><span>Upload</span></Link>
      {user ? <UserProfile /> : <>
        <Link className="sign" to="/auth?mode=signup">Sign up</Link>
        <Link className="login" to="/auth">Log in</Link>
      </>}
    </div>
  </header>;
}
