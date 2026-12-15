import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";

export type RoutePath = "/" | "/login" | "/register";

const KNOWN_PATHS: RoutePath[] = ["/", "/login", "/register"];

function normalizePath(pathname: string): RoutePath {
  return pathname === "/login" || pathname === "/register" ? pathname : "/";
}

type RouterContextValue = {
  path: RoutePath;
  navigate: (to: RoutePath, options?: { replace?: boolean }) => void;
};

const RouterContext = createContext<RouterContextValue | null>(null);

/**
 * Minimal History API router for the three S1 screens. Keeping it dependency
 * free is sufficient until the workspace routes arrive in S2.
 */
export function RouterProvider({ children }: { children: ReactNode }) {
  const [path, setPath] = useState<RoutePath>(() =>
    normalizePath(window.location.pathname),
  );

  useEffect(() => {
    const canonical = normalizePath(window.location.pathname);
    if (window.location.pathname !== canonical) {
      window.history.replaceState(null, "", canonical);
    }
    setPath(canonical);
    const onPopState = () => setPath(normalizePath(window.location.pathname));
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const navigate = useCallback(
    (to: RoutePath, options?: { replace?: boolean }) => {
      const target = KNOWN_PATHS.includes(to) ? to : "/";
      if (window.location.pathname !== target) {
        if (options?.replace) {
          window.history.replaceState(null, "", target);
        } else {
          window.history.pushState(null, "", target);
        }
      }
      setPath(target);
    },
    [],
  );

  const value = useMemo<RouterContextValue>(
    () => ({ path, navigate }),
    [path, navigate],
  );

  return (
    <RouterContext.Provider value={value}>{children}</RouterContext.Provider>
  );
}

export function useRouter(): RouterContextValue {
  const context = useContext(RouterContext);
  if (!context) {
    throw new Error("useRouter must be used within a RouterProvider");
  }
  return context;
}

export function Link({
  to,
  children,
  className,
}: {
  to: RoutePath;
  children: ReactNode;
  className?: string | undefined;
}) {
  const { navigate } = useRouter();
  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    navigate(to);
  }
  return (
    <a href={to} onClick={handleClick} className={className}>
      {children}
    </a>
  );
}
