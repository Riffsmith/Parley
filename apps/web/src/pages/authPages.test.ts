import { readFileSync } from "node:fs";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import { FormAlert } from "../components/FormAlert.tsx";
import { TextField } from "../components/TextField.tsx";
import { RouterProvider } from "../router.tsx";
import { LoginPage } from "./LoginPage.tsx";
import { RegisterPage } from "./RegisterPage.tsx";

const loginSource = readFileSync(
  new URL("./LoginPage.tsx", import.meta.url),
  "utf8",
);
const registerSource = readFileSync(
  new URL("./RegisterPage.tsx", import.meta.url),
  "utf8",
);
const layoutSource = readFileSync(
  new URL("../components/AuthLayout.tsx", import.meta.url),
  "utf8",
);
const fieldSource = readFileSync(
  new URL("../components/TextField.tsx", import.meta.url),
  "utf8",
);
const cssSource = readFileSync(
  new URL("../styles/index.css", import.meta.url),
  "utf8",
);
const appSource = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");

const onLogin = vi.fn(async () => ({ ok: true as const }));
const onRegister = vi.fn(async () => ({ ok: true as const }));

function renderAt(pathname: string, element: ReactElement): string {
  vi.stubGlobal("window", { location: { pathname, search: "" } });
  return renderToStaticMarkup(createElement(RouterProvider, null, element));
}

function inputTag(markup: string, id: string): string {
  const match = markup.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`));
  if (!match) {
    throw new Error(`Missing input ${id}`);
  }
  return match[0];
}

function buttonTag(markup: string, ariaControls: string): string {
  const match = markup.match(
    new RegExp(`<button[^>]*aria-controls="${ariaControls}"[^>]*>`),
  );
  if (!match) {
    throw new Error(`Missing toggle button for ${ariaControls}`);
  }
  return match[0];
}

function renderLogin(): string {
  return renderAt(
    "/login",
    createElement(LoginPage, { onLogin, sessionError: null }),
  );
}

function renderRegister(): string {
  return renderAt("/register", createElement(RegisterPage, { onRegister }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("auth page presentation", () => {
  test("uses one shared white card column on both routes", () => {
    const login = renderLogin();
    const register = renderRegister();

    for (const markup of [login, register]) {
      expect(markup.match(/<main /g) ?? []).toHaveLength(1);
      expect(markup.match(/<section /g) ?? []).toHaveLength(1);
      expect(markup).toContain('aria-labelledby="auth-title"');
      expect(markup).toContain('id="auth-title"');
      expect(markup).toContain("parley-card min-w-0 p-6 sm:p-8");
      expect(markup).toContain("Parley");
      expect(markup).not.toContain("<img");
      expect(markup).not.toContain('role="img"');
    }

    expect(login).toContain("Welcome back");
    expect(login).toContain("Continue your technical review.");
    expect(login).toContain("<span>Log in</span>");
    expect(login).toMatch(/<a href="\/register"[^>]*>Create an account<\/a>/);

    expect(register).toContain("Create your account");
    expect(register).toContain(
      "Set up access to network and architecture reviews.",
    );
    expect(register).toContain("<span>Create account</span>");
    expect(register).toMatch(/<a href="\/login"[^>]*>Log in<\/a>/);

    expect(layoutSource).toContain("min-h-dvh");
    expect(layoutSource).toContain("px-4 py-8 sm:px-6 sm:py-12");
    expect(layoutSource).not.toContain("overflow-hidden");
    expect(layoutSource).not.toContain("h-screen");
    expect(layoutSource).not.toContain("grid-cols");
    expect(cssSource).toMatch(/\.parley-card\s*\{[^}]*max-width:\s*432px;/);
  });

  test("places the wordmark, motif, heading, form and route link in DOM order", () => {
    for (const [markup, switchHref] of [
      [renderLogin(), "/register"],
      [renderRegister(), "/login"],
    ] as const) {
      const brandIndex = markup.indexOf("Parley");
      const headingIndex = markup.indexOf('id="auth-title"');
      const formIndex = markup.indexOf("<form ");
      const formEndIndex = markup.indexOf("</form>");
      const switchIndex = markup.indexOf(`href="${switchHref}"`);

      expect(brandIndex).toBeGreaterThan(-1);
      expect(brandIndex).toBeLessThan(headingIndex);
      expect(headingIndex).toBeLessThan(formIndex);
      expect(formIndex).toBeLessThan(formEndIndex);
      expect(formEndIndex).toBeLessThan(switchIndex);
      expect(markup.indexOf("</section>")).toBeGreaterThan(switchIndex);
    }
  });

  test("renders a small static decorative node motif in the accent token", () => {
    const markup = renderLogin();
    const motifStart = markup.indexOf("<svg");
    const motifEnd = markup.indexOf("</svg>", motifStart);
    expect(motifStart).toBeGreaterThan(-1);
    expect(motifEnd).toBeGreaterThan(motifStart);
    const motif = markup.slice(motifStart, motifEnd);

    expect(motif).toContain('aria-hidden="true"');
    expect(motif).toContain('focusable="false"');
    expect(motif).toContain("text-accent");
    expect(motif).toContain("fill-accent-soft");
    expect(motif).toContain("fill-surface-panel");
    expect(motif).not.toContain("<title");
    expect(motif.match(/<rect /g) ?? []).toHaveLength(4);
    expect(motif).toContain("M14 18h7M31 14l7-8M31 22l7 8");

    const authSources = [layoutSource, loginSource, registerSource];
    expect(authSources.join("\n")).not.toContain("animate-");
    expect(authSources.join("\n")).not.toMatch(/<img\b/);
    expect(layoutSource).not.toContain("<Network");
    expect(authSources.join("\n")).not.toContain("@font-face");
    expect(authSources.join("\n")).not.toContain("font-family");
  });
});

describe("auth form accessibility wiring", () => {
  test("keeps labels, autocomplete semantics and keyboard order on login", () => {
    const markup = renderLogin();
    const email = inputTag(markup, "login-email");
    const password = inputTag(markup, "login-password");

    expect(markup).toContain('for="login-email"');
    expect(markup).toContain('for="login-password"');
    expect(markup).toMatch(/<label for="login-email"[^>]*>Email<\/label>/);
    expect(markup).toMatch(
      /<label for="login-password"[^>]*>Password<\/label>/,
    );
    expect(email).toContain('name="email"');
    expect(email).toContain('type="email"');
    expect(email).toContain('autoComplete="email"');
    expect(email).toContain('inputMode="email"');
    expect(email).toContain('autofocus=""');
    expect(password).toContain('name="password"');
    expect(password).toContain('type="password"');
    expect(password).toContain('autoComplete="current-password"');
    expect(markup.match(/<input /g) ?? []).toHaveLength(2);

    const order = [
      'id="login-email"',
      'id="login-password"',
      'aria-controls="login-password"',
      'type="submit"',
      'href="/register"',
    ].map((token) => markup.indexOf(token));
    expect(order.every((index) => index > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  test("keeps labels, autocomplete semantics and keyboard order on registration", () => {
    const markup = renderRegister();
    const name = inputTag(markup, "register-name");
    const email = inputTag(markup, "register-email");
    const password = inputTag(markup, "register-password");

    expect(markup).toContain('for="register-name"');
    expect(markup).toContain('for="register-email"');
    expect(markup).toContain('for="register-password"');
    expect(markup).toMatch(/<label for="register-name"[^>]*>Name<\/label>/);
    expect(markup).toMatch(/<label for="register-email"[^>]*>Email<\/label>/);
    expect(markup).toMatch(
      /<label for="register-password"[^>]*>Password<\/label>/,
    );
    expect(name).toContain('name="displayName"');
    expect(name).toContain('type="text"');
    expect(name).toContain('autoComplete="name"');
    expect(name).toContain('autofocus=""');
    expect(email).toContain('name="email"');
    expect(email).toContain('type="email"');
    expect(email).toContain('autoComplete="email"');
    expect(email).toContain('inputMode="email"');
    expect(password).toContain('name="password"');
    expect(password).toContain('type="password"');
    expect(password).toContain('autoComplete="new-password"');
    expect(password).toContain('aria-describedby="register-password-helper"');
    expect(markup).toContain(
      'id="register-password-helper" class="mt-1 break-words text-helper text-text-secondary"',
    );
    expect(markup).toContain("Use at least 8 characters.");
    expect(markup.match(/<input /g) ?? []).toHaveLength(3);

    const order = [
      'id="register-name"',
      'id="register-email"',
      'id="register-password"',
      'aria-controls="register-password"',
      'type="submit"',
      'href="/login"',
    ].map((token) => markup.indexOf(token));
    expect(order.every((index) => index > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);

    for (const source of [loginSource, registerSource, fieldSource]) {
      expect(source).not.toContain("onPaste");
      expect(source).not.toContain("readOnly");
      expect(source).not.toContain('autoComplete="off"');
    }
  });

  test("keeps clear password visibility toggles that cannot submit or clear values", () => {
    for (const [markup, inputId, toggleId] of [
      [renderLogin(), "login-password", "login-password"],
      [renderRegister(), "register-password", "register-password"],
    ] as const) {
      const toggle = buttonTag(markup, toggleId);
      expect(toggle).toContain('type="button"');
      expect(toggle).toContain('aria-label="Show password"');
      expect(toggle).toContain('aria-pressed="false"');
      expect(toggle).not.toContain("submit");
      expect(toggle).not.toContain("formaction");
      expect(inputTag(markup, inputId)).toContain('type="password"');
    }

    expect(fieldSource).toContain(
      'aria-label={showPassword ? "Hide password" : "Show password"}',
    );
    expect(fieldSource).toContain("aria-pressed={showPassword}");
    expect(fieldSource).toContain("aria-controls={id}");
    expect(fieldSource).toContain(
      "onClick={() => setShowPassword((current) => !current)}",
    );
    expect(fieldSource).toContain(
      'const resolvedType = isPassword && showPassword ? "text" : type;',
    );
    expect(fieldSource).toContain("value={value}");
    expect(fieldSource).not.toContain("setPassword");
    expect(fieldSource).not.toContain("onSubmit");

    const toggleStart = fieldSource.indexOf("{isPassword ? (");
    const toggleEnd = fieldSource.indexOf(") : null}", toggleStart);
    const toggleSource = fieldSource.slice(toggleStart, toggleEnd);
    expect(toggleSource).not.toContain('type="submit"');
    expect(toggleSource).not.toContain("onChange");
    expect(toggleSource).toContain('type="button"');
  });

  test("associates rendered errors and hints and wraps their text", () => {
    const withError = renderToStaticMarkup(
      createElement(TextField, {
        id: "field",
        name: "field",
        label: "Field",
        type: "password",
        value: "kept-secret",
        onChange: () => {},
        error: "Error text.",
        helper: "Helper text.",
      }),
    );
    const withErrorInput = inputTag(withError, "field");
    expect(withErrorInput).toContain('value="kept-secret"');
    expect(withErrorInput).toContain('aria-invalid="true"');
    expect(withErrorInput).toContain('aria-describedby="field-error"');
    expect(withErrorInput).not.toContain("field-helper");
    expect(withError).toContain(
      'id="field-error" class="mt-1 break-words text-helper text-danger"',
    );
    expect(withError).toContain("Error text.");
    expect(withError).not.toContain('id="field-helper"');
    expect(withError).not.toContain("Helper text.");

    const withHelper = renderToStaticMarkup(
      createElement(TextField, {
        id: "field",
        name: "field",
        label: "Field",
        value: "",
        onChange: () => {},
        helper: "Helper text.",
      }),
    );
    const withHelperInput = inputTag(withHelper, "field");
    expect(withHelperInput).toContain('aria-describedby="field-helper"');
    expect(withHelperInput).not.toContain("aria-invalid");
    expect(withHelper).toContain(
      'id="field-helper" class="mt-1 break-words text-helper text-text-secondary"',
    );

    const withoutMessages = renderToStaticMarkup(
      createElement(TextField, {
        id: "field",
        name: "field",
        label: "Field",
        value: "",
        onChange: () => {},
      }),
    );
    expect(inputTag(withoutMessages, "field")).not.toContain(
      "aria-describedby",
    );
  });

  test("wraps form-level alert text and keeps the existing safe copy", () => {
    const alertMarkup = renderToStaticMarkup(
      createElement(FormAlert, {
        message: "A long server message that needs to wrap safely.",
      }),
    );
    expect(alertMarkup).toContain('role="alert"');
    expect(alertMarkup).toContain(
      '<p class="break-words">A long server message that needs to wrap safely.</p>',
    );

    expect(loginSource).toContain("Enter your email address.");
    expect(loginSource).toContain("Enter a valid email address.");
    expect(loginSource).toContain("Enter your password.");
    expect(registerSource).toContain("Enter your name.");
    expect(registerSource).toContain("Enter your email address.");
    expect(registerSource).toContain("Enter a valid email address.");
    expect(registerSource).toContain("Enter a password.");
    expect(registerSource).toContain("Password must be at least");
    expect(registerSource).toContain("Password must be at most");
    expect(loginSource).toContain("Check the highlighted fields.");
    expect(registerSource).toContain("Check the highlighted fields.");
  });

  test("preserves pending guards, action labels and existing route destinations", () => {
    for (const source of [loginSource, registerSource]) {
      expect(source).toContain("noValidate");
      expect(source).toContain("onSubmit={handleSubmit}");
      expect(source).toContain("if (pendingRef.current) {");
      expect(source).toContain("pendingRef.current = true;");
      expect(source).toContain("disabled={submitting}");
      expect(source).toContain("<Spinner />");
      expect(source).toContain(
        "setFieldErrors(result.error.fieldErrors ?? {})",
      );
      expect(source).toContain("pendingRef.current = false;");
      expect(source).toContain("setSubmitting(false);");
    }
    expect(loginSource).toContain("onLogin({ email: email.trim(), password })");
    expect(loginSource).toMatch(
      /\{submitting \? \([\s\S]*?<Spinner \/>[\s\S]*?\)\}\s*<span>Log in<\/span>/,
    );
    expect(registerSource).toContain("onRegister({");
    expect(registerSource).toContain("displayName: displayName.trim()");
    expect(registerSource).toContain("email: email.trim()");
    expect(registerSource).toMatch(
      /\{submitting \? \([\s\S]*?<Spinner \/>[\s\S]*?\)\}\s*<span>Create account<\/span>/,
    );

    expect(appSource).toContain('route.kind === "login"');
    expect(appSource).toContain('route.kind === "register"');
    expect(appSource).toContain("getSafeReturnPath(location.search)");
    expect(appSource).toContain('safeReturnPath ?? "/workspaces"');
    expect(appSource).toContain(
      "<LoginPage onLogin={auth.login} sessionError={auth.sessionError} />",
    );
    expect(appSource).toContain("<RegisterPage onRegister={auth.register} />");

    expect(loginSource).not.toContain("passwordReset");
    expect(registerSource).not.toContain("passwordReset");
  });
});
