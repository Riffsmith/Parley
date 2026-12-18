import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";

export type RoutePath =
  "/" | "/login" | "/register" | "/workspaces" | `/workspaces/${string}`;

export type RouteMatch =
  | { kind: "root"; path: "/" }
  | { kind: "login"; path: "/login" }
  | { kind: "register"; path: "/register" }
  | { kind: "workspaces"; path: "/workspaces" }
  | { kind: "workspace"; path: RoutePath; workspaceId: string }
  | {
      kind: "diagram";
      path: RoutePath;
      workspaceId: string;
      diagramId: string;
    }
  | { kind: "not-found"; path: string };

export type NavigationOptions = {
  replace?: boolean | undefined;
  query?: Record<string, string> | undefined;
};

type RouterLocation = {
  pathname: string;
  search: string;
};

/**
 * A scoped history-exit guard. Returning false vetoes a popstate navigation
 * before route state changes, so the current page can ask for confirmation
 * without unmounting. It is not consulted for push/replace navigation.
 */
export type NavigationGuard = (nextPathname: string) => boolean;

type RouterContextValue = {
  route: RouteMatch;
  location: RouterLocation;
  navigate: (to: RoutePath, options?: NavigationOptions) => void;
  setNavigationGuard: (guard: NavigationGuard | null) => void;
};

const RouterContext = createContext<RouterContextValue | null>(null);

function normalizePathname(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith("/")) {
    return pathname.slice(0, -1);
  }
  return pathname || "/";
}

function safeDecodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/** Pure structural route matcher used by the provider and focused tests. */
export function matchRoute(pathname: string): RouteMatch {
  const normalized = normalizePathname(pathname);
  if (normalized === "/") {
    return { kind: "root", path: "/" };
  }
  if (normalized === "/login") {
    return { kind: "login", path: "/login" };
  }
  if (normalized === "/register") {
    return { kind: "register", path: "/register" };
  }
  if (normalized === "/workspaces") {
    return { kind: "workspaces", path: "/workspaces" };
  }
  if (normalized.startsWith("/workspaces/")) {
    const rawSegments = normalized.slice("/workspaces/".length).split("/");
    if (rawSegments.length === 1) {
      const workspaceId = decodeIdSegment(rawSegments[0] ?? "");
      if (workspaceId === null) {
        return { kind: "not-found", path: normalized };
      }
      return {
        kind: "workspace",
        path: `/workspaces/${rawSegments[0]}`,
        workspaceId,
      };
    }
    if (
      rawSegments.length === 3 &&
      rawSegments[1] === "diagrams" &&
      rawSegments[2] !== ""
    ) {
      const workspaceId = decodeIdSegment(rawSegments[0] ?? "");
      const diagramId = decodeIdSegment(rawSegments[2] ?? "");
      if (workspaceId !== null && diagramId !== null) {
        return {
          kind: "diagram",
          path: `/workspaces/${rawSegments[0]}/diagrams/${rawSegments[2]}`,
          workspaceId,
          diagramId,
        };
      }
    }
    return { kind: "not-found", path: normalized };
  }
  return { kind: "not-found", path: normalized };
}

function decodeIdSegment(rawSegment: string): string | null {
  const decoded = safeDecodeSegment(rawSegment);
  if (
    decoded === null ||
    decoded.length === 0 ||
    decoded.includes("/") ||
    decoded.includes("\\")
  ) {
    return null;
  }
  return decoded;
}

function isProtectedRoute(
  route: RouteMatch,
): route is Extract<
  RouteMatch,
  { kind: "workspaces" | "workspace" | "diagram" }
> {
  return (
    route.kind === "workspaces" ||
    route.kind === "workspace" ||
    route.kind === "diagram"
  );
}

/**
 * Return paths are deliberately restricted to known internal protected routes.
 * This prevents an attacker-supplied login URL from becoming an open redirect.
 */
export function getSafeReturnPath(search: string): RoutePath | null {
  const candidate = new URLSearchParams(search).get("returnTo");
  if (
    candidate === null ||
    !candidate.startsWith("/") ||
    candidate.startsWith("//") ||
    candidate.includes("\\") ||
    candidate.includes("?") ||
    candidate.includes("#")
  ) {
    return null;
  }
  const route = matchRoute(candidate);
  return isProtectedRoute(route) ? route.path : null;
}

function buildLocation(
  pathname: RoutePath,
  query?: Record<string, string>,
): RouterLocation {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    params.set(key, value);
  }
  const serialized = params.toString();
  return {
    pathname,
    search: serialized ? `?${serialized}` : "",
  };
}

function readLocation(): RouterLocation {
  return {
    pathname: window.location.pathname,
    search: window.location.search,
  };
}

/** Minimal History API router for Parley's dependency-free application shell. */
export function RouterProvider({ children }: { children: ReactNode }) {
  const [location, setLocation] = useState<RouterLocation>(() =>
    readLocation(),
  );
  const locationRef = useRef(location);
  const navigationGuardRef = useRef<NavigationGuard | null>(null);
  locationRef.current = location;

  useEffect(() => {
    const onPopState = () => {
      const next = readLocation();
      const guard = navigationGuardRef.current;
      if (guard && !guard(next.pathname)) {
        // Restore the URL of the route that is still mounted. The next
        // popstate is not fired by pushState, so the guard stays in control
        // until the user confirms or cancels.
        window.history.pushState(
          null,
          "",
          `${locationRef.current.pathname}${locationRef.current.search}`,
        );
        return;
      }
      setLocation(next);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const setNavigationGuard = useCallback((guard: NavigationGuard | null) => {
    navigationGuardRef.current = guard;
  }, []);

  const navigate = useCallback((to: RoutePath, options?: NavigationOptions) => {
    const next = buildLocation(to, options?.query);
    const nextUrl = `${next.pathname}${next.search}`;
    const currentUrl = `${window.location.pathname}${window.location.search}`;
    if (currentUrl !== nextUrl) {
      if (options?.replace) {
        window.history.replaceState(null, "", nextUrl);
      } else {
        window.history.pushState(null, "", nextUrl);
      }
    }
    setLocation(next);
  }, []);

  const route = useMemo(
    () => matchRoute(location.pathname),
    [location.pathname],
  );
  const value = useMemo<RouterContextValue>(
    () => ({ route, location, navigate, setNavigationGuard }),
    [route, location, navigate, setNavigationGuard],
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
  query,
  "aria-current": ariaCurrent,
}: {
  to: RoutePath;
  children: ReactNode;
  className?: string | undefined;
  query?: Record<string, string> | undefined;
  "aria-current"?: "page" | undefined;
}) {
  const { navigate } = useRouter();
  const location = buildLocation(to, query);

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
    navigate(to, { query });
  }

  return (
    <a
      href={`${location.pathname}${location.search}`}
      onClick={handleClick}
      className={className}
      aria-current={ariaCurrent}
    >
      {children}
    </a>
  );
}
