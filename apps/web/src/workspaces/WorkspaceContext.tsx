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
import type {
  DiagramDetail,
  DiagramDocument,
  DiagramSummary,
  WorkspaceMember,
  WorkspaceSummary,
} from "@parley/shared";
import {
  createWorkspace as createWorkspaceRequest,
  deleteWorkspace as deleteWorkspaceRequest,
  getWorkspace as getWorkspaceRequest,
  listWorkspaces as listWorkspacesRequest,
  renameWorkspace as renameWorkspaceRequest,
} from "../api/workspaces.ts";
import {
  addMember as addMemberRequest,
  listMembers as listMembersRequest,
  removeMember as removeMemberRequest,
} from "../api/members.ts";
import {
  createDiagram as createDiagramRequest,
  deleteDiagram as deleteDiagramRequest,
  getDiagram as getDiagramRequest,
  listDiagrams as listDiagramsRequest,
  renameDiagram as renameDiagramRequest,
  saveDiagram as saveDiagramRequest,
} from "../api/diagrams.ts";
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
  renameWorkspace: (
    workspaceId: string,
    name: string,
    signal?: AbortSignal,
  ) => Promise<ApiResult<WorkspaceSummary>>;
  deleteWorkspace: (
    workspaceId: string,
    signal?: AbortSignal,
  ) => Promise<ApiResult<void>>;
  getWorkspace: (
    workspaceId: string,
    signal?: AbortSignal,
  ) => Promise<ApiResult<WorkspaceSummary>>;
  /**
   * Member and diagram requests return their result to the calling section,
   * which owns its own loading/empty/error state. They never feed the
   * workspace list state above.
   */
  listMembers: (
    workspaceId: string,
    signal?: AbortSignal,
  ) => Promise<ApiResult<WorkspaceMember[]>>;
  addMember: (
    workspaceId: string,
    email: string,
    signal?: AbortSignal,
  ) => Promise<ApiResult<WorkspaceMember>>;
  removeMember: (
    workspaceId: string,
    userId: string,
    signal?: AbortSignal,
  ) => Promise<ApiResult<void>>;
  listDiagrams: (
    workspaceId: string,
    signal?: AbortSignal,
  ) => Promise<ApiResult<DiagramSummary[]>>;
  createDiagram: (
    workspaceId: string,
    name: string,
    signal?: AbortSignal,
  ) => Promise<ApiResult<DiagramDetail>>;
  getDiagram: (
    workspaceId: string,
    diagramId: string,
    signal?: AbortSignal,
  ) => Promise<ApiResult<DiagramDetail>>;
  renameDiagram: (
    workspaceId: string,
    diagramId: string,
    name: string,
    signal?: AbortSignal,
  ) => Promise<ApiResult<DiagramDetail>>;
  deleteDiagram: (
    workspaceId: string,
    diagramId: string,
    signal?: AbortSignal,
  ) => Promise<ApiResult<void>>;
  saveDiagram: (
    workspaceId: string,
    diagramId: string,
    document: DiagramDocument,
    signal?: AbortSignal,
  ) => Promise<ApiResult<DiagramDetail>>;
};

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

/** One slot per logical operation so a newer request supersedes an older one. */
type OperationKind =
  | "members"
  | "add-member"
  | "remove-member"
  | "diagrams"
  | "create-diagram"
  | "rename-workspace"
  | "delete-workspace"
  | "rename-diagram"
  | "delete-diagram"
  | "diagram-detail"
  | "save-diagram";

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
  const operationGenerationsRef = useRef<Record<OperationKind, number>>({
    members: 0,
    "add-member": 0,
    "remove-member": 0,
    diagrams: 0,
    "create-diagram": 0,
    "rename-workspace": 0,
    "delete-workspace": 0,
    "rename-diagram": 0,
    "delete-diagram": 0,
    "diagram-detail": 0,
    "save-diagram": 0,
  });
  const operationAbortRefs = useRef<
    Partial<Record<OperationKind, AbortController>>
  >({});

  currentUserIdRef.current = userId;
  onSessionExpiredRef.current = onSessionExpired;

  /**
   * Shared guard for member/diagram requests: aborts the previous request of
   * the same kind, bridges caller cancellation, routes any 401 through the
   * session-expiry boundary, and drops stale results after unmount, account
   * change or a newer request.
   */
  const guardedOperation = useCallback(
    async <T,>(
      kind: OperationKind,
      run: (signal: AbortSignal) => Promise<ApiResult<T>>,
      callerSignal?: AbortSignal,
    ): Promise<ApiResult<T>> => {
      const generation = ++operationGenerationsRef.current[kind];
      operationAbortRefs.current[kind]?.abort();
      const controller = new AbortController();
      operationAbortRefs.current[kind] = controller;

      const abortFromCaller = () => controller.abort();
      if (callerSignal?.aborted) {
        controller.abort();
      } else {
        callerSignal?.addEventListener("abort", abortFromCaller, {
          once: true,
        });
      }

      const result = await run(controller.signal);
      callerSignal?.removeEventListener("abort", abortFromCaller);
      if (
        !mountedRef.current ||
        generation !== operationGenerationsRef.current[kind] ||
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
      return result;
    },
    [userId],
  );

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

  const renameWorkspace = useCallback(
    async (
      workspaceId: string,
      name: string,
      signal?: AbortSignal,
    ): Promise<ApiResult<WorkspaceSummary>> => {
      const result = await guardedOperation<WorkspaceSummary>(
        "rename-workspace",
        (requestSignal) =>
          renameWorkspaceRequest(workspaceId, { name }, requestSignal).then(
            (response) =>
              response.ok
                ? { ok: true, data: response.data.workspace }
                : response,
          ),
        signal,
      );
      if (!result.ok) {
        return result;
      }
      // A list request started before this rename must not restore the old
      // name after the update below.
      listGenerationRef.current += 1;
      listAbortRef.current?.abort();
      const renamed = result.data;
      setState((current) => ({
        status: "ready",
        workspaces: current.workspaces.map((workspace) =>
          workspace.id === renamed.id ? renamed : workspace,
        ),
        error: null,
      }));
      return result;
    },
    [guardedOperation],
  );

  const deleteWorkspace = useCallback(
    async (
      workspaceId: string,
      signal?: AbortSignal,
    ): Promise<ApiResult<void>> => {
      const result = await guardedOperation<void>(
        "delete-workspace",
        (requestSignal) =>
          deleteWorkspaceRequest(workspaceId, requestSignal).then((response) =>
            response.ok ? { ok: true, data: undefined } : response,
          ),
        signal,
      );
      if (!result.ok) {
        return result;
      }
      // Drop the workspace from the dashboard and sidebar list in place. A
      // list request started before this delete must not restore it.
      listGenerationRef.current += 1;
      listAbortRef.current?.abort();
      setState((current) => ({
        status: "ready",
        workspaces: current.workspaces.filter(
          (workspace) => workspace.id !== workspaceId,
        ),
        error: null,
      }));
      return result;
    },
    [guardedOperation],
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

  const listMembers = useCallback(
    async (
      workspaceId: string,
      signal?: AbortSignal,
    ): Promise<ApiResult<WorkspaceMember[]>> => {
      return guardedOperation<WorkspaceMember[]>(
        "members",
        (requestSignal) =>
          listMembersRequest(workspaceId, requestSignal).then((response) =>
            response.ok ? { ok: true, data: response.data.members } : response,
          ),
        signal,
      );
    },
    [guardedOperation],
  );

  const addMember = useCallback(
    async (
      workspaceId: string,
      email: string,
      signal?: AbortSignal,
    ): Promise<ApiResult<WorkspaceMember>> => {
      return guardedOperation<WorkspaceMember>(
        "add-member",
        (requestSignal) =>
          addMemberRequest(workspaceId, { email }, requestSignal).then(
            (response) =>
              response.ok ? { ok: true, data: response.data.member } : response,
          ),
        signal,
      );
    },
    [guardedOperation],
  );

  const removeMember = useCallback(
    async (
      workspaceId: string,
      userId: string,
      signal?: AbortSignal,
    ): Promise<ApiResult<void>> => {
      return guardedOperation<void>(
        "remove-member",
        (requestSignal) =>
          removeMemberRequest(workspaceId, userId, requestSignal).then(
            (response) =>
              response.ok ? { ok: true, data: undefined } : response,
          ),
        signal,
      );
    },
    [guardedOperation],
  );

  const listDiagrams = useCallback(
    async (
      workspaceId: string,
      signal?: AbortSignal,
    ): Promise<ApiResult<DiagramSummary[]>> => {
      return guardedOperation(
        "diagrams",
        (requestSignal) =>
          listDiagramsRequest(workspaceId, requestSignal).then((response) =>
            response.ok ? { ok: true, data: response.data.diagrams } : response,
          ),
        signal,
      );
    },
    [guardedOperation],
  );

  const createDiagram = useCallback(
    async (
      workspaceId: string,
      name: string,
      signal?: AbortSignal,
    ): Promise<ApiResult<DiagramDetail>> => {
      return guardedOperation(
        "create-diagram",
        (requestSignal) =>
          createDiagramRequest(workspaceId, { name }, requestSignal).then(
            (response) =>
              response.ok
                ? { ok: true, data: response.data.diagram }
                : response,
          ),
        signal,
      );
    },
    [guardedOperation],
  );

  const getDiagram = useCallback(
    async (
      workspaceId: string,
      diagramId: string,
      signal?: AbortSignal,
    ): Promise<ApiResult<DiagramDetail>> => {
      return guardedOperation(
        "diagram-detail",
        (requestSignal) =>
          getDiagramRequest(workspaceId, diagramId, requestSignal).then(
            (response) =>
              response.ok
                ? { ok: true, data: response.data.diagram }
                : response,
          ),
        signal,
      );
    },
    [guardedOperation],
  );

  const renameDiagram = useCallback(
    async (
      workspaceId: string,
      diagramId: string,
      name: string,
      signal?: AbortSignal,
    ): Promise<ApiResult<DiagramDetail>> => {
      return guardedOperation<DiagramDetail>(
        "rename-diagram",
        (requestSignal) =>
          renameDiagramRequest(
            workspaceId,
            diagramId,
            { name },
            requestSignal,
          ).then((response) =>
            response.ok ? { ok: true, data: response.data.diagram } : response,
          ),
        signal,
      );
    },
    [guardedOperation],
  );

  const deleteDiagram = useCallback(
    async (
      workspaceId: string,
      diagramId: string,
      signal?: AbortSignal,
    ): Promise<ApiResult<void>> => {
      return guardedOperation<void>(
        "delete-diagram",
        (requestSignal) =>
          deleteDiagramRequest(workspaceId, diagramId, requestSignal).then(
            (response) =>
              response.ok ? { ok: true, data: undefined } : response,
          ),
        signal,
      );
    },
    [guardedOperation],
  );

  const saveDiagram = useCallback(
    async (
      workspaceId: string,
      diagramId: string,
      document: DiagramDocument,
      signal?: AbortSignal,
    ): Promise<ApiResult<DiagramDetail>> => {
      return guardedOperation(
        "save-diagram",
        (requestSignal) =>
          saveDiagramRequest(
            workspaceId,
            diagramId,
            document,
            requestSignal,
          ).then((response) =>
            response.ok ? { ok: true, data: response.data.diagram } : response,
          ),
        signal,
      );
    },
    [guardedOperation],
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
      for (const kind of Object.keys(
        operationGenerationsRef.current,
      ) as OperationKind[]) {
        operationGenerationsRef.current[kind] += 1;
        operationAbortRefs.current[kind]?.abort();
      }
    };
  }, [loadWorkspaces]);

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      status: state.status,
      workspaces: state.workspaces,
      error: state.error,
      loadWorkspaces,
      createWorkspace,
      renameWorkspace,
      deleteWorkspace,
      getWorkspace,
      listMembers,
      addMember,
      removeMember,
      listDiagrams,
      createDiagram,
      getDiagram,
      renameDiagram,
      deleteDiagram,
      saveDiagram,
    }),
    [
      state.status,
      state.workspaces,
      state.error,
      loadWorkspaces,
      createWorkspace,
      renameWorkspace,
      deleteWorkspace,
      getWorkspace,
      listMembers,
      addMember,
      removeMember,
      listDiagrams,
      createDiagram,
      getDiagram,
      renameDiagram,
      deleteDiagram,
      saveDiagram,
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
