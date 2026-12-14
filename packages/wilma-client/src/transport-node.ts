/* Node only. Keep the dispatcher local to Wilma requests. External downloads
 * use their own address checks, and npm/update requests stay independent. */
import { fetch, ProxyAgent } from "undici";
import { NetworkError } from "./network-error.js";
import type { WilmaRequest, WilmaReply, WilmaTransport } from "./transport.js";

async function send(request: WilmaRequest, dispatcher?: ProxyAgent): Promise<WilmaReply> {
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

/** One reusable HTTPS CONNECT pool per configuration. Only the proxy sees
 * its authorization header. Never include proxy settings in error messages. */
export function createProxyTransport(endpoint: string, token?: string): WilmaTransport & { close(): Promise<void> } {
  const invalid = () => new NetworkError("Invalid WilmAI proxy configuration. Use an HTTPS origin and supply any bearer token separately.", { code: "PROXY_CONFIG" });
  if (!/^https:\/\/[^\s/@?#\\]+\/?$/i.test(endpoint) || (token !== undefined && !/^[a-zA-Z0-9._~+/-]+=*$/.test(token))) throw invalid();
  let agent: ProxyAgent;
  try {
    const url = new URL(endpoint);
    if (url.protocol !== "https:" || !url.hostname || url.port === "0") throw invalid();
    agent = new ProxyAgent({
      uri: url.origin,
      proxyTls: { rejectUnauthorized: true },
      requestTls: { rejectUnauthorized: true },
      token: token ? `Bearer ${token}` : undefined,
    });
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
        { code: "PROXY_CONNECTION" },
      );
    }
  };
  return Object.assign(transport, { close: () => agent.close() });
}
