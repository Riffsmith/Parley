import type { ReactNode } from "react";
import { Network } from "lucide-react";

export function AuthLayout({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col bg-surface-app">
      <header className="flex h-14 items-center px-6">
        <div className="mx-auto flex w-full max-w-[880px] items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-control bg-accent-soft text-accent">
            <Network className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="text-section font-semibold tracking-tight text-text-primary">
            Parley
          </span>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 pb-16 pt-4">
        <div className="w-full max-w-[400px]">
          <div className="mb-6">
            <h1 className="text-page text-text-primary">{title}</h1>
            <p className="mt-2 text-body text-text-secondary">{subtitle}</p>
          </div>
          <section className="parley-card" aria-label={title}>
            {children}
          </section>
          <div className="mt-6 text-center text-body text-text-secondary">
            {footer}
          </div>
        </div>
      </main>
    </div>
  );
}
