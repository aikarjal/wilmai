// End to end on loopback. A test-only Rust entry point replaces DNS with a
// local TLS Wilma fixture. No live credentials, cloud accounts or external calls.
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { connect as tlsConnect } from "node:tls";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const cli = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const relay = fileURLToPath(new URL("../../../apps/proxy/", import.meta.url));
const artifacts = execFileSync("cargo", ["test", "--locked", "--no-run", "--message-format=json"], { cwd: relay, encoding: "utf8" });
const binary = artifacts.trim().split("\n").map((line) => JSON.parse(line)).find((item) => item.executable && item.profile.test).executable;
const dir = mkdtempSync(join(tmpdir(), "wilmai-proxy-"));
const legacy = "b".repeat(64);
function manage(...args) {
  return execFileSync("python3", [join(dir, "proxyctl"), "token", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}
function issue(action, name) {
  const values = manage(action, name).trim().split("\n");
  assert.ok(values[0] === "WILMAI_PROXY=https://relay.example.org");
  assert.ok(/^WILMAI_PROXY_TOKEN=[0-9a-f]{64}$/.test(values[1]));
  return values[1].split("=")[1];
}
const school = "fixture.inschool.fi";
const calls = [];
let proxy, origin, mcp;
function certificate(name, alt) {
  const key = join(dir, name + ".key");
  const cert = join(dir, name + ".crt");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", "/CN=" + name, "-addext", "subjectAltName=" + alt, "-keyout", key, "-out", cert], { stdio: "ignore" });
  return { key: readFileSync(key), cert: readFileSync(cert) };
}
try {
  const outer = certificate("proxy", "DNS:localhost,IP:127.0.0.1");
  const inner = certificate("school", "DNS:" + school + ",DNS:localhost");
  const roots = join(dir, "roots.pem");
  writeFileSync(roots, Buffer.concat([outer.cert, inner.cert]));
  mkdirSync(join(dir, "secrets"));
  for (const [file, value] of Object.entries({ "fullchain.pem": outer.cert, "privkey.pem": outer.key, token: legacy })) {
    writeFileSync(join(dir, "secrets", file), value);
  }
  copyFileSync(join(relay, "proxyctl"), join(dir, "proxyctl"));
  writeFileSync(join(dir, ".env"), "WILMAI_PROXY_HOST=relay.example.org\n");
  execFileSync("python3", ["-c", "import runpy; runpy.run_path('proxyctl')['initialize']()"], { cwd: dir });
  const token = issue("create", "muse");
  const second = issue("create", "instinct");
  assert.equal(manage("list"), "instinct\nlegacy\nmuse\n");
  assert.throws(() => manage("create", "muse"));
  assert.throws(() => manage("create", "../bad"));
  assert.throws(() => manage("revoke", "unknown"));
  const credentials = [legacy, token, second];
  const saved = readFileSync(join(dir, "secrets/tokens"), "utf8");
  for (const value of credentials) assert.ok(!saved.includes(value));
  origin = createServer(inner, (req, res) => {
    assert.equal(req.headers["proxy-authorization"], undefined);
    for (const value of credentials) assert.ok(!JSON.stringify(req.headers).includes(value));
    calls.push(req.method + " " + req.url);
    if (req.url === "/login" && req.method === "GET") return res.end('<input name="SESSIONID" type="hidden" value="s">');
    if (req.url === "/login" && req.method === "POST") {
      res.writeHead(303, { Location: "/?checkcookie", "Set-Cookie": "Wilma2SID=fixture; Path=/; Secure" });
      return res.end();
    }
    assert.match(req.headers.cookie ?? "", /Wilma2SID=fixture/);
    if (req.url === "/?checkcookie") return res.end("home");
    if (req.url === "/api/v1/accounts/me/roles") {
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ payload: [{ type: "guardian", slug: "!1234", name: "Fixture Child" }] }));
    }
    res.writeHead(404).end();
  });
  await once(origin.listen(0, "127.0.0.1"), "listening");
  proxy = spawn(binary, ["--exact", "tests::loopback_fixture", "--ignored", "--nocapture"], {
    cwd: dir, env: { WILMAI_TENANT_HOST: school, FIXTURE_PORT: String(origin.address().port) },
  });
  let output = "";
  proxy.stderr.on("data", (chunk) => { output += chunk; });
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Fixture startup timed out")), 10000);
    proxy.once("exit", () => { clearTimeout(timer); reject(new Error("Fixture stopped")); });
    proxy.stdout.on("data", (chunk) => {
      output += chunk;
      const ready = output.match(/READY (\d+)/);
      if (ready) { clearTimeout(timer); resolve(ready[1]); }
    });
  });
  const env = {
    PATH: process.env.PATH, NODE_EXTRA_CA_CERTS: roots, WILMAI_NO_UPDATE_CHECK: "1", WILMAI_NO_BROWSER: "1",
    WILMAI_CONFIG_PATH: join(dir, "config.json"), WILMAI_PROXY: "https://localhost:" + port, WILMAI_PROXY_TOKEN: token,
    WILMA_TENANT: "https://" + school, WILMA_USERNAME: "fictional", WILMA_PASSWORD: "fixture-password",
  };
  async function run(extra, success = false) {
    const result = await promisify(execFile)(process.execPath, [cli, "students", "--debug", "--json"], {
      env: { ...env, ...extra }, timeout: 15000,
    }).catch((e) => e);
    assert.equal(result.killed ?? false, false);
    for (const secret of [...credentials, "fixture-password", "hidden-value"]) assert.ok(!(result.stdout + result.stderr).includes(secret));
    const body = JSON.parse(result.stdout);
    if (success) assert.equal(body.students[0].studentNumber, "1234");
    else assert.equal(body.status, "error");
    return body;
  }
  for (const endpoint of ["", "http://localhost", "https://user:hidden-value@localhost", "https://localhost/?hidden-value", "socks5://localhost"]) {
    assert.equal((await run({ WILMAI_PROXY: endpoint })).cause, "PROXY_CONFIG");
  }
  assert.equal((await run({ WILMAI_PROXY: undefined })).cause, "PROXY_CONFIG");
  assert.equal((await run({ WILMAI_PROXY_TOKEN: "hidden-value invalid" })).cause, "PROXY_CONFIG");
  // A direct fallback would reach this trusted local server and populate calls.
  assert.equal((await run({ WILMA_TENANT: "https://localhost:" + origin.address().port })).cause, "PROXY_CONNECTION");
  assert.equal((await run({ WILMA_TENANT: "http://localhost:" + origin.address().port })).cause, "PROXY_CONFIG");
  assert.equal((await run({ WILMAI_PROXY_TOKEN: "hidden-value" })).cause, "PROXY_CONNECTION");
  assert.equal((await run({ WILMA_TENANT: "https://other.invalid" })).cause, "PROXY_CONNECTION");
  // Trust only one of the two TLS peers. Both cases must fail closed.
  for (const peer of ["proxy", "school"]) {
    assert.equal((await run({ NODE_EXTRA_CA_CERTS: join(dir, peer + ".crt") })).cause, "PROXY_CONNECTION");
  }
  assert.deepEqual(calls, []);
  await run({}, true);
  await run({ WILMAI_PROXY_TOKEN: legacy }, true);
  manage("revoke", "legacy");
  assert.equal((await run({ WILMAI_PROXY_TOKEN: legacy })).cause, "PROXY_CONNECTION");
  const rotated = issue("rotate", "muse");
  credentials.push(rotated);
  assert.equal((await run({})).cause, "PROXY_CONNECTION");
  await run({ WILMAI_PROXY_TOKEN: rotated }, true);
  manage("revoke", "muse");
  assert.equal((await run({ WILMAI_PROXY_TOKEN: rotated })).cause, "PROXY_CONNECTION");
  assert.equal(manage("list"), "instinct\n");
  env.WILMAI_PROXY_TOKEN = second;
  const before = calls.length;
  mcp = new Client({ name: "proxy-test", version: "1" });
  await mcp.connect(new StdioClientTransport({ command: process.execPath, args: [cli, "mcp"], env, stderr: "pipe" }));
  const result = await mcp.callTool({ name: "wilma_account", arguments: {} });
  assert.ok(!result.isError);
  assert.ok(calls.length > before);
  assert.equal(calls.filter((c) => c === "POST /login").length, 1, "MCP reused the CLI session");
  await mcp.close();
  mcp = undefined;
  const held = [];
  function open() {
    const socket = tlsConnect({ host: "127.0.0.1", servername: "localhost", port: Number(port), ca: outer.cert });
    socket.setTimeout(8000, () => socket.destroy(new Error("Relay response timeout")));
    return socket;
  }
  async function tunnel(bearer, expected) {
    const socket = open();
    held.push(socket);
    await once(socket, "secureConnect");
    socket.write(`CONNECT ${school}:443 HTTP/1.1\r\nHost: ${school}\r\nProxy-Authorization: Bearer ${bearer}\r\n\r\n`);
    const [reply] = await once(socket, "data");
    assert.equal(reply.toString().split(" ")[1], String(expected));
  }
  try {
    const idle = open();
    const started = Date.now();
    await once(idle, "secureConnect");
    await once(idle, "close");
    assert.ok(Date.now() - started < 7500, "unauthenticated connection timed out");
    const another = issue("create", "calendar");
    credentials.push(another);
    for (let i = 0; i < 8; i++) await tunnel(second, 200);
    await tunnel(second, 429);
    await tunnel(another, 200);
  } finally {
    for (const socket of held) socket.destroy();
  }
  for (const value of [school, ...credentials, "hidden-value", "fixture-password", "127.0.0.1"]) assert.ok(!output.includes(value));
  console.log("proxy: CLI login, MCP resume, TLS checks, auth timeout, per-token limits, policy and redaction passed");
} finally {
  await mcp?.close();
  proxy?.kill();
  origin?.closeAllConnections();
  origin?.close();
  rmSync(dir, { recursive: true, force: true });
}
