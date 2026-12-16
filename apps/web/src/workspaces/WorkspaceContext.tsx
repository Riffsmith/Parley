import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { WorkspaceSummary } from "@parley/shared";
import {
  createWorkspace as createWorkspaceRequest,
  getWorkspace as getWorkspaceRequest,
  listWorkspaces as listWorkspacesRequest,
} from "../api/workspaces.ts";
import type { ApiError, ApiResult } from "../api/client.ts";

export type WorkspaceListStatus = "loading" | "ready" | "error";

type WorkspaceState = {
  status: WorkspaceListStatus;
  workspaces: WorkspaceSummary[];
  error: ApiError | null;
};

type WorkspaceContextValue = {
  status: WorkspaceListStatus;
  workspaces: WorkspaceSummary[];
  error: ApiError | null;
  loadWorkspaces: () => Promise<void>;
  createWorkspace: (name: string) => Promise<ApiResult<WorkspaceSummary>>;
  getWorkspace: (
    workspaceId: string,
    signal?: AbortSignal,
  ) => Promise<ApiResult<WorkspaceSummary>>;
};

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

function cancelledResult(): ApiResult<never> {
  return {
    ok: false,
    error: {
      status: 0,
      code: "REQUEST_CANCELLED",
      message: "The request was cancelled.",
    },
  };
}

export function WorkspaceProvider({
  userId,
  onSessionExpired,
  children,
}: {
  userId: string;
  onSessionExpired: (expectedUserId: string) => void;
  children: ReactNode;
}) {
  const [state, setState] = useState<WorkspaceState>({
    status: "loading",
    workspaces: [],
    error: null,
  });
  const mountedRef = useRef(false);
  const currentUserIdRef = useRef(userId);
  const onSessionExpiredRef = useRef(onSessionExpired);
  const listGenerationRef = useRef(0);
  const detailGenerationRef = useRef(0);
  const createGenerationRef = useRef(0);
  const listAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const createAbortRef = useRef<AbortController | null>(null);

  currentUserIdRef.current = userId;
  onSessionExpiredRef.current = onSessionExpired;

  const loadWorkspaces = useCallback(async (): Promise<void> => {
    const generation = ++listGenerationRef.current;
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;

    setState((current) => ({
      status: "loading",
      workspaces: current.workspaces,
      error: null,
    }));

    const result = await listWorkspacesRequest(controller.signal);
    if (
      !mountedRef.current ||
      generation !== listGenerationRef.current ||
      currentUserIdRef.current !== userId
    ) {
      return;
    }

    if (!result.ok) {
      if (result.error.status === 401) {
        onSessionExpiredRef.current(userId);
      }
      setState((current) => ({
        status: "error",
        workspaces: current.workspaces,
        error: result.error,
      }));
      return;
    }

    setState({
      status: "ready",
      workspaces: result.data.workspaces,
      error: null,
    });
  }, [userId]);

  const createWorkspace = useCallback(
    async (name: string): Promise<ApiResult<WorkspaceSummary>> => {
      const generation = ++createGenerationRef.current;
      createAbortRef.current?.abort();
      const controller = new AbortController();
      createAbortRef.current = controller;

      const result = await createWorkspaceRequest({ name }, controller.signal);
      if (
        !mountedRef.current ||
        generation !== createGenerationRef.current ||
        currentUserIdRef.current !== userId
      ) {
        return cancelledResult();
      }

      if (!result.ok) {
        if (result.error.status === 401) {
          onSessionExpiredRef.current(userId);
        }
        return result;
      }

      // A list request started before this mutation must not later replace the
      // newly created workspace. The server list otherwise keeps its order.
      listGenerationRef.current += 1;
      listAbortRef.current?.abort();

      const created = result.data.workspace;
      setState((current) => ({
        status: "ready",
        workspaces: [
          created,
          ...current.workspaces.filter(
            (workspace) => workspace.id !== created.id,
          ),
        ],
        error: null,
      }));
      return { ok: true, data: created };
    },
    [userId],
  );

  const getWorkspace = useCallback(
    async (
      workspaceId: string,
      signal?: AbortSignal,
    ): Promise<ApiResult<WorkspaceSummary>> => {
      const generation = ++detailGenerationRef.current;
      detailAbortRef.current?.abort();
      const controller = new AbortController();
      detailAbortRef.current = controller;

      const abortFromCaller = () => controller.abort();
      if (signal?.aborted) {
        controller.abort();
      } else {
        signal?.addEventListener("abort", abortFromCaller, { once: true });
      }

      const result = await getWorkspaceRequest(workspaceId, controller.signal);
      signal?.removeEventListener("abort", abortFromCaller);
      if (
        !mountedRef.current ||
        generation !== detailGenerationRef.current ||
        currentUserIdRef.current !== userId
      ) {
        return cancelledResult();
      }

      if (!result.ok) {
        if (result.error.status === 401) {
          onSessionExpiredRef.current(userId);
        }
        return result;
      }
      return { ok: true, data: result.data.workspace };
    },
    [userId],
  );

  useEffect(() => {
    mountedRef.current = true;
    void loadWorkspaces();

    return () => {
      mountedRef.current = false;
      listGenerationRef.current += 1;
      detailGenerationRef.current += 1;
      createGenerationRef.current += 1;
      listAbortRef.current?.abort();
      detailAbortRef.current?.abort();
      createAbortRef.current?.abort();
    };
  }, [loadWorkspaces]);

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      status: state.status,
      workspaces: state.workspaces,
      error: state.error,
      loadWorkspaces,
      createWorkspace,
      getWorkspace,
    }),
    [
      state.status,
      state.workspaces,
      state.error,
      loadWorkspaces,
      createWorkspace,
      getWorkspace,
    ],
  );

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspaces(): WorkspaceContextValue {
  const context = useContext(WorkspaceContext);
  if (!context) {
    throw new Error("useWorkspaces must be used within a WorkspaceProvider");
  }
  return context;
}
