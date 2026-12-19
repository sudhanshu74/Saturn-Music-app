import { createContext, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, saveSession } from '../utils/api';

export const AuthContext = createContext();

function storedUser() {
  try {
    return localStorage.getItem('saturn_token') ? JSON.parse(localStorage.getItem('saturn_user')) : null;
  } catch { return null; }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(storedUser);
  const navigate = useNavigate();
  useEffect(() => {
    const sync = () => setUser(storedUser());
    const onStorage = e => { if (e.key === 'saturn_token') sync(); };
    window.addEventListener('saturn-session', sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('saturn-session', sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  function login(session) {
    saveSession(session);
    navigate(session.user.role === 'artist' ? '/studio' : '/', { replace: true });
  }
  async function logout() {
    try { await api('/auth/logout', { method: 'POST' }); }
    finally { saveSession(null); navigate('/', { replace: true }); }
  }
  return <AuthContext.Provider value={{ user, login, logout }}>{children}</AuthContext.Provider>;
}
