import type { ReactNode } from "react";

const headingId = "auth-title";

function AuthNodeMotif() {
  return (
    <svg
      viewBox="0 0 52 36"
      className="h-8 w-11 shrink-0 text-accent"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M14 18h7M31 14l7-8M31 22l7 8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        opacity="0.55"
      />
      <rect
        x="2"
        y="11"
        width="12"
        height="14"
        rx="3"
        className="fill-surface-panel"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <rect
        x="21"
        y="11"
        width="12"
        height="14"
        rx="3"
        className="fill-accent-soft"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <rect
        x="38"
        y="2"
        width="10"
        height="10"
        rx="2.5"
        className="fill-surface-panel"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <rect
        x="38"
        y="24"
        width="10"
        height="10"
        rx="2.5"
        className="fill-surface-panel"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}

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
    <main className="flex min-h-dvh items-center justify-center bg-surface-app px-4 py-8 sm:px-6 sm:py-12">
      <section
        aria-labelledby={headingId}
        className="parley-card min-w-0 p-6 sm:p-8"
      >
        <header className="mb-7 flex items-center gap-2.5">
          <AuthNodeMotif />
          <span className="text-section font-semibold tracking-tight text-text-primary">
            Parley
          </span>
        </header>

        <div className="mb-6">
          <h1 id={headingId} className="text-page text-text-primary">
            {title}
          </h1>
          <p className="mt-2 break-words text-body text-text-secondary">
            {subtitle}
          </p>
        </div>

        {children}

        <div className="mt-6 break-words border-t border-border-subtle pt-5 text-center text-body text-text-secondary">
          {footer}
        </div>
      </section>
    </main>
  );
}
