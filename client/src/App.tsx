import { createBrowserRouter, Navigate, Outlet, RouterProvider, useLocation } from 'react-router';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { ChangePasswordForm } from './components/ChangePasswordForm';
import { FullPageSpinner } from './components/FullPageSpinner';
import { AuthPage } from './pages/AuthPage';
import { DayPage } from './pages/DayPage';
import { SettingsProvider } from './settings/SettingsContext';
import { flushPendingDrafts, prefetchPages } from './hooks/usePageDoc';
import { lazy, Suspense, useEffect } from 'react';
import { addDays, todayISO } from './lib/dates';
import { SearchModal, useSearchShortcut } from './components/SearchModal';
import { UpdatePrompt } from './components/UpdatePrompt';
import { PrintDialog, usePrintShortcut } from './components/PrintDialog';
import { drafts } from './lib/drafts';
import { syncNow } from './lib/syncNow';

// La pagina del giorno è nel bundle iniziale (si apre in meno di un secondo); il resto si carica al bisogno.
const WeekPage = lazy(() => import('./pages/WeekPage').then((m) => ({ default: m.WeekPage })));
const MonthPage = lazy(() => import('./pages/MonthPage').then((m) => ({ default: m.MonthPage })));
const TemplatesPage = lazy(() => import('./pages/TemplatesPage').then((m) => ({ default: m.TemplatesPage })));
const AdminPage = lazy(() => import('./pages/AdminPage').then((m) => ({ default: m.AdminPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const LibraryPage = lazy(() => import('./pages/LibraryPage').then((m) => ({ default: m.LibraryPage })));
const LibraryYearPage = lazy(() => import('./pages/LibraryYearPage').then((m) => ({ default: m.LibraryYearPage })));
const TodosPage = lazy(() => import('./pages/TodosPage').then((m) => ({ default: m.TodosPage })));
const ListsIndexPage = lazy(() => import('./pages/ListsPage').then((m) => ({ default: m.ListsIndexPage })));
const ListPage = lazy(() => import('./pages/ListsPage').then((m) => ({ default: m.ListPage })));
const LinksPage = lazy(() => import('./pages/LinksPage').then((m) => ({ default: m.LinksPage })));
const PlacesPage = lazy(() => import('./pages/PlacesPage').then((m) => ({ default: m.PlacesPage })));
const PlacePage = lazy(() => import('./pages/PlacesPage').then((m) => ({ default: m.PlacePage })));
const DossierIndexPage = lazy(() => import('./pages/DossierPage').then((m) => ({ default: m.DossierIndexPage })));
const DossierPage = lazy(() => import('./pages/DossierPage').then((m) => ({ default: m.DossierPage })));
const PrintDaysPage = lazy(() => import('./pages/PrintPage').then((m) => ({ default: m.PrintDaysPage })));
const PrintDossierPage = lazy(() => import('./pages/PrintPage').then((m) => ({ default: m.PrintDossierPage })));

function RequireAuth() {
  const { user, loading, needsSetup } = useAuth();
  const location = useLocation();
  if (loading) return <FullPageSpinner />;
  if (!user) return <Navigate to={needsSetup ? '/setup' : '/login'} replace state={{ from: location.pathname }} />;
  if (user.mustChangePassword) return <NewPasswordPage />;
  return <PendingDraftsSync userId={user.id} />;
}

/** Password provvisoria (reset dell'amministratore): prima di tutto se ne sceglie una nuova. */
function NewPasswordPage() {
  const { user, passwordChanged, logout } = useAuth();
  return (
    <div className="min-h-dvh flex items-center justify-center p-4">
      <main className="sheet w-full max-w-sm p-6 space-y-4">
        <h1 className="font-display text-2xl text-accent">Scegli una nuova password</h1>
        <p className="text-sm text-ink-soft">
          Ciao {user?.displayName}: stai usando la password provvisoria che ti ha dato l’amministratore. Scegline una tua per entrare nell’agenda.
        </p>
        <ChangePasswordForm onDone={passwordChanged} currentLabel="Password provvisoria" submitLabel="Salva ed entra" />
        <button className="btn-ghost text-sm" onClick={() => void logout()}>Esci</button>
      </main>
    </div>
  );
}

/**
 * All'avvio e al ritorno online svuota la coda di sincronizzazione (pagine scritte offline)
 * e precarica i giorni vicini a oggi, così restano leggibili senza rete.
 */
function PendingDraftsSync({ userId }: { userId: string }) {
  useSearchShortcut();
  usePrintShortcut();
  useEffect(() => {
    const sync = async () => {
      await flushPendingDrafts();
      const today = todayISO();
      await prefetchPages([-3, -2, -1, 1].map((n) => addDays(today, n)));
    };
    void sync();
    window.addEventListener('online', sync);
    // Tasto sync: anche le pagine scritte offline su altri giorni partono subito.
    const offSync = syncNow.register(() => flushPendingDrafts());
    // Server irraggiungibile ma rete presente (es. NUC riavviato): niente evento "online", si riprova da soli.
    const retry = window.setInterval(async () => {
      if ((await drafts.count()) > 0) void flushPendingDrafts();
    }, 15_000);
    return () => {
      window.removeEventListener('online', sync);
      window.clearInterval(retry);
      offSync();
    };
  }, [userId]);
  return (
    <>
      <Suspense fallback={<FullPageSpinner />}>
        <Outlet />
      </Suspense>
      <SearchModal />
      <PrintDialog />
    </>
  );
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
      { path: '/week/:date', element: <WeekPage /> },
      { path: '/week', element: <WeekPage /> },
      { path: '/month/:ym', element: <MonthPage /> },
      { path: '/month', element: <MonthPage /> },
      { path: '/settings', element: <SettingsPage /> },
      { path: '/admin', element: <AdminPage /> },
      { path: '/templates', element: <TemplatesPage /> },
      { path: '/templates/:id', element: <TemplatesPage /> },
      { path: '/library', element: <LibraryPage /> },
      { path: '/library/:year', element: <LibraryYearPage /> },
      { path: '/todos', element: <TodosPage /> },
      { path: '/lists', element: <ListsIndexPage /> },
      { path: '/lists/:id', element: <ListPage /> },
      { path: '/links', element: <LinksPage /> },
      { path: '/places', element: <PlacesPage /> },
      { path: '/places/:id', element: <PlacePage /> },
      { path: '/dossier', element: <DossierIndexPage /> },
      { path: '/dossier/:kind/:name', element: <DossierPage /> },
      { path: '/print', element: <PrintDaysPage /> },
      { path: '/print/dossier/:kind/:name', element: <PrintDossierPage /> },
      { path: '*', element: <TodayRedirect /> },
    ],
  },
]);

export function App() {
  return (
    <AuthProvider>
      <SettingsProvider>
        <RouterProvider router={router} />
        <UpdatePrompt />
      </SettingsProvider>
    </AuthProvider>
  );
}
