import { readFileSync } from "node:fs";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import { AppShell } from "./AppShell.tsx";
import { RouterProvider } from "../router.tsx";

const USER = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "owner@example.com",
  displayName: "Owner",
  createdAt: "2026-12-16T10:00:00.000Z",
};

const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";

const shellSource = readFileSync(
  new URL("./AppShell.tsx", import.meta.url),
  "utf8",
);
const appSource = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
const editorSource = readFileSync(
  new URL("../pages/DiagramEditorPage.tsx", import.meta.url),
  "utf8",
);

function renderAt(pathname: string, element: ReactElement): string {
  vi.stubGlobal("window", { location: { pathname, search: "" } });
  return renderToStaticMarkup(createElement(RouterProvider, null, element));
}

function renderShell(pathname: string): string {
  return renderAt(
    pathname,
    createElement(AppShell, {
      user: USER,
      onLogout: async () => ({ ok: true as const }),
      children: createElement("p", null, "Page content"),
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("browsing shell", () => {
  test("renders a quiet rail and compact account disclosure without the roster", () => {
    const markup = renderShell("/workspaces");

    expect(markup).toContain(">Parley<");
    expect(markup).toContain(">Account</summary>");
    expect(markup).toContain("Log out");
    expect(markup).toContain('aria-label="Workspace navigation"');
    expect(markup).toContain("All workspaces");
    expect(markup).toContain("lg:grid-cols-[160px_minmax(0,1fr)]");
    expect(markup).toContain("max-w-[1040px]");
    expect(markup).toContain("px-5 py-6 sm:px-8 sm:py-8");
    // Narrow widths keep a visible compact link instead of a stacked rail.
    expect(markup).toContain(
      "border-b border-border-subtle bg-surface-panel px-4 py-2 lg:border-b-0 lg:border-r",
    );
    expect(markup).not.toContain("Workspace shortcuts");
    expect(markup).not.toContain("Technical review spaces");
    expect(markup).not.toContain("New workspace");
    expect(markup).toContain("Page content");
  });

  test("marks All workspaces as current only on the index", () => {
    const indexMarkup = renderShell("/workspaces");
    expect(indexMarkup.match(/aria-current="page"/g) ?? []).toHaveLength(1);
    expect(indexMarkup).toMatch(
      /<a href="\/workspaces"[^>]*aria-current="page"[^>]*>All workspaces<\/a>/,
    );

    const detailMarkup = renderShell(`/workspaces/${WORKSPACE_ID}`);
    expect(detailMarkup).not.toContain('aria-current="page"');
    expect(detailMarkup).toContain(">All workspaces</a>");
  });

  test("keeps confirmed logout, pending protection and Retry wired", () => {
    expect(shellSource).toContain("if (pendingRef.current) {");
    expect(shellSource).toContain("disabled={pending}");
    expect(shellSource).toContain("setLogoutError(result.error.message)");
    expect(shellSource).toContain('navigate("/login", { replace: true })');
    expect(shellSource).toContain("retryAction={() => void handleLogout()}");
    expect(shellSource).toContain("const logout = useLogout(onLogout)");
    expect(shellSource).toContain(
      "<EditorAccount user={user} logout={logout} />",
    );

    const markup = renderShell("/workspaces");
    expect(markup).toContain("<summary");
    expect(markup).toContain("Log out");
  });

  test("keeps the editor account, navigation and route behavior intact", () => {
    expect(editorSource).toContain("useLogout(auth.logout)");
    expect(editorSource).toContain("<EditorAccount");
    expect(editorSource).toContain("onPointerDown={protectPropertyDraft}");
    expect(shellSource).not.toContain("EditorWorkspaceNavigation");
    expect(shellSource).not.toContain("useLogout(auth.logout)");
    expect(appSource).toContain("key={auth.user.id}");
    expect(appSource).toContain("onSessionExpired={auth.expireSession}");
    expect(appSource).toMatch(
      /route.kind === "diagram" \? \([\s\S]*?<DiagramEditorPage[\s\S]*?\) : \(\s*<AppShell/,
    );
  });
});
