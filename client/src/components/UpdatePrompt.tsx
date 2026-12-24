import { useRegisterSW } from 'virtual:pwa-register/react';
import { RefreshCw, X } from 'lucide-react';

/** Service worker: aggiornamento solo su conferma, così non si ricarica mai la pagina mentre si scrive. */
export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, reg) {
      // Controllo periodico degli aggiornamenti (la PWA resta aperta a lungo su iPad).
      if (reg) window.setInterval(() => void reg.update().catch(() => {}), 60 * 60 * 1000);
    },
  });
  if (!needRefresh) return null;
  return (
    <div className="update-toast" role="status">
      <span>Nuova versione disponibile</span>
      <button className="flex items-center gap-1.5 rounded-full bg-accent text-accent-ink px-3 py-1 font-semibold" onClick={() => void updateServiceWorker(true)}>
        <RefreshCw size={14} /> Aggiorna
      </button>
      <button className="p-1 opacity-70 hover:opacity-100" onClick={() => setNeedRefresh(false)} aria-label="Più tardi">
        <X size={15} />
      </button>
    </div>
  );
}
