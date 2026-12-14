// WilmAI's programs on one computer share one Wilma session through the
// session store: a running MCP server (an assistant's connector) continues a
// session another program saved (the desktop app, a CLI command) instead of
// logging in, which would end that program's session.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const tempDirectory = await mkdtemp(join(tmpdir(), "wilmai-shared-"));
const cliPath = resolve(new URL("../dist/index.js", import.meta.url).pathname);

// A Wilma with one live session per account: a login ends the previous one.
const wilma = { loginPosts: 0, currentSid: null, sidCounter: 0 };
const server = createServer(async (req, res) => {
  const send = (status, type, body, headers = {}) => {
    res.writeHead(status, { "Content-Type": type, ...headers });
    res.end(body);
  };
  const sid = /Wilma2SID=(\w+)/.exec(req.headers.cookie ?? "")?.[1] ?? null;
  const live = sid !== null && sid === wilma.currentSid;
  let body = "";
  for await (const chunk of req) body += chunk;
  if (req.method === "GET" && req.url === "/login") return send(200, "text/html", '<input type="hidden" name="SESSIONID" value="s">');
  if (req.method === "POST" && req.url === "/login") {
    wilma.loginPosts += 1;
    wilma.currentSid = String(++wilma.sidCounter);
    return send(303, "text/plain", "", { Location: `${wilma.url}/?checkcookie`, "Set-Cookie": `Wilma2SID=${wilma.currentSid}; Path=/` });
  }
  if (req.url === "/?checkcookie") return send(200, "text/html", "<html>home</html>");
  if (req.url === "/api/v1/accounts/me/roles") return send(!sid ? 401 : live ? 200 : 403, "application/json", live ? '{"payload":[]}' : "");
  if (req.method === "GET" && req.url === "/") {
    if (!live) return send(302, "text/plain", "", { Location: `${wilma.url}/login` });
    return send(200, "text/html", '<a href="/!1/">Lapsi Yksi</a>');
  }
  send(404, "text/plain", `Unexpected ${req.method} ${req.url}`);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
wilma.url = `http://127.0.0.1:${server.address().port}`;

const configPath = join(tempDirectory, "config.json");
const sessionsPath = join(tempDirectory, "wilmai-sessions.json");
const env = { ...process.env, WILMAI_CONFIG_PATH: configPath, WILMAI_NO_BROWSER: "1", WILMAI_NO_UPDATE_CHECK: "1" };
for (const key of ["WILMA_TENANT", "WILMA_USERNAME", "WILMA_PASSWORD", "WILMA_TOTP_SECRET", "WILMAI_NO_SESSION_CACHE"]) delete env[key];
const run = (args, extra = {}) =>
  new Promise((done) => execFile(process.execPath, [cliPath, ...args], { env: { ...env, ...extra } }, (error, stdout) => done({ code: error ? error.code : 0, stdout })));
const key = createHash("sha256").update(`${wilma.url}\nparent\nright`).digest("hex");
const v2key = createHash("sha256").update(`wilmai-session-v2\n${wilma.url}\nparent`).digest("hex");
const all = () => readFile(sessionsPath, "utf8").then(JSON.parse);
const stored = async () => (await all())[v2key];
const storedSid = async () => JSON.parse((await stored()).state).cookies.find((c) => c.key === "Wilma2SID").value;

/** Another program (the desktop app) logs in and saves its session in the shared store. */
async function anotherProgramLogsIn() {
  wilma.loginPosts += 1;
  wilma.currentSid = String(++wilma.sidCounter);
  const state = JSON.stringify({ cookies: [{ key: "Wilma2SID", value: wilma.currentSid, domain: "127.0.0.1", path: "/", hostOnly: true }] });
  const all = JSON.parse(await readFile(sessionsPath, "utf8").catch(() => "{}"));
  all[key] = { state, savedAt: Date.now(), by: "home" };
  await writeFile(sessionsPath, JSON.stringify(all));
}

let mcp;
try {
  assert.equal(JSON.parse((await run(["login", "--tenant", wilma.url, "--username", "parent", "--json"], { WILMA_PASSWORD: "right" })).stdout).status, "ok");
  assert.equal(wilma.loginPosts, 1);
  assert.equal((await stored()).by, "cli", "each saved session names the program that saved it");

  mcp = new Client({ name: "test-client", version: "0.0.0" });
  await mcp.connect(new StdioClientTransport({ command: process.execPath, args: [cliPath, "mcp"], env, stderr: "pipe" }));
  const account = async () => {
    const result = await mcp.callTool({ name: "wilma_account", arguments: {} });
    assert.ok(!result.isError, JSON.stringify(result.content));
  };
  await account();
  assert.equal(wilma.loginPosts, 1, "the connector continues the saved session");

  // An older desktop app logs in and saves only v1: the connector continues it on its next call, no login.
  await anotherProgramLogsIn();
  const appSid = wilma.currentSid;
  await account();
  assert.equal(wilma.loginPosts, 2, "no login by the connector");
  assert.equal(wilma.currentSid, appSid, "the app's session is still the live one");

  assert.deepEqual(Object.keys(await all()), [v2key], "MCP migrated the older app's session");
  assert.equal((await stored()).by, "home");

  // A CLI command meanwhile: the same session, no login.
  assert.equal((await run(["students", "--json"])).code, 0);
  assert.equal(wilma.loginPosts, 2);

  // Wilma ended that one too (a login on the phone) and nothing newer is saved: the connector logs in and saves it for the others.
  wilma.currentSid = "phone";
  await account();
  assert.equal(wilma.loginPosts, 3, "now a login is the only way");
  // Saved in the background right after the login.
  for (let i = 0; i < 50 && (await storedSid()) !== wilma.currentSid; i += 1) await new Promise((r) => setTimeout(r, 20));
  assert.equal(await storedSid(), wilma.currentSid, "and its session is saved for the other programs");
  assert.equal((await stored()).by, "mcp");

  assert.deepEqual(Object.keys(await all()), [v2key], "MCP saves only v2");

  // A newer Home saves under v2 only. The CLI continues it without a login.
  wilma.loginPosts += 1;
  wilma.currentSid = String(++wilma.sidCounter);
  const newer = await all();
  newer[v2key] = { state: JSON.stringify({ cookies: [{ key: "Wilma2SID", value: wilma.currentSid, domain: "127.0.0.1", path: "/", hostOnly: true }] }), savedAt: Date.now(), by: "home" };
  await writeFile(sessionsPath, JSON.stringify(newer));
  const logins = wilma.loginPosts;
  assert.equal((await run(["students", "--json"])).code, 0);
  assert.equal(wilma.loginPosts, logins, "found under the new label: no login");

  await writeFile(sessionsPath, JSON.stringify({ [key]: newer[v2key] }));
  assert.equal((await run(["students", "--json"])).code, 0);
  assert.deepEqual(await all(), newer, "a file login promotes a v1-only session");
  assert.equal(wilma.loginPosts, logins);

  // An environment login upgrades a cache from 2.5.0 without another login.
  const credentials = { WILMA_TENANT: wilma.url, WILMA_USERNAME: "Parent", WILMA_PASSWORD: "right" };
  const useEnvironment = async () => assert.equal((await run(["students", "--json"], credentials)).code, 0);
  const other = { state: "another login", savedAt: Date.now() };
  const current = newer[v2key];
  const stale = { ...current, state: "stale", savedAt: current.savedAt - 1000 };
  for (const previous of [{ [key]: current }, { [key]: stale, [v2key]: current }, { [key]: current, [v2key]: stale }]) {
    await writeFile(sessionsPath, JSON.stringify({ ...previous, other }));
    await useEnvironment();
    assert.deepEqual(await all(), { [v2key]: current, other }, "keep the newest session, including its age and owner, and remove only this v1");
    assert.equal(wilma.loginPosts, logins);
  }
  // A fresh login and a re-login after expiry must both write only v2.
  await rm(sessionsPath);
  await useEnvironment();
  assert.deepEqual(Object.keys(await all()), [v2key]);
  await useEnvironment();
  assert.equal(wilma.loginPosts, logins + 1, "the environment login reuses v2");
  wilma.currentSid = "phone";
  await useEnvironment();
  assert.equal(wilma.loginPosts, logins + 2);
  assert.deepEqual(Object.keys(await all()), [v2key]);

  const { passwordLoginKeys } = await import("../dist/session-keys.js");
  assert.notEqual(passwordLoginKeys(wilma.url, "Parent", "right").poolKey, passwordLoginKeys(wilma.url, "Parent", "changed").poolKey);

  // Concurrent lookups of different logins must not undo each other's migrations.
  process.env.WILMAI_CONFIG_PATH = join(tempDirectory, "unit", "config.json");
  const { fileSessionStore } = await import("../dist/session-store.js");
  await fileSessionStore.save("a", "first");
  await fileSessionStore.save("b", "second");
  await Promise.all([fileSessionStore.load("one", "a"), fileSessionStore.load("two", "b")]);
  assert.equal(await fileSessionStore.load("one"), "first");
  assert.equal(await fileSessionStore.load("two"), "second");
  assert.equal(await fileSessionStore.load("a"), null);
  assert.equal(await fileSessionStore.load("b"), null);
  const unitPath = join(tempDirectory, "unit", "wilmai-sessions.json");
  const tied = { old: { state: "v1", savedAt: current.savedAt }, new: current };
  await writeFile(unitPath, JSON.stringify(tied));
  process.env.WILMAI_NO_SESSION_CACHE = "1";
  try {
    assert.equal(await fileSessionStore.load("new", "old"), null);
    await fileSessionStore.save("new", "disabled", "old");
    assert.deepEqual(JSON.parse(await readFile(unitPath, "utf8")), tied, "disabled caching skips migration and writes");
  } finally {
    delete process.env.WILMAI_NO_SESSION_CACHE;
  }
  assert.equal(await fileSessionStore.load("new", "old"), current.state, "v2 wins a tie");
  assert.deepEqual(JSON.parse(await readFile(unitPath, "utf8")), { new: current });
  await writeFile(unitPath, JSON.stringify({ old: { state: "expired", savedAt: 1 } }));
  assert.equal(await fileSessionStore.load("new", "old"), null);
  assert.deepEqual(JSON.parse(await readFile(unitPath, "utf8")), {}, "remove an expired v1 without reviving it");
  await fileSessionStore.save("old", "written by another version after lookup");
  await fileSessionStore.save("new", "fresh", "old");
  assert.equal(await fileSessionStore.load("old"), null);
  assert.equal(await fileSessionStore.load("new"), "fresh");
  await Promise.all([
    fileSessionStore.save("new", "first"),
    fileSessionStore.save("new", "second"),
    fileSessionStore.remove("new"),
  ]);
  assert.equal(await fileSessionStore.load("new"), null, "pending saves cannot undo sign-out");
  console.log("shared-session: all assertions passed");
} finally {
  await mcp?.close().catch(() => {});
  server.close();
  await rm(tempDirectory, { recursive: true, force: true });
}
