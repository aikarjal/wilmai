/* Node only. Keep the dispatcher local to Wilma requests. External downloads
 * use their own address checks, and npm/update requests stay independent. */
import { fetch, ProxyAgent, type Dispatcher } from "undici";
import { websocketAgent } from "./websocket-agent.js";
import { NetworkError } from "./network-error.js";
import type { WilmaRequest, WilmaReply, WilmaTransport } from "./transport.js";

async function send(request: WilmaRequest, dispatcher?: Dispatcher): Promise<WilmaReply> {
  const resp = await fetch(request.url, {
    method: request.method,
    headers: request.headers,
    body: request.body,
    signal: request.signal,
    redirect: "manual",
    dispatcher,
  });
  const headers = resp.headers as unknown as Headers & { getSetCookie?: () => string[] };
  const setCookies = headers.getSetCookie?.() ?? [resp.headers.get("set-cookie")].filter((c): c is string => Boolean(c));
  return {
    status: resp.status,
    headers,
    setCookies,
    body: resp.body as unknown as ReadableStream<Uint8Array> | null,
  };
}

export const nodeTransport: WilmaTransport = (request) => send(request);

// Only return fixed advice. Neither upstream response text nor error objects
// are safe to send to a console, an agent or an MCP client.
function proxyHint(error: unknown): string {
  const cause = (error as Error | undefined)?.cause as
    (NodeJS.ErrnoException & { proxyCode?: string; proxyStatus?: number }) | undefined;
  const code = cause?.proxyCode || cause?.code || "";
  const status = cause?.proxyStatus || Number(/^Proxy response \((\d{3})\) !== 200 when HTTP Tunneling$/.exec(cause?.message ?? "")?.[1]);
  if (status === 401 || status === 407) return "Check the gateway token, vault header and any upstream authentication.";
  if (status === 403) return "Check that the gateway allows this exact school hostname.";
  if (status === 429) return "Connection limit reached. Wait before retrying and reduce parallel requests.";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "Check DNS for the gateway or configured outbound proxy.";
  if (/CERT|TLS|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code)) return "Check both TLS certificate chains and the runtime trust store. Keep verification enabled.";
  if (code === "ECONNREFUSED" || code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT") return "Check the gateway port, firewall and outbound proxy.";
  return "Check gateway reachability, token, transport and tenant allowlist.";
}

/** One reusable CONNECT or WebSocket pool per configuration. Only the proxy sees
 * its authorization header. Never include proxy settings in error messages. */
export function createProxyTransport(endpoint: string, token?: string, upstream?: string): WilmaTransport & { close(): Promise<void> } {
  const invalid = () => new NetworkError("Invalid WilmAI proxy configuration. Use an HTTPS or WSS origin and supply the token separately.", { code: "PROXY_CONFIG" });
  if (!/^(https|wss):\/\/[^\s/@?#\\]+\/?$/i.test(endpoint)) throw invalid();
  let agent: Dispatcher;
  try {
    const url = new URL(endpoint);
    if (!url.hostname || url.port === "0") throw invalid();
    if (url.protocol === "wss:") {
      if (!token || token.length > 2048 || !/^[a-zA-Z0-9._~+/:=-]+$/.test(token)) throw invalid();
      agent = websocketAgent(url.origin, token, upstream);
    } else {
      if (upstream !== undefined || (token !== undefined && !/^[a-zA-Z0-9._~+/-]+=*$/.test(token))) throw invalid();
      agent = new ProxyAgent({
        uri: url.origin,
        proxyTls: { rejectUnauthorized: true },
        requestTls: { rejectUnauthorized: true },
        token: token ? `Bearer ${token}` : undefined,
      });
    }
  } catch {
    throw invalid();
  }
  const transport: WilmaTransport = async (request) => {
    if (new URL(request.url).protocol !== "https:") {
      throw new NetworkError("The configured proxy requires an HTTPS Wilma address.", { code: "PROXY_CONFIG" });
    }
    try {
      return await send(request, agent);
    } catch (error) {
      if (request.signal?.aborted) throw request.signal.reason;
      // Do not surface arbitrary proxy response details, credentials or URLs.
      throw new NetworkError(
        "Could not reach Wilma through the HTTPS proxy. Check the proxy token, certificates and allowed destinations.",
        { code: "PROXY_CONNECTION", hint: proxyHint(error) },
      );
    }
  };
  return Object.assign(transport, { close: () => agent.close() });
}
