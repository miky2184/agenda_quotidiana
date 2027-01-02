import { useMemo, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router';
import { ArrowDownUp, ArrowRight, AtSign, BookmarkCheck, FolderOpen, Hash, MapPin, Printer, Search } from 'lucide-react';
import { PageShell } from '../components/PageShell';
import { BlockView } from '../components/BlockView';
import { useCachedApi } from '../lib/cache';
import type { PageQuote } from '../lib/types';
import { normalizeToken } from '../lib/tags';
import { useTagPrefs } from '../lib/tagPrefs';
import { printStore } from '../lib/printStore';
import { parseISODate, weekdayName } from '../lib/dates';
import { mergeDossier, prettyUrl, type DossierLink } from '../lib/links';
import { FormattedText } from '../components/InlineFormat';

interface IndexItem {
  name: string;
  pages: number;
  /** Link salvati con il tag nella nota (solo per i #tag). */
  links?: number;
  last: string;
}

/** "3 giorni · 2 link · 4 gennaio" */
function indexCount(i: IndexItem): string {
  const parts = [];
  if (i.pages) parts.push(`${i.pages} ${i.pages === 1 ? 'giorno' : 'giorni'}`);
  if (i.links) parts.push(`${i.links} link`);
  return parts.join(' · ');
}

const fmtDay = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long' });
const fmtFull = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
const full = (iso: string) => fmtFull.format(parseISODate(iso)!);

/** Indice del Dossier: tutti i #tag e le @persone, filtrabili. */
export function DossierIndexPage() {
  const { data, error } = useCachedApi<{ tags: IndexItem[]; mentions: IndexItem[] }>('/api/dossier');
  const [q, setQ] = useState('');
  const { todo } = useTagPrefs();

  const term = normalizeToken(q.replace(/^[#@]/, ''));
  // I tag delle attività (#todo, #dafare…) non sono argomenti: fuori dall'indice.
  const filter = (list: IndexItem[]) => list.filter((i) => i.name.includes(term) && !todo.includes(i.name));

  return (
    <PageShell title="Dossier">
      <p className="font-body italic text-ink-soft mb-4">
        Il fascicolo di ogni <span className="tag-chip">#tag</span> e di ogni <span className="mention-chip">@persona</span>, su tutti gli anni.
      </p>
      <Link to="/places" className="sheet px-5 py-3 mb-4 flex items-center gap-2 text-sm hover:ring-2 hover:ring-accent/30 transition">
        <MapPin size={16} className="text-accent" aria-hidden />
        <span className="flex-1">Luoghi: i posti segnati negli appunti e i giorni in cui ci sei stato</span>
        <ArrowRight size={15} className="text-ink-soft" aria-hidden />
      </Link>
      <div className="relative mb-5">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-soft" aria-hidden />
        <input className="field w-full !pl-9" placeholder="Cerca un tag o una persona…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filtra" />
      </div>
      {error && <p className="text-danger text-sm">{error}</p>}
      {data && !data.tags.length && !data.mentions.length && (
        <div className="sheet p-10 text-center">
          <FolderOpen className="mx-auto text-accent" aria-hidden />
          <p className="mt-3 font-body italic text-ink-soft">Ancora nessun fascicolo: scrivi un #tag o una @persona negli appunti.</p>
        </div>
      )}
      {data && (data.tags.length > 0 || data.mentions.length > 0) && (
        <div className="grid sm:grid-cols-2 gap-4">
          <IndexColumn title="Tag" icon={<Hash size={15} />} kind="tag" items={filter(data.tags)} />
          <IndexColumn title="Persone" icon={<AtSign size={15} />} kind="mention" items={filter(data.mentions)} />
        </div>
      )}
    </PageShell>
  );
}

function IndexColumn({ title, icon, kind, items }: { title: string; icon: React.ReactNode; kind: 'tag' | 'mention'; items: IndexItem[] }) {
  return (
    <section className="sheet px-5 py-4">
      <h2 className="section-label flex items-center gap-1.5 mb-2">{icon}{title}</h2>
      {items.length === 0 ? (
        <p className="text-sm italic text-ink-soft">Nessun risultato.</p>
      ) : (
        <ul className="divide-y divide-rule/70">
          {items.map((i) => (
            <li key={i.name}>
              <Link to={`/dossier/${kind}/${encodeURIComponent(i.name)}`} className="flex items-baseline gap-2 py-1.5 group">
                <span className={kind === 'tag' ? 'tag-chip' : 'mention-chip'}>{kind === 'tag' ? '#' : '@'}{i.name}</span>
                <span className="ml-auto text-xs text-ink-soft tabular-nums">
                  {indexCount(i)} · {fmtDay.format(parseISODate(i.last)!)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Link salvato nel fascicolo: si apre nel browser; sotto, la nota con i tag. */
function LinkRow({ link }: { link: DossierLink }) {
  return (
    <div className="flex items-start gap-2 rounded-lg bg-accent/5 px-2.5 py-1.5 -mx-1">
      <BookmarkCheck size={15} className="mt-[3px] shrink-0 text-accent" aria-label="Link salvato" />
      <div className="min-w-0">
        <a href={link.url} target="_blank" rel="noopener noreferrer" className="font-body text-ink hover:text-accent break-words">
          {link.title || prettyUrl(link.url)}
        </a>
        <span className="block text-[11px] text-ink-soft break-words">
          {link.siteName || prettyUrl(link.url, 40).split('/')[0]}
          {link.note && <> · <span className="italic"><FormattedText text={link.note} /></span></>}
        </span>
      </div>
    </div>
  );
}

/** Fascicolo cronologico di un #tag o di una @persona: solo i paragrafi pertinenti. */
export function DossierPage() {
  const { kind = '', name = '' } = useParams();
  const valid = kind === 'tag' || kind === 'mention';
  const { data, error } = useCachedApi<{ entries: PageQuote[]; links?: DossierLink[]; truncated: boolean }>(
    valid ? `/api/dossier/${kind}/${encodeURIComponent(normalizeToken(name))}` : null,
  );
  const [newestFirst, setNewestFirst] = useState(() => localStorage.getItem('agenda:dossier-order') === 'desc');

  // Paragrafi degli appunti e link salvati con il tag, insieme per giorno.
  const days = useMemo(() => (data ? mergeDossier(data.entries, data.links) : []), [data]);
  const entries = useMemo(() => (newestFirst ? [...days].reverse() : days), [days, newestFirst]);
  if (!valid) return <Navigate to="/dossier" replace />;

  const sigil = kind === 'tag' ? '#' : '@';
  const highlight = `${kind}:${normalizeToken(name)}`;
  const paragraphs = data?.entries.reduce((n, e) => n + e.blocks.length, 0) ?? 0;
  const linkCount = data?.links?.length ?? 0;
  let lastYear: string | null = null;

  const toggleOrder = () =>
    setNewestFirst((v) => {
      localStorage.setItem('agenda:dossier-order', v ? 'asc' : 'desc');
      return !v;
    });

  return (
    <PageShell title={<span className="no-print">Dossier</span>} back="/dossier">
      <div className="sheet px-6 sm:px-9 py-7">
        <div className="ribbon no-print" aria-hidden />
        <p className="section-label">{kind === 'tag' ? 'Fascicolo del tag' : 'Fascicolo della persona'}</p>
        <h1 className={`mt-1 font-display text-4xl ${kind === 'tag' ? 'text-accent' : 'text-ink'}`}>
          {sigil}
          {normalizeToken(name)}
        </h1>
        {days.length > 0 && (
          <p className="mt-2 text-sm text-ink-soft">
            {days.length} {days.length === 1 ? 'giorno' : 'giorni'}
            {paragraphs > 0 && ` · ${paragraphs} ${paragraphs === 1 ? 'paragrafo' : 'paragrafi'}`}
            {linkCount > 0 && ` · ${linkCount} link`} · dal {full(days[0]!.date)} al {full(days[days.length - 1]!.date)}
          </p>
        )}
        <div className="mt-4 flex gap-2 no-print">
          <button className="btn-ghost text-sm flex items-center gap-1.5 -ml-2" onClick={toggleOrder}>
            <ArrowDownUp size={15} /> {newestFirst ? 'Dal più recente' : 'Dal più vecchio'}
          </button>
          <button className="btn-ghost text-sm flex items-center gap-1.5" onClick={() => printStore.open({ scope: 'dossier', dossier: { kind: kind as 'tag' | 'mention', name: normalizeToken(name) } })} disabled={!days.length}>
            <Printer size={15} /> Stampa Dossier
          </button>
        </div>

        <div className="editorial-rule my-6"><span className="text-[8px]">◆</span></div>

        {error && <p className="text-danger text-sm">{error}</p>}
        {!data && !error && <div className="h-4 w-2/3 rounded bg-rule/70 animate-pulse" />}
        {data && !days.length && <p className="font-body italic text-ink-soft">Nessun paragrafo cita {sigil}{normalizeToken(name)}.</p>}

        <div className="space-y-5">
          {entries.map((e) => {
            const year = e.date.slice(0, 4);
            const showYear = year !== lastYear;
            lastYear = year;
            const d = parseISODate(e.date)!;
            return (
              <div key={e.date} className="print-break-avoid">
                {showYear && <h2 className="font-display text-2xl text-accent/80 mb-3 mt-2">{year}</h2>}
                <article className="grid grid-cols-[5rem_1fr] sm:grid-cols-[8rem_1fr] gap-3">
                  <Link to={`/day/${e.date}`} className="text-right pt-0.5 group">
                    <span className="block font-display text-base sm:text-lg leading-tight text-ink group-hover:text-accent">{fmtDay.format(d)}</span>
                    <span className="block text-[11px] text-ink-soft capitalize">{weekdayName(d)}</span>
                  </Link>
                  <div className="border-l border-rule pl-4 space-y-1.5">
                    {e.entry?.blocks.map((b, i) => (
                      <BlockView key={b.blockId ?? i} block={b} highlight={highlight} />
                    ))}
                    {e.links.map((l) => (
                      <LinkRow key={l.id} link={l} />
                    ))}
                  </div>
                </article>
              </div>
            );
          })}
        </div>
        {data?.truncated && <p className="mt-6 text-xs text-ink-soft">Mostrati i primi 2000 giorni.</p>}
      </div>
    </PageShell>
  );
}
