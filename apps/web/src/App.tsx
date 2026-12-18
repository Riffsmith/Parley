import { useEffect } from "react";
import { AuthProvider, useAuth } from "./auth/AuthContext.tsx";
import { SessionLoading } from "./components/SessionLoading.tsx";
import { AppShell } from "./components/AppShell.tsx";
import { usesEditorWorkspaceNavigation } from "./components/navigation.ts";
import { LoginPage } from "./pages/LoginPage.tsx";
import { NotFoundPage } from "./pages/NotFoundPage.tsx";
import { RegisterPage } from "./pages/RegisterPage.tsx";
import { DiagramEditorPage } from "./pages/DiagramEditorPage.tsx";
import { WorkspaceDetailPage } from "./pages/WorkspaceDetailPage.tsx";
import { WorkspacesPage } from "./pages/WorkspacesPage.tsx";
import {
  getSafeReturnPath,
  RouterProvider,
  useRouter,
  type NavigationOptions,
  type RoutePath,
} from "./router.tsx";
import { WorkspaceProvider } from "./workspaces/WorkspaceContext.tsx";

function Redirect({
  to,
  query,
  replace = true,
}: {
  to: RoutePath;
  query?: Record<string, string> | undefined;
  replace?: boolean | undefined;
}) {
  const { navigate } = useRouter();
  useEffect(() => {
    const options: NavigationOptions = { replace };
    if (query) {
      options.query = query;
    }
    navigate(to, options);
  }, [navigate, query, replace, to]);
  return <SessionLoading label="Redirecting…" />;
}

function ProtectedApplication() {
  const auth = useAuth();
  const { route } = useRouter();

  if (!auth.user) {
    return null;
  }

  return (
    <WorkspaceProvider
      key={auth.user.id}
      userId={auth.user.id}
      onSessionExpired={auth.expireSession}
    >
      <AppShell
        user={auth.user}
        onLogout={auth.logout}
        wide={route.kind === "diagram"}
        showWorkspaceRail={!usesEditorWorkspaceNavigation(route.kind)}
      >
        {route.kind === "workspaces" ? <WorkspacesPage /> : null}
        {/* Key by route ids so a workspace or diagram change always mounts a
            fresh page instead of reusing stale section state. */}
        {route.kind === "workspace" ? (
          <WorkspaceDetailPage
            key={route.workspaceId}
            workspaceId={route.workspaceId}
          />
        ) : null}
        {route.kind === "diagram" ? (
          <DiagramEditorPage
            key={`${route.workspaceId}/${route.diagramId}`}
            workspaceId={route.workspaceId}
            diagramId={route.diagramId}
          />
        ) : null}
      </AppShell>
    </WorkspaceProvider>
  );
}

function AppRoutes() {
  const auth = useAuth();
  const { route, location } = useRouter();
  const safeReturnPath = getSafeReturnPath(location.search);

  // Never render protected content before the initial server session check.
  if (auth.status === "loading") {
    return <SessionLoading label="Checking your session…" />;
  }

  if (auth.status === "anonymous") {
    if (route.kind === "login") {
      return (
        <LoginPage onLogin={auth.login} sessionError={auth.sessionError} />
      );
    }
    if (route.kind === "register") {
      return <RegisterPage onRegister={auth.register} />;
    }
    if (route.kind === "not-found") {
      return <NotFoundPage authenticated={false} />;
    }

    const returnTo =
      route.kind === "workspace" || route.kind === "diagram"
        ? route.path
        : route.kind === "workspaces"
          ? "/workspaces"
          : "/workspaces";
    const query =
      auth.sessionEndReason === "logged-out" ? undefined : { returnTo };
    return <Redirect to="/login" query={query} />;
  }

  if (route.kind === "login" || route.kind === "register") {
    return <Redirect to={safeReturnPath ?? "/workspaces"} />;
  }
  if (route.kind === "root") {
    return <Redirect to="/workspaces" />;
  }
  if (route.kind === "not-found") {
    return <NotFoundPage authenticated />;
  }
  if (!auth.user) {
    return <Redirect to="/login" />;
  }
  return <ProtectedApplication />;
}

export function App() {
  return (
    <RouterProvider>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </RouterProvider>
  );
}
