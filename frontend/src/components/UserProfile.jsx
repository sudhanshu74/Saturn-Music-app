import { useContext, useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { LogOut, ChevronDown, Mic2 } from 'lucide-react';
import { AuthContext } from '../context/AuthContext';

export default function UserProfile() {
  const { user, logout } = useContext(AuthContext);
  const [open, toggle] = useState(false);
  const ref = useRef();
  useEffect(() => {
    function dismiss(e) {
      if (e.key === 'Escape' || (e.type === 'pointerdown' && !ref.current?.contains(e.target))) toggle(false);
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', dismiss);
    };
  }, []);
  return <div className="profile" ref={ref}>
    <button className="profile-button" aria-label="Account menu" aria-expanded={open} onClick={() => toggle(!open)}>
      <span>{user.username[0].toUpperCase()}</span><ChevronDown size={16} />
    </button>
    {open && <div className="profile-menu">
      <strong>{user.username}</strong><small>{user.email}</small>
      <span className="eyebrow">{user.role === 'user' ? 'Listener' : user.role}</span>
      <div className="action-list">
        <Link onClick={() => toggle(false)} to="/studio"><Mic2 />Artist Studio</Link>
        <button onClick={() => logout().catch(() => {})}><LogOut />Log out</button>
      </div>
    </div>}
  </div>;
}
