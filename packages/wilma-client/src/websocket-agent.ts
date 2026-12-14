import { connect as tlsConnect } from "node:tls";
import { Agent } from "undici";
import { HttpsProxyAgent } from "https-proxy-agent";
import WebSocket, { createWebSocketStream } from "ws";

/** The outer connection authenticates the relay. The inner TLS socket
 * authenticates the school before Undici can send cookies or login data. */
export function websocketAgent(origin: string, token: string, upstream?: string): Agent {
  if (upstream !== undefined && !/^https?:\/\/[^\s/?#\\]+\/?$/i.test(upstream)) throw new Error("Invalid upstream");
  const agent = upstream === undefined ? undefined : new HttpsProxyAgent(upstream, { rejectUnauthorized: true });
  return new Agent({
    connections: 4,
    keepAliveTimeout: 1000,
    keepAliveMaxTimeout: 2000,
    connect({ hostname, protocol, port }, callback) {
      const error = Object.assign(new Error("WebSocket connection failed"), { proxyStatus: 0, proxyCode: "" });
      if (protocol !== "https:" || (port && port !== "443") || !/^[a-z0-9-]+\.inschool\.fi$/.test(hostname)) {
        callback(error, null);
        return;
      }
      const ws = new WebSocket(`${origin}/v1/tunnel/${hostname}:443`, {
        agent, headers: { "X-Wilma-Proxy-Token": token },
        rejectUnauthorized: true, followRedirects: false, perMessageDeflate: false,
        maxPayload: 65536, handshakeTimeout: 12000,
      });
      const timer = setTimeout(fail, 20000);
      let settled = false;
      function fail() {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        ws.terminate();
        callback(error, null);
      }
      ws.once("unexpected-response", (_request, response) => {
        error.proxyStatus = response.statusCode ?? 0;
        response.destroy();
        fail();
      });
      function connectionError(cause: NodeJS.ErrnoException) {
        error.proxyCode = cause.code ?? "";
        fail();
      }
      ws.once("error", connectionError);
      ws.once("close", fail);
      ws.once("open", () => {
        if (settled) return;
        const stream = createWebSocketStream(ws);
        const socket = tlsConnect({
          socket: stream, servername: hostname, rejectUnauthorized: true,
          ALPNProtocols: ["http/1.1"],
        });
        stream.on("error", () => socket.destroy(error));
        socket.once("close", () => ws.terminate());
        socket.once("error", connectionError);
        socket.once("secureConnect", () => {
          if (settled) return socket.destroy();
          settled = true;
          clearTimeout(timer);
          callback(null, socket);
        });
      });
    },
  });
}
