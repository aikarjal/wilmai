// Applying for leave through the MCP tools, in one process: WilmAI applies only in Helsinki's Wilma, so its
// address is used here, and this file must never reach the real one. Requests end in school() below, and any
// connection from this process fails.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { finnishDateString, setDefaultTransport } from "@wilm-ai/wilma-client";
import { registerWrites } from "../dist/mcp-writes.js";

net.Socket.prototype.connect = () => { throw new Error("This test must not connect to anything"); };
await assert.rejects(fetch("https://nowhere.invalid"), error => /must not connect/.test(error.cause?.message), "the block works");

const temp = await mkdtemp(join(tmpdir(), "wilmai-leave-"));
for (const key of Object.keys(process.env)) if (/^WILMA/.test(key)) delete process.env[key];
Object.assign(process.env, {
  WILMAI_CONFIG_PATH: join(temp, "config.json"), WILMAI_NO_SESSION_CACHE: "1",
  WILMA_TENANT: "https://helsinki.inschool.fi", WILMA_USERNAME: "guardian", WILMA_PASSWORD: "pass", WILMAI_MCP_ACCESS: "read-write+leave",
});

const page = async (name, child) => (await readFile(new URL(`../../wilma-client/test/fixtures/synthetic/${name}`, import.meta.url), "utf8")).replaceAll("/!101/", `/!${child}/`);
const state = { posts: [], moved: false, answer: "saved" };
async function school({ url, method, body }) {
  const { pathname } = new URL(url);
  const reply = (text, status = 200, headers = {}, setCookies = []) => ({ status, headers: new Headers({ "content-type": "text/html", ...headers }), setCookies, body: text });
  if (pathname === "/login" && method === "GET") return reply('<input type="hidden" name="SESSIONID" value="s">');
  if (pathname === "/login") return reply("ok", 200, {}, ["Wilma2SID=test; Path=/"]);
  if (pathname === "/api/v1/accounts/me/roles") {
    return reply(JSON.stringify({ payload: [["123", "Test Child"], ["456", "Test Sibling"]].map(([n, name]) => ({ type: "guardian", slug: `!${n}`, name })) }));
  }
  const [, child, path] = /^\/!(123|456)(\/.*)$/.exec(pathname) ?? [];
  if (path === "/") return reply("<body>Student</body>");
  if (path === "/decisions" && state.moved && child === "123") return reply("", 302, { location: "/!456/decisions" });
  if (path === "/decisions") {
    const list = await page("applications-en.html", child);
    const row = '<tr><td>Kalevan koulu</td><td>A1 Exemption from schoolwork</td><td>21.12.2026</td><td><a href="/x"></a></td><td></td><td></td></tr>';
    return reply(state.posts.length && state.answer === "listed" ? list.replace("<tbody>", "<tbody>" + row) : list);
  }
  if (path !== "/forms/41/new") return reply("", 404);
  const form = await page("leave-form-en.html", child);
  if (method === "GET") return reply(form);
  const sent = new URLSearchParams(body);
  state.posts.push([child, Object.fromEntries(sent)]);
  if (state.answer !== "saved") return reply(form);
  return reply(form.replace('id="EditId" value="0"', 'id="EditId" value="777"')
    .replace(/(name="(pfield90[12])" id="[^"]*" value=)""/g, (_, input, field) => `${input}"${sent.get(field)}"`)
    .replace(/(<textarea[^>]*>)/, tag => tag + sent.get("pfield903")));
}
setDefaultTransport(school);

const day = n => new Date(Date.parse(`${finnishDateString()}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const server = new McpServer({ name: "test", version: "1" });
const refresh = registerWrites(server, new AbortController().signal);
const client = new Client({ name: "test", version: "1" });
try {
  await refresh();
  const [here, there] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(here), client.connect(there)]);
  const account = "https://helsinki.inschool.fi|guardian";
  const call = async (tool, args = {}) => {
    const result = await client.callTool({ name: tool, arguments: { account, student: "123", ...args } });
    return { isError: result.isError === true, text: result.content[0].text };
  };
  const leave = { from: day(30), to: day(31), reason: "Family trip" };
  const apply = (change = {}) => call("wilma_apply_leave", { ...leave, ...change });

  const options = await call("wilma_leave_options");
  assert.equal(options.isError, false, options.text);
  const form = JSON.parse(options.text);
  assert.deepEqual([form.form, form.guardian, form.waiting], ["Exemption from schoolwork", "Liisa Virtanen", 1]);
  assert.doesNotMatch(options.text, /page-key|pfield|A1B2/);

  for (const change of [{ to: day(29) }, { from: day(-2) }, { reason: " " }, { student: "999" }, { account: "another" }]) {
    assert.equal((await apply(change)).isError, true, JSON.stringify(change));
  }
  // Wilma leads to the sibling's page: nothing is sent for either child.
  state.moved = true;
  const moved = await apply();
  assert.ok(moved.isError && /^Nothing submitted\. .*isn't this child's/.test(moved.text), moved.text);
  state.moved = false;
  // Read and write without leave, as every grant before it: also for a client that still lists the tool.
  process.env.WILMAI_MCP_ACCESS = "read-write";
  const old = await apply();
  assert.ok(old.isError && /doesn't cover applications for leave.*Nothing submitted/.test(old.text), old.text);
  process.env.WILMAI_MCP_ACCESS = "read-write+leave";
  assert.deepEqual(state.posts, []);

  const applied = await apply();
  assert.equal(applied.isError, false, applied.text);
  const { status, notice, student } = JSON.parse(applied.text);
  assert.deepEqual([status, student], ["confirmed", "Test Child"]);
  assert.match(notice, /these days and this reason/);
  const [[child, sent]] = state.posts;
  assert.deepEqual([child, sent.pfield901, sent.pfield903], ["123", leave.from.split("-").reverse().join("."), leave.reason]);

  // One more application on the list proves nothing about these days. Each is sent once.
  state.answer = "listed";
  const unsure = await apply();
  assert.ok(unsure.isError && /may have reached Wilma.*Check Wilma.*Do not retry/.test(unsure.text), unsure.text);
  assert.equal(state.posts.length, 2);
  console.log("mcp-leave: all assertions passed");
} finally {
  await client.close();
  await rm(temp, { recursive: true, force: true });
}
