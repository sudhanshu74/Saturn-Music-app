import { useEffect, useRef } from 'react';
import { Routes, Route, useLocation } from 'react-router-dom';
import { motion, MotionConfig } from 'motion/react';
import Header from './components/Header';
import Sidebar from './components/Sidebar';
import MainContent from './components/MainContent';
import Player from './components/Player';
import Dialogs from './components/Dialogs';
import Studio from './pages/Studio';
import Auth from './pages/auth';
import { LibraryProvider, useLibrary } from './context/LibraryContext';

function Layout() {
  const { modal, menu, setMenu } = useLibrary();
  const location = useLocation();
  const main = useRef();
  useEffect(() => {
    setMenu(false);
    main.current.scrollTop = 0;
  }, [location.pathname, location.search]);

  return <div className="shell">
    <Sidebar />
    <div className="workspace" inert={menu ? '' : undefined}>
      <Header />
      <main ref={main}>
        <motion.div className="page" key={location.pathname}
          initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .33, ease: 'easeOut' }}>
          <Routes>
            <Route path="/studio" element={<Studio />} />
            <Route path="*" element={<MainContent />} />
          </Routes>
        </motion.div>
      </main>
    </div>
    <Player />
    {modal && <Dialogs key={modal.type} />}
  </div>;
}

export default function App() {
  return <MotionConfig reducedMotion="user">
    <LibraryProvider>
      <Routes>
        <Route path="/auth" element={<Auth />} />
        <Route path="/*" element={<Layout />} />
      </Routes>
    </LibraryProvider>
  </MotionConfig>;
}
