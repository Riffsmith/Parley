import { Loader2 } from "lucide-react";

export function SessionLoading({ label }: { label: string }) {
  return (
    <div className="flex min-h-screen flex-col bg-surface-app">
      <header className="flex h-14 items-center border-b border-border-subtle bg-surface-panel px-6">
        <span className="text-section font-semibold text-text-primary">
          Parley
        </span>
      </header>
      <main
        className="flex flex-1 flex-col items-center justify-center gap-3 px-6"
        role="status"
        aria-live="polite"
      >
        <Loader2
          className="h-5 w-5 animate-spin text-accent"
          aria-hidden="true"
        />
        <p className="text-body text-text-secondary">{label}</p>
      </main>
    </div>
  );
}
