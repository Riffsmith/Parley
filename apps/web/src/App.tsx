import { useEffect } from "react";
import { AuthProvider, useAuth } from "./auth/AuthContext.tsx";
import { SessionLoading } from "./components/SessionLoading.tsx";
import { LandingPage } from "./pages/LandingPage.tsx";
import { LoginPage } from "./pages/LoginPage.tsx";
import { RegisterPage } from "./pages/RegisterPage.tsx";
import { RouterProvider, useRouter, type RoutePath } from "./router.tsx";

function Redirect({ to }: { to: RoutePath }) {
  const { navigate } = useRouter();
  useEffect(() => {
    navigate(to, { replace: true });
  }, [navigate, to]);
  return <SessionLoading label="Redirecting…" />;
}

function AppRoutes() {
  const auth = useAuth();
  const { path } = useRouter();

  // Never render protected content before the initial server session check.
  if (auth.status === "loading") {
    return <SessionLoading label="Checking your session…" />;
  }

  if (auth.status === "anonymous") {
    if (path === "/register") {
      return <RegisterPage onRegister={auth.register} />;
    }
    if (path === "/login") {
      return (
        <LoginPage onLogin={auth.login} sessionError={auth.sessionError} />
      );
    }
    return <Redirect to="/login" />;
  }

  if (path === "/login" || path === "/register") {
    return <Redirect to="/" />;
  }
  if (!auth.user) {
    return <Redirect to="/login" />;
  }
  return <LandingPage user={auth.user} onLogout={auth.logout} />;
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
