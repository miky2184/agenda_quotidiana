import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Copy, KeyRound, Plus, Trash2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../auth/AuthContext';

interface ApiToken {
  id: string;
  name: string;
  hint: string;
  lastUsedAt: string | null;
  createdAt: string;
}

const fmt = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * Salva link da iPhone: un codice personale e il Comando rapido «Salva nell'Agenda» nel menu
 * Condividi. Il codice può solo aggiungere link a Da leggere e si vede una volta sola.
 */
export function SharePanel() {
  const { user } = useAuth();
  const [tokens, setTokens] = useState<ApiToken[] | null>(null);
  const [name, setName] = useState(`iPhone di ${user?.displayName ?? ''}`.trim());
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    api<{ tokens: ApiToken[] }>('/api/tokens').then((r) => setTokens(r.tokens)).catch((e) => setError((e as Error).message));
  }, []);
  // Arrivo da "Da leggere → Come si attiva": porta la sezione in vista.
  useEffect(() => {
    if (location.hash === '#salva-da-iphone') ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ token: ApiToken; secret: string }>('/api/tokens', { body: { name } });
      setTokens((t) => [r.token, ...(t ?? [])]);
      setSecret(r.secret);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Operazione non riuscita');
    } finally {
      setBusy(false);
    }
  }

  async function revoke(t: ApiToken) {
    if (!window.confirm(`Eliminare il codice «${t.name}»? Il Comando rapido che lo usa smetterà di funzionare.`)) return;
    try {
      await api(`/api/tokens/${t.id}`, { method: 'DELETE' });
      setTokens((ts) => (ts ?? []).filter((x) => x.id !== t.id));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Operazione non riuscita');
    }
  }

  const endpoint = `${location.origin}/api/share`;
  const header = `Bearer ${secret ?? 'IL-TUO-CODICE'}`;

  return (
    <section ref={ref} id="salva-da-iphone" className="sheet p-6 scroll-mt-4">
      <h2 className="font-display text-lg text-accent">Salva link da iPhone</h2>
      <p className="text-sm text-ink-soft mt-1">
        Da Safari (o da qualsiasi app) tocchi <strong className="font-semibold text-ink">Condividi → Salva nell’Agenda</strong> e il link finisce in <em>Da leggere</em>, senza aprire l’app.
        Serve un Comando rapido, da creare una volta sola con un tuo codice personale: il codice può solo aggiungere link.
      </p>

      {tokens && tokens.length > 0 && (
        <ul className="mt-4 divide-y divide-rule">
          {tokens.map((t) => (
            <li key={t.id} className="flex items-center gap-3 py-2 text-sm">
              <KeyRound size={15} className="text-ink-soft shrink-0" aria-hidden />
              <span className="flex-1 min-w-0">
                <span className="block truncate">{t.name} <span className="font-mono text-ink-soft text-xs">…{t.hint}</span></span>
                <span className="block text-xs text-ink-soft">{t.lastUsedAt ? `usato il ${fmt.format(new Date(t.lastUsedAt))}` : 'mai usato'} · creato il {fmt.format(new Date(t.createdAt))}</span>
              </span>
              <button className="btn-ghost !p-1.5" onClick={() => void revoke(t)} title="Elimina codice" aria-label={`Elimina il codice ${t.name}`}>
                <Trash2 size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {secret ? (
        <div className="mt-4 rounded-lg border border-accent/40 bg-accent/5 p-3 text-sm">
          <p className="font-semibold text-ink">Il tuo codice: copialo adesso, non lo vedrai più.</p>
          <CopyField value={secret} label="Copia il codice" />
          <p className="mt-2 text-xs text-ink-soft">Segui i passi qui sotto: l’indirizzo e l’intestazione hanno già il codice dentro.</p>
        </div>
      ) : (
        <form
          className="mt-4 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <input
            className="field flex-1 min-w-40 py-1.5"
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            aria-label="Nome del codice"
            placeholder="Es. iPhone di Anna"
          />
          <button className="btn-primary flex items-center gap-1.5 py-2" disabled={!name.trim() || busy}>
            <Plus size={16} /> Crea un codice
          </button>
        </form>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}

      <details className="mt-5 group" open={!!secret}>
        <summary className="cursor-pointer text-sm font-semibold text-accent select-none">Come creare il Comando rapido</summary>
        <ol className="mt-3 space-y-3 text-sm list-decimal pl-5 marker:text-ink-soft">
          <Step>
            Apri l’app <strong>Comandi</strong>, tocca <strong>+</strong> in alto a destra e chiama il comando <strong>Salva nell’Agenda</strong>.
          </Step>
          <Step>
            Tocca <strong>ⓘ</strong> in basso e attiva <strong>Mostra nel foglio di condivisione</strong>. In cima al comando, dove dice «Ricevi … da Foglio di condivisione»,
            scegli <strong>URL</strong> e <strong>Testo</strong>.
          </Step>
          <Step>
            Aggiungi l’azione <strong>Ottieni contenuti dell’URL</strong> e come URL incolla:
            <CopyField value={endpoint} label="Copia l’indirizzo" />
          </Step>
          <Step>
            Tocca la freccia <strong>›</strong> dell’azione per vedere le opzioni:
            <ul className="mt-1 list-disc pl-5 space-y-1">
              <li><strong>Metodo</strong>: POST</li>
              <li>
                <strong>Intestazioni</strong>: aggiungi un’intestazione con chiave <code className="font-mono">Authorization</code> e valore:
                <CopyField value={header} label="Copia il valore" muted={!secret} />
                {!secret && <span className="block text-xs text-ink-soft">Al posto di IL-TUO-CODICE va il codice che crei qui sopra.</span>}
              </li>
              <li>
                <strong>Corpo richiesta</strong>: JSON; aggiungi un campo <em>Testo</em> con chiave <code className="font-mono">url</code> e come valore la variabile <strong>Input comando rapido</strong>.
              </li>
            </ul>
          </Step>
          <Step>
            <em>Facoltativo</em>, per scrivere una nota o un <span className="tag-chip">#tag</span> a ogni salvataggio: prima di «Ottieni contenuti dell’URL» aggiungi
            l’azione <strong>Chiedi input</strong> (testo, domanda «Nota?») e nel corpo della richiesta un secondo campo <em>Testo</em> con chiave{' '}
            <code className="font-mono">note</code> e come valore <strong>Input fornito</strong>. Con un #tag il link entra anche nel Dossier del tag e nella lista collegata.
          </Step>
          <Step>
            Aggiungi l’azione <strong>Mostra notifica</strong> e come testo scegli la variabile <strong>Contenuti dell’URL</strong>: ti dirà «Salvato nell’Agenda» con il titolo della pagina.
          </Step>
          <Step>
            Prova: in Safari tocca <strong>Condividi</strong> e scegli <strong>Salva nell’Agenda</strong>. Con <em>Modifica azioni</em>, in fondo al menu Condividi, puoi spostarlo tra i preferiti.
          </Step>
        </ol>
        <p className="mt-3 text-xs text-ink-soft">
          Ogni familiare usa il proprio codice: i link finiscono nell’agenda di chi possiede il codice. Il comando si può passare a un familiare (Condividi → Copia link iCloud):
          basta che sostituisca il codice con il suo. Se perdi il telefono, elimina il codice qui.
        </p>
      </details>

      <Bookmarklet />
    </section>
  );
}

function Step({ children }: { children: ReactNode }) {
  return <li className="pl-1 text-ink leading-relaxed">{children}</li>;
}

function CopyField({ value, label, muted }: { value: string; label: string; muted?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="mt-1.5 flex items-center gap-2 rounded-lg border border-rule bg-paper px-2.5 py-1.5">
      <code className={`flex-1 min-w-0 text-xs break-all font-mono ${muted ? 'text-ink-soft' : 'text-ink'}`}>{value}</code>
      <button
        type="button"
        className="btn-ghost !p-1 shrink-0"
        title={label}
        aria-label={label}
        onClick={() =>
          void navigator.clipboard?.writeText(value).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          })
        }
      >
        {copied ? <Check size={15} className="text-accent" /> : <Copy size={15} />}
      </button>
    </span>
  );
}

/** Sul computer: un segnalibro da trascinare nella barra dei preferiti. */
function Bookmarklet() {
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    // React non accetta href "javascript:": lo si imposta a mano.
    const code = `javascript:(()=>{window.open('${location.origin}/links?url='+encodeURIComponent(location.href)+'&title='+encodeURIComponent(document.title))})()`;
    ref.current?.setAttribute('href', code);
  }, []);
  return (
    <div className="mt-5 pt-4 border-t border-rule text-sm">
      <p className="font-semibold text-ink">Sul computer</p>
      <p className="text-ink-soft mt-0.5">
        Trascina questo pulsante nella barra dei preferiti del browser: toccandolo su una pagina, la apre in <em>Da leggere</em> pronta da salvare.
      </p>
      <a ref={ref} className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-accent px-3 py-1 text-xs font-semibold text-accent" onClick={(e) => e.preventDefault()} title="Trascinalo nella barra dei preferiti">
        + Agenda: da leggere
      </a>
    </div>
  );
}
