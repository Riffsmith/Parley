import { Network } from "lucide-react";
import { Link } from "../router.tsx";

export function NotFoundPage({ authenticated }: { authenticated: boolean }) {
  return (
    <div className="min-h-screen bg-surface-app">
      <header className="flex h-14 items-center border-b border-border-subtle bg-surface-panel px-4 sm:px-6">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-control bg-accent-soft text-accent">
            <Network className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="text-section font-semibold text-text-primary">
            Parley
          </span>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[640px] px-4 py-12 sm:px-6">
        <h1 className="text-page text-text-primary">Page not found</h1>
        <p className="mt-2 text-body text-text-secondary">
          This Parley address does not match an available page.
        </p>
        <Link
          to={authenticated ? "/workspaces" : "/login"}
          className="parley-link mt-6 inline-block text-body"
        >
          {authenticated ? "Back to workspaces" : "Go to login"}
        </Link>
      </main>
    </div>
  );
}
