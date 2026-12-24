import { Link } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { todayISO } from '../lib/dates';

/** Segnaposto per le sezioni delle fasi successive (Libreria, To-Do, Dossier). */
export function ComingSoonPage({ title, phase, description }: { title: string; phase: number; description: string }) {
  return (
    <div className="min-h-dvh">
      <header className="flex items-center gap-2 px-3 sm:px-5 h-14">
        <Link to={`/day/${todayISO()}`} className="btn-ghost" aria-label="Torna a oggi"><ArrowLeft size={20} /></Link>
        <h1 className="font-display text-xl">{title}</h1>
      </header>
      <main className="max-w-xl mx-auto px-4">
        <div className="sheet p-10 text-center">
          <div className="ribbon" aria-hidden />
          <p className="text-[11px] uppercase tracking-[0.3em] text-accent">In arrivo · Fase {phase}</p>
          <p className="mt-4 font-body italic text-ink-soft">{description}</p>
        </div>
      </main>
    </div>
  );
}
