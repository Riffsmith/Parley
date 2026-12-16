# Frontend architecture

Use controlled React Flow nodes and edges with a mapping from the wire document. Keep viewport, drag preview and selection in local UI state. Track authoritative state separately from pending intents. Keep route guards for UX and enforce permission on the server. Read the [design module](../design/README.md).

## Application shell and routing (S2B)

The dependency-free History API router in `apps/web/src/router.tsx` matches `/`, `/login`, `/register`, `/workspaces` and `/workspaces/:workspaceId`. `/` redirects to `/workspaces`; unknown or unsupported nested paths render a not-found page. Anonymous protected navigation uses a sanitized internal `returnTo` query parameter, and browser back/forward continues to use `popstate`. No routing dependency is required.

`apps/web/src/App.tsx` keeps the initial server session check ahead of protected rendering. Authenticated workspace routes mount `apps/web/src/components/AppShell.tsx`, which owns the 56px account header, logout, 224px workspace shortcut rail and main content region. At narrower widths the rail moves above the content. This shell is reusable for dashboard and workspace pages; the future full-screen diagram editor may use a separate layout so its canvas is not constrained by the dashboard content column.

## State and API boundaries (S2B)

`apps/web/src/auth/AuthContext.tsx` remains the sole authentication state source. It also exposes an expected-user session-expiry transition used by protected API requests; login credential failures remain ordinary form errors. `apps/web/src/workspaces/WorkspaceContext.tsx` owns workspace list and detail requests separately from authentication and is keyed by authenticated user ID. Logout or account switching therefore destroys the previous account's workspace state. Request aborts, generation counters and expected-user checks prevent obsolete responses from updating state or expiring a newer session.

`apps/web/src/api/client.ts` is the shared browser fetch boundary for authentication and workspace requests. It uses relative same-origin URLs, `credentials: "same-origin"`, the sanitized API error envelope, expected success statuses and `unknown` response parsing. `apps/web/src/api/workspaces.ts` narrows workspace responses at runtime and implements only list, create and retrieve. Creation updates the provider before opening the new workspace; no manual reload is required.

The main register and compact sidebar both consume the provider's server-ordered list. `apps/web/src/components/WorkspaceRegister.tsx` presents only returned names, roles and update timestamps. `apps/web/src/components/CreateWorkspaceDialog.tsx` uses a native dialog and shared name limits. `apps/web/src/pages/WorkspaceDetailPage.tsx` is the temporary S2B destination; it does not fetch members or diagrams. S2C can extend that destination without changing the authentication or workspace-list boundary.
