import { createBrowserRouter, Navigate, Outlet, RouterProvider, useLocation } from 'react-router';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { FullPageSpinner } from './components/FullPageSpinner';
import { AuthPage } from './pages/AuthPage';
import { DayPage } from './pages/DayPage';
import { SettingsPage } from './pages/SettingsPage';
import { ComingSoonPage } from './pages/ComingSoonPage';
import { SettingsProvider } from './settings/SettingsContext';
import { flushPendingDrafts } from './hooks/usePageDoc';
import { useEffect } from 'react';
import { todayISO } from './lib/dates';

function RequireAuth() {
  const { user, loading, needsSetup } = useAuth();
  const location = useLocation();
  if (loading) return <FullPageSpinner />;
  if (!user) return <Navigate to={needsSetup ? '/setup' : '/login'} replace state={{ from: location.pathname }} />;
  return <PendingDraftsSync userId={user.id} />;
}

/** All'avvio e al ritorno online invia le bozze rimaste in sospeso (scritte offline). */
function PendingDraftsSync({ userId }: { userId: string }) {
  useEffect(() => {
    void flushPendingDrafts(userId);
    const on = () => void flushPendingDrafts(userId);
    window.addEventListener('online', on);
    return () => window.removeEventListener('online', on);
  }, [userId]);
  return <Outlet />;
}

function PublicOnly({ mode }: { mode: 'login' | 'setup' | 'register' }) {
  const { user, loading, needsSetup } = useAuth();
  const location = useLocation();
  if (loading) return <FullPageSpinner />;
  if (user) {
    const from = (location.state as { from?: string } | null)?.from;
    return <Navigate to={from && from.startsWith('/') ? from : `/day/${todayISO()}`} replace />;
  }
  if (needsSetup && mode !== 'setup') return <Navigate to="/setup" replace />;
  if (!needsSetup && mode === 'setup') return <Navigate to="/login" replace />;
  return <AuthPage mode={mode} />;
}

/** "/" apre sempre la pagina di Oggi, calcolata al momento della navigazione. */
function TodayRedirect() {
  return <Navigate to={`/day/${todayISO()}`} replace />;
}

const router = createBrowserRouter([
  { path: '/login', element: <PublicOnly mode="login" /> },
  { path: '/setup', element: <PublicOnly mode="setup" /> },
  { path: '/register', element: <PublicOnly mode="register" /> },
  {
    element: <RequireAuth />,
    children: [
      { path: '/', element: <TodayRedirect /> },
      { path: '/day/:date', element: <DayPage /> },
      { path: '/settings', element: <SettingsPage /> },
      { path: '/library', element: <ComingSoonPage title="Libreria" phase={3} description="I tuoi anni come volumi sullo scaffale, con copertina, statistiche e indice dei mesi." /> },
      { path: '/todos', element: <ComingSoonPage title="To-Do & Promemoria" phase={3} description="Tutte le attività aperte su tutta la storia, e i promemoria attivi (Fase 6)." /> },
      { path: '/dossier', element: <ComingSoonPage title="Dossier" phase={4} description="Il fascicolo cronologico di ogni #tag e @persona, su tutti gli anni." /> },
      { path: '*', element: <TodayRedirect /> },
    ],
  },
]);

export function App() {
  return (
    <AuthProvider>
      <SettingsProvider>
        <RouterProvider router={router} />
      </SettingsProvider>
    </AuthProvider>
  );
}
