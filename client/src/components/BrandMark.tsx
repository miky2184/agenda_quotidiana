/** Logo: icona dell'app + wordmark "AGENDA — QUOTIDIANA" in stile editoriale. */
export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex flex-col items-center text-center select-none">
      <img
        src="/icons/icon-192.png"
        alt=""
        width={compact ? 56 : 84}
        height={compact ? 56 : 84}
        className="rounded-[22%] shadow-md"
      />
      <h1 className={`font-display text-accent tracking-[0.08em] ${compact ? 'text-2xl mt-3' : 'text-4xl mt-5'}`}>
        AGENDA
      </h1>
      <div className="editorial-rule w-40 my-1.5">
        <span className="text-[8px] leading-none">◆</span>
      </div>
      <p className="font-ui text-[11px] tracking-[0.35em] text-accent/90">QUOTIDIANA</p>
    </div>
  );
}
