export function FullPageSpinner() {
  return (
    <div className="min-h-dvh grid place-items-center">
      <div className="h-8 w-8 rounded-full border-2 border-rule border-t-accent animate-spin" aria-label="Caricamento" />
    </div>
  );
}
