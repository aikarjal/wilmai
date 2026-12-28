import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { AuthenticationError, LoginBlockedError } from "@wilm-ai/wilma-client";
import { withProxyScope } from "./cli-proxy.js";
import { allowsLeave, getConfigPath, loadConfig, editConfig, setWriteGrant, type StoredProfile } from "./config.js";
import { roleOf } from "./agent-data.js";
import { removeLogin, saveVerifiedLogin, setHiddenChildren } from "./access.js";
import { chooseSecretStore, TotpSecretInvalidError, TotpSecretRequiredError, verifyLoginSession } from "./credentials.js";
import { effectiveSecretStore, keychainKind, keychainProblem, newCredentialsStamp, SecretStoreError } from "./secret-store.js";
import { normalizeTenantUrl, searchTenants } from "./tenant-search.js";
import { renderLoginPage, type OpenedBy, type SavedLogin } from "./login-page.js";
export { renderLoginPage, type LoginPageOptions, type OpenedBy, type SavedLogin } from "./login-page.js";

export interface LoginServer {
  url: string;
  managePermissions: boolean;
  /** Resolves with the first saved login, or null if the page closed without one. */
  result: Promise<StoredProfile | null>;
  /** Resolves with every login saved on this page once it closes (Done, idle timeout, or close()). */
  closed: Promise<StoredProfile[]>;
  close(): void;
}

const MAX_ATTEMPTS = 10;
const MAX_BODY_BYTES = 16 * 1024;
const IDLE_TIMEOUT_MS = 15 * 60 * 1000;

/** Each saved login, as the page shows it: its Wilma, username, whose it is, and its children (unticked ones hidden). */
function accountsSummary(profiles: StoredProfile[]): SavedLogin[] {
  return profiles.map((p) => {
    const role = roleOf(p.students ?? []);
    return {
      id: p.id,
      wilma: p.tenantName ?? p.tenantUrl,
      url: p.tenantUrl,
      username: p.username,
      ...(p.mcpWriteGrant ? { writeAccess: true } : {}),
      ...(allowsLeave(p) ? { leaveAccess: true } : {}),
      ...(role ? { role } : {}),
      children: (p.students ?? []).map((s) => ({ number: s.studentNumber, name: s.name, ...(p.hidden?.includes(s.studentNumber) ? { hidden: true } : {}) })),
    };
  });
}

const savedLogins = async () => accountsSummary((await loadConfig()).profiles);

/** The keychain this page's logins would go to, or undefined when they go to the file. */
async function keychainForPage(): Promise<string | undefined> {
  try {
    const setting = effectiveSecretStore((await loadConfig()).secretStore);
    if (setting === "file") return undefined;
    return (await keychainProblem()) ? undefined : keychainKind();
  } catch {
    return undefined;
  }
}

/** A plain app name from the name an MCP client reports, or undefined if unknown. */
export function appName(client?: { name?: string; title?: string }): string | undefined {
  const raw = `${client?.title ?? ""} ${client?.name ?? ""}`.toLowerCase();
  if (raw.includes("claude-code") || raw.includes("claude code")) return "Claude Code";
  if (raw.includes("claude")) return "Claude";
  if (raw.includes("codex")) return "Codex";
  if (raw.includes("chatgpt") || raw.includes("openai")) return "ChatGPT";
  if (raw.includes("cursor")) return "Cursor";
  if (raw.includes("openclaw")) return "OpenClaw";
  // Another app: its own display name, if it gave one.
  const title = client?.title?.trim();
  return title && title.length <= 40 ? title : undefined;
}

/**
 * Serve a one-time login page on 127.0.0.1, laid out like WilmAI Home's Wilma
 * page: who uses WilmAI, one row per Wilma (a saved one with its children to
 * tick, Log in again and Remove; a new one to fill in), Add another school's
 * Wilma, and one button that logs in every new row. Each verified login is
 * saved to the local config file — the password never passes through an
 * agent's chat. One login per Wilma, as in Home. The page closes when the
 * parent presses Done or after 15 idle minutes.
 */
export async function startLoginServer(
  opts: {
    timeoutMs?: number;
    onSaved?: (profile: StoredProfile) => void;
    openedBy?: OpenedBy;
    /** Only for a browser launched locally. Never give this URL to an assistant. */
    managePermissions?: boolean;
    onPermissionsChanged?: () => Promise<void>;
  } = {}
): Promise<LoginServer> {
  const token = randomBytes(18).toString("base64url");
  const nonce = randomBytes(16).toString("base64");
  const base = `/${token}`;
  const saved: StoredProfile[] = [];
  let attempts = 0;
  let settleFirst: (value: StoredProfile | null) => void = () => {};
  const result = new Promise<StoredProfile | null>((resolve) => {
    settleFirst = resolve;
  });
  let settleClosed: (value: StoredProfile[]) => void = () => {};
  const closed = new Promise<StoredProfile[]>((resolve) => {
    settleClosed = resolve;
  });
  let origin = "";

  const server = createServer((req, res) => {
    handle(req, res).catch((err) => {
      sendJson(res, 500, { status: "error", message: err instanceof Error ? err.message : String(err) });
    });
  });

  // Only our own page may post here: browsers always send Origin on fetch POSTs.
  const fromOwnPage = (req: IncomingMessage) =>
    req.headers.origin === origin && (req.headers["content-type"] ?? "").includes("application/json");

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", origin);
    if (url.pathname === base || url.pathname === `${base}/`) {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy": [
          "default-src 'none'",
          `script-src 'nonce-${nonce}'`,
          `style-src 'nonce-${nonce}'`,
          "connect-src 'self'",
          "img-src 'self' data:",
          "form-action 'none'",
          "frame-ancestors 'none'",
          "base-uri 'none'",
        ].join("; "),
      });
      // The logins already saved, so adding another Wilma (or logging in again) starts from what's there.
      const accounts = await savedLogins().catch(() => []);
      res.end(renderLoginPage({ nonce, apiBase: `${base}/api`, configPath: getConfigPath(), keychain: await keychainForPage(), openedBy: opts.openedBy, managePermissions: opts.managePermissions, accounts }));
      return;
    }

    if (url.pathname === `${base}/api/tenants` && req.method === "GET") {
      const tenants = await searchTenants(url.searchParams.get("q") ?? "", 12);
      sendJson(res, 200, { tenants: tenants.map((t) => ({ url: t.url, name: t.name })) });
      return;
    }

    if (url.pathname === `${base}/api/done` && req.method === "POST") {
      if (!fromOwnPage(req)) {
        sendJson(res, 403, { status: "error", message: "Forbidden" });
        return;
      }
      sendJson(res, 200, { status: "ok" });
      setTimeout(() => close(), 300).unref();
      return;
    }

    if (url.pathname === `${base}/api/permissions` && req.method === "POST") {
      if (!opts.managePermissions || !fromOwnPage(req) || req.headers.host !== new URL(origin).host) {
        return sendJson(res, 403, { status: "error", message: "Forbidden" });
      }
      const body = (await readJson(req)) as { id?: unknown; allow?: unknown; leave?: unknown };
      const { allow, leave = false } = body ?? {};
      if (typeof body?.id !== "string" || typeof allow !== "boolean" || typeof leave !== "boolean" || (leave && !allow)) {
        return sendJson(res, 400, { status: "error", code: "missing_fields" });
      }
      await editConfig((config) => {
        const profile = config.profiles.find((p) => p.id === body.id);
        if (!profile || (allow && roleOf(profile.students ?? []) !== "guardian")) {
          throw new Error("A saved guardian login is required.");
        }
        setWriteGrant(profile, allow ? newCredentialsStamp() : null, leave);
      });
      resetIdle();
      await opts.onPermissionsChanged?.();
      return sendJson(res, 200, { status: "ok", accounts: await savedLogins() });
    }

    // Remove a saved login (its Wilma session ends), or untick children: the page's own buttons.
    if ((url.pathname === `${base}/api/remove` || url.pathname === `${base}/api/children`) && req.method === "POST") {
      if (!fromOwnPage(req)) {
        sendJson(res, 403, { status: "error", message: "Forbidden" });
        return;
      }
      const body = (await readJson(req)) as { id?: unknown; hidden?: unknown };
      if (typeof body.id !== "string") {
        sendJson(res, 400, { status: "error", code: "missing_fields" });
        return;
      }
      resetIdle();
      if (url.pathname.endsWith("/remove")) {
        await removeLogin(body.id);
        saved.splice(0, saved.length, ...saved.filter((p) => p.id !== body.id));
      } else {
        const hidden = Array.isArray(body.hidden) ? body.hidden.filter((x): x is string => typeof x === "string") : [];
        await setHiddenChildren(body.id, hidden);
      }
      await opts.onPermissionsChanged?.();
      sendJson(res, 200, { status: "ok", accounts: await savedLogins() });
      return;
    }

    if (url.pathname === `${base}/api/login` && req.method === "POST") {
      if (!fromOwnPage(req)) {
        sendJson(res, 403, { status: "error", message: "Forbidden" });
        return;
      }
      attempts += 1;
      if (attempts > MAX_ATTEMPTS) {
        sendJson(res, 429, { status: "error", code: "too_many_attempts" });
        // Shut this page down so the next login attempt starts a fresh one.
        setTimeout(() => close(), 500).unref();
        return;
      }
      const body = (await readJson(req)) as {
        tenantUrl?: string;
        tenantName?: string;
        username?: string;
        password?: string;
        totpSecret?: string;
        /** A saved login this one takes the place of (Log in again on its row). */
        replace?: string;
      };
      const tenantUrl = (body.tenantUrl ?? "").trim();
      const username = (body.username ?? "").trim();
      const password = body.password ?? "";
      const totpSecret = (body.totpSecret ?? "").trim() || null;
      if (!/^https?:\/\//i.test(tenantUrl) || !username || !password) {
        sendJson(res, 400, { status: "error", code: "missing_fields" });
        return;
      }
      // One login per Wilma, as in WilmAI Home: another user for a Wilma already saved goes through its row (Log in again).
      const before = await loadConfig();
      const wilmaUrl = normalizeTenantUrl(tenantUrl);
      const onWilma = (p: StoredProfile) => normalizeTenantUrl(p.tenantUrl) === wilmaUrl;
      const replaced = before.profiles.find((p) => p.id === body.replace);
      const again = before.profiles.some((p) => onWilma(p) && p.username.toLowerCase() === username.toLowerCase());
      if (!again && before.profiles.some((p) => onWilma(p) && p !== replaced)) {
        sendJson(res, 200, { status: "error", code: "taken" });
        return;
      }
      try {
        // Where the password goes is settled before Wilma is contacted (a login that can't be saved costs no code).
        const choice = await chooseSecretStore(before, wilmaUrl, username);
        const { client, students } = await withProxyScope(before, () => verifyLoginSession({ tenantUrl, username, password, totpSecret }));
        // Saved first, then this verified session kept for the assistant's first questions (no second login or code).
        const stored = await saveVerifiedLogin(
          { tenantUrl: wilmaUrl, tenantName: body.tenantName ?? null, username, password, totpSecret, students },
          client,
          choice
        );
        if (replaced && replaced.id !== stored.id) await takePlace(stored.id, replaced.id);
        await opts.onPermissionsChanged?.();
        // Every Wilma login saved so far, so the page can show the whole family.
        sendJson(res, 200, { status: "ok", accounts: await savedLogins(), ...(stored.note ? { note: stored.note } : {}) });
        // What this page saved, for `wilma login` to report (a replaced login isn't).
        saved.splice(0, saved.length, ...saved.filter((p) => p.id !== stored.id && p.id !== replaced?.id), stored);
        attempts = 0;
        resetIdle();
        settleFirst(stored);
        opts.onSaved?.(stored);
      } catch (err) {
        if (err instanceof SecretStoreError) {
          sendJson(res, 200, { status: "error", code: "secret_store", message: err.message });
        } else if (err instanceof TotpSecretRequiredError) {
          sendJson(res, 200, { status: "mfa_required" });
        } else if (err instanceof TotpSecretInvalidError) {
          sendJson(res, 200, { status: "error", code: "bad_totp", message: err.message });
        } else if (err instanceof AuthenticationError) {
          sendJson(res, 200, { status: "error", code: "bad_credentials" });
        } else if (err instanceof LoginBlockedError) {
          sendJson(res, 200, { status: "error", code: "login_blocked" });
        } else {
          sendJson(res, 200, { status: "error", message: err instanceof Error ? err.message : String(err) });
        }
      }
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found");
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address !== "object") throw new Error("Login server failed to start");
  origin = `http://127.0.0.1:${address.port}`;

  let timer: NodeJS.Timeout | undefined;
  function resetIdle() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => close(), opts.timeoutMs ?? IDLE_TIMEOUT_MS);
    timer.unref();
  }
  resetIdle();

  let isClosed = false;
  function close() {
    if (isClosed) return;
    isClosed = true;
    if (timer) clearTimeout(timer);
    server.close();
    server.closeAllConnections?.();
    settleFirst(null);
    settleClosed(saved);
  }

  return { url: `${origin}${base}/`, managePermissions: !!opts.managePermissions, result, closed, close };
}

/** A new login in the place of the one it replaces (Log in again with another user or Wilma), which is removed. */
async function takePlace(id: string, replacedId: string): Promise<void> {
  await editConfig((config) => {
    const login = config.profiles.find((p) => p.id === id);
    const at = config.profiles.findIndex((p) => p.id === replacedId);
    if (login && at !== -1) {
      config.profiles = config.profiles.filter((p) => p !== login);
      config.profiles.splice(at, 0, login);
    } else return false;
  });
  await removeLogin(replacedId);
}

export type BrowserOpenResult = "opened" | "skipped" | "headless";

export function browserAvailability(): "available" | "skipped" | "headless" {
  if (process.env.WILMAI_NO_BROWSER) return "skipped";
  if (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return "headless";
  return "available";
}

/** Best-effort: open a URL in the user's default browser. */
export function openBrowser(url: string): BrowserOpenResult {
  const availability = browserAvailability();
  if (availability !== "available") return availability;
  const platform = process.platform;
  const [command, args] =
    platform === "darwin"
      ? ["open", [url]]
      : platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(command, args as string[], { stdio: "ignore", detached: true });
    child.on("error", () => undefined);
    child.unref();
    return "opened";
  } catch {
    return "skipped";
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new Error("Request too large");
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf-8"));
  } catch {
    return {};
  }
}
