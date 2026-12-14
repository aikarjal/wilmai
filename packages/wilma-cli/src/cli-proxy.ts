import { AsyncLocalStorage } from "node:async_hooks";
import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { promisify } from "node:util";
import { createProxyTransport, NetworkError, nodeTransport } from "@wilm-ai/wilma-client";
import { WilmaAiError } from "./agent-data.js";
import { editConfig, loadConfig, type CliConfig, type ProxyRoute } from "./config.js";
import { readProxyExport } from "./proxy-export.js";
import type { Output } from "./index.js";

const failure = (message: string) => new NetworkError(message, { code: "PROXY_CONFIG" });
const usage = () => new WilmaAiError("invalid_argument", "Check the action and options with wilma config proxy --help. Never pass a token on the command line.");

function tenantHost(value: string) {
  const match = /^(?:https:\/\/)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?::443)?\/?$/i.exec(value);
  if (!match) throw usage();
  return match[1].toLowerCase();
}

function validate(route: ProxyRoute, host: string) {
  const invalid = failure("Check the saved gateway, credential source and upstream with wilma config proxy --help.");
  if (!route || typeof route.url !== "string" || !/^(https|wss):\/\/[^\s/@?#\\]+\/?$/.test(route.url)) throw invalid;
  let url: URL;
  try { url = new URL(route.url); } catch { throw invalid; }
  if (url.port === "0" || (url.protocol === "wss:" && host !== "*" && !/^[a-z0-9-]+\.inschool\.fi$/.test(host))) throw invalid;
  if (route.upstream !== undefined && (route.upstream !== "auto" || url.protocol !== "wss:")) throw invalid;
  if (typeof route.reference !== "string" || !["file", "helper", "env", "export"].includes(route.source)) throw invalid;
  if (route.source === "env" ? !/^[A-Za-z_][A-Za-z0-9_]*$/.test(route.reference) || route.reference.startsWith("WILMAI_PROXY")
    : !isAbsolute(route.reference)) throw invalid;
  return url.origin;
}

async function credential({ source, reference, url }: ProxyRoute, host: string) {
  if (source === "export") {
    const entry = await readProxyExport(reference);
    if (entry.url !== url || (entry.tenant && entry.tenant !== "directory" && entry.tenant !== host)) {
      throw failure("The agent file changed gateway or tenant. Verify the file and import again.");
    }
    return entry.token;
  }
  try {
    if (source === "env") return process.env[reference];
    const info = await stat(reference);
    if (!info.isFile() || (process.getuid && (info.mode & 0o022 || ![0, process.getuid()].includes(info.uid)))) throw Error();
    if (source === "file") {
      if (info.size > 4096) throw Error();
      return (await readFile(reference, "utf8")).replace(/\r?\n$/, "");
    }
    // A trusted executable prints one raw value. Never run a shell or forward Wilma credentials.
    const env = Object.fromEntries(["HOME", "PATH", "SystemRoot", "XDG_RUNTIME_DIR", "USER", "TMPDIR"]
      .map(key => [key, process.env[key]]));
    const result = promisify(execFile)(reference, [], { env, timeout: 10000, maxBuffer: 4096, killSignal: "SIGKILL" });
    result.child.stdin?.end();
    return (await result).stdout.replace(/\r?\n$/, "");
  } catch {
    // Subprocess diagnostics and file errors can contain credentials.
    throw failure(`Cannot read the proxy token from its ${source}. Check access and permissions for the service user.`);
  }
}

async function connect(route: ProxyRoute, host: string, checks?: string[]) {
  const endpoint = validate(route, host);
  const upstream = route.upstream ? process.env.HTTPS_PROXY || process.env.https_proxy : undefined;
  if (route.upstream && !upstream) throw failure("This saved proxy requires HTTPS_PROXY in the running service.");
  checks?.push("configuration");
  const token = await credential(route, host);
  if (!token || token.length > 2048) throw failure("Proxy token missing or too long. Check the configured credential source.");
  const transport = createProxyTransport(endpoint, token, upstream);
  checks?.push("credential");
  return transport;
}

// Share one credential lookup and pool across concurrent requests in a command.
// Long-lived MCP processes re-read both config and credentials for each tool call.
function scope(config?: CliConfig) {
  return { config: config ?? loadConfig(), pools: new Map<string, ReturnType<typeof connect>>() };
}
const scopes = new AsyncLocalStorage<ReturnType<typeof scope>>();
let command: ReturnType<typeof scope> | undefined;
export async function withProxyScope<T>(config: CliConfig, run: () => Promise<T>) {
  const current = scope(config);
  try {
    return await scopes.run(current, run);
  } finally {
    await Promise.allSettled([...current.pools.values()].map(async pool => (await pool).close()));
  }
}

export const savedTransport: typeof nodeTransport = async request => {
  const { config, pools } = scopes.getStore() ?? (command ??= scope());
  const { proxies } = await config;
  const url = new URL(request.url);
  const host = url.hostname;
  if (proxies === undefined) return nodeTransport(request);
  if (!proxies || typeof proxies !== "object" || Array.isArray(proxies)) throw failure("Invalid saved proxy settings.");
  const key = Object.hasOwn(proxies, host) ? host : "*";
  if (!Object.hasOwn(proxies, key)) return nodeTransport(request);
  if (url.protocol !== "https:" || url.port) throw failure("Saved proxy routes require HTTPS on port 443.");
  if (!pools.has(host)) pools.set(host, connect(proxies[key], host));
  return (await pools.get(host)!)(request);
};

export async function handleProxy([action = "status", ...args]: string[], out: Output) {
  const options = new Map<string, string>();
  const file = action === "import" ? args.shift() : undefined;
  if (action === "import" && (!file || file.startsWith("-"))) throw usage();
  while (args.length) {
    const key = args.shift()!;
    const value = args.shift();
    if (!value || value.startsWith("-") || options.has(key) ||
      !(key === "--tenant" || (action === "set" && ["--url", "--token-file", "--token-helper", "--token-env", "--upstream"].includes(key)))) throw usage();
    options.set(key, value);
  }
  const override = ["WILMAI_PROXY", "WILMAI_PROXY_TOKEN", "WILMAI_PROXY_UPSTREAM"].some(key => process.env[key] !== undefined);
  const config = await loadConfig();
  const proxies = config.proxies ?? {};
  const hosts = Object.keys(proxies);
  const selected = options.get("--tenant");
  const tenant = selected ? tenantHost(selected) : undefined;
  if (action === "status") {
    const keys = tenant ? [Object.hasOwn(proxies, tenant) ? tenant : "*"] : hosts;
    const routes = keys.filter(key => Object.hasOwn(proxies, key)).map(key => {
      const route = proxies[key];
      return { tenant: key === "*" ? "all" : key, url: validate(route, key), source: route.source, upstream: route.upstream ?? "direct" };
    });
    out.data({ routes, envOverride: override }, () => [
      ...(override ? ["WILMAI_PROXY overrides saved routes for all tenants."] : []),
      ...routes.map(r => `${r.tenant} → ${r.url} (token: ${r.source}, upstream: ${r.upstream})`),
      ...(!routes.length ? ["No saved proxy."] : []),
    ].join("\n"));
    return;
  }
  async function save(host: string | undefined, route: ProxyRoute) {
    route.url = validate(route, host ?? "*");
    await editConfig(current => { (current.proxies ??= {})[host ?? "*"] = route; });
    out.data({ status: "saved", tenant: host ?? "all", envOverride: override }, () => [
      `Saved for ${host ?? "all schools"} (CLI and local MCP).`,
      ...(file ? ["Keep the private agent file in place."] : []),
      ...(override ? ["Unset WILMAI_PROXY variables in the CLI first."] : []),
      `Run wilma config proxy doctor --tenant ${host ?? "HOST"}.`,
    ].join(" "));
  }
  if (file) {
    const reference = resolve(file);
    const entry = await readProxyExport(reference);
    const host = tenant ?? (entry.tenant === "directory" ? undefined : entry.tenant);
    if (!entry.tenant && !host) throw failure("Specify --tenant HOST for this older single-school export.");
    if (entry.tenant && entry.tenant !== "directory" && host !== entry.tenant) throw failure("The specified tenant differs from the agent file.");
    return save(host, { url: entry.url, source: "export", reference });
  }
  if (action === "set") {
    const sources = (["env", "helper", "file"] as const).filter(s => options.has("--token-" + s));
    if (sources.length !== 1 || !options.has("--url")) throw usage();
    const source = sources[0];
    const upstream = options.get("--upstream");
    if (upstream !== undefined && upstream !== "auto") throw usage();
    return save(tenant, { url: options.get("--url")!, source, reference: options.get("--token-" + source)!, upstream });
  }
  const sole = hosts.length === 1 ? hosts[0] : undefined;
  if (action === "remove") {
    const key = tenant ?? (Object.hasOwn(proxies, "*") ? "*" : sole);
    if (!key || !Object.hasOwn(proxies, key)) throw failure("No matching route. Check status and specify --tenant for an override.");
    await editConfig(current => { if (current.proxies) delete current.proxies[key]; });
    out.data({ status: "removed", tenant: key === "*" ? "all" : key, envOverride: override },
      () => `Removed the CLI route for ${key === "*" ? "all schools" : key}. Other saved routes remain in effect.`);
    return;
  }
  if (action !== "test" && action !== "doctor") throw usage();
  if (override) throw failure("Unset WILMAI_PROXY, WILMAI_PROXY_TOKEN and WILMAI_PROXY_UPSTREAM to check the saved route.");
  const inferred = sole === "*" ? process.env.WILMA_TENANT ?? config.profiles[0]?.tenantUrl : sole;
  const host = tenant ?? inferred;
  if (!host) throw failure("Specify --tenant HOST to choose one school for the connectivity check.");
  const target = tenantHost(host);
  const route = proxies[target] ?? proxies["*"];
  if (!route) throw failure("No saved proxy for this school. Check wilma config proxy status.");
  const checks: string[] = [];
  let transport: Awaited<ReturnType<typeof connect>> | undefined;
  try {
    transport = await connect(route, target, checks);
    const reply = await transport({ url: `https://${target}/login`, method: "GET", headers: {}, signal: AbortSignal.timeout(25000) });
    if (reply.body && typeof reply.body !== "string") await reply.body.cancel();
    // An HTTPS response proves both TLS handshakes and the actual tunnel.
    // Avoid a separate DNS or TLS probe that would bypass managed egress.
    checks.push("gateway_tls", route.url.startsWith("wss:") ? "websocket" : "connect", "tenant_tls");
    if (reply.status < 200 || reply.status >= 400) throw new NetworkError(`Tenant returned HTTP ${reply.status}. Check the school's network policy.`, { code: "PROXY_CONNECTION" });
    checks.push("tenant_http");
    const result = { status: "reachable", tenant: target, httpStatus: reply.status };
    if (action === "test") {
      out.data(result, () => `Reached ${target} through the saved proxy (HTTP ${reply.status}). No login attempted.`);
    } else {
      out.data({ ...result, checks }, () => `${checks.map(check => "✓ " + check).join("\n")}\nReached ${target} (HTTP ${reply.status}). No login attempted.`);
    }
  } catch (error) {
    if (action === "test") throw error;
    const stage = ["configuration", "credential", "tunnel"][checks.length] ?? "tenant_http";
    const message = error instanceof NetworkError ? [error.message, error.hint].filter(Boolean).join(" ") : "Check the connection and try again.";
    out.data({ status: "error", code: "network", tenant: target, checks, failed: stage, message },
      () => [...checks.map(check => "✓ " + check), `✗ ${stage}: ${message}`].join("\n"));
    process.exitCode = 1;
  } finally {
    await transport?.close();
  }
}
