/** Stampante barrata (lucide non la offre): segnala righe e attività escluse dalla stampa. */
export function PrinterOffIcon({ size = 12, className, label }: { size?: number; className?: string; label: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} role="img" aria-label="Non stampata">
      <title>{label}</title>
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <path d="M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6" />
      <rect x="6" y="14" width="12" height="8" rx="1" />
      <path d="m2 2 20 20" />
    </svg>
  );
}
