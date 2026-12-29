// End-to-end stdio MCP against a synthetic school. A stub desktop launcher captures
// private browser URLs separately, exactly where the user's browser would see them.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { invitationSlots } from "../dist/agent-data.js";
import { startLoginServer } from "../dist/login-server.js";

// All slots use the same clock, including when a deadline passes during a read.
{
  const now = new Date("2035-01-10T12:00:00Z");
  const later = new Date("2035-01-11T12:00:00Z");
  const earlier = new Date("2035-01-09T12:00:00Z");
  const slot = { id: "1", start: later, wilmaState: "available", maxPeople: 1, peopleCount: 0 };
  const invite = { canDecline: true, declined: false, slots: [
    { ...slot, enrollEnd: later },
    { ...slot, id: "2", peopleCount: 1 },
    { ...slot, id: "3", enrollStart: later },
    { ...slot, id: "4", enrollEnd: earlier },
  ] };
  const available = invitationSlots(invite, now);
  assert.deepEqual(available.slots.map(s => s.state), ["open", "full", "not-yet", "closed"]);
  assert.equal(available.open, 1);
  assert.equal(available.slots[0].enrollEnd, later);
  assert.equal(available.slots[1].peopleCount, 1);
  assert.equal(available.slots[2].enrollStart, later);
  assert.equal(invite.slots[0].state, undefined);
  const chosen = { ...slot, id: "5", selected: true, wilmaState: "selected-cancellable", cancelUntil: later };
  const booked = invitationSlots({ ...invite, slots: [chosen, slot] }, now);
  assert.deepEqual(booked.slots.map(s => s.state), ["chosen", "taken"]);
  assert.equal(booked.open, 0);
  assert.equal(booked.slots[0].cancelUntil, later);
  assert.equal(invitationSlots({ slots: [chosen] }, new Date("2035-01-12")).slots[0].state, "chosen-locked");
  const other = invitationSlots({ slots: [{ ...slot, selectedByOther: "Another guardian" }, { ...slot, id: "2" }] }, now);
  assert.deepEqual(other.slots.map(s => s.state), ["chosen-by-other", "taken"]);
  assert.equal(other.slots[0].selectedByOther, "Another guardian");
}

const day = n => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const temp = await mkdtemp(join(tmpdir(), "wilmai-writes-"));
const config = join(temp, "config.json");
const browser = join(temp, "browser");
const name = "wilma_answer_invitation";
const state = { role: "guardian", selected: false, declined: false, start: "2035-01-15 17:00", posts: [], silent: false };
const school = createServer(async (req, res) => {
  const json = data => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(data)); };
  if (req.url === "/login" && req.method === "GET") return res.end('<input type="hidden" name="SESSIONID" value="s">');
  if (req.url === "/login") {
    res.setHeader("Set-Cookie", "Wilma2SID=test; Path=/");
    return res.end("ok");
  }
  if (req.url === "/api/v1/accounts/me/roles") return json({ payload: [{ type: state.role, slug: "!123", name: "Test Child" }] });
  if (req.url === "/!123/messages/42?format=json") {
    const event = { EventID: 7, Start: state.start, End: "2035-01-15 18:00", State: state.selected ? "selected-cancellable" : "available",
      CanDismissEvent: true, IsDismissed: state.declined, Info: "<img src=x>" };
    return json({ messages: [{ Id: 42, Subject: "Family meeting", TimeStamp: "2026-10-01 10:00", IsEvent: true, EventData: { MustApply: true, Events: [event] } }] });
  }
  if (req.url === "/!123/messages/42") {
    res.setHeader("Content-Type", "text/html");
    return res.end('<form id="appointment"><input type="hidden" name="formkey" value="test"></form>');
  }
  if (req.method === "POST" && /^\/!123\/messages\/apply\/?$/.test(req.url)) {
    let data = "";
    for await (const chunk of req) data += chunk;
    const action = new URLSearchParams(data).get("action");
    state.posts.push(action);
    if (!state.silent) {
      state.selected = action === "apply";
      state.declined = action === "dismiss";
    }
    return json({ resultmessage: { message: "OK" } });
  }
  const html = data => { res.setHeader("Content-Type", "text/html"); res.end(data); };
  const path = req.url.replace(/^\/!123/, "");
  if (path === "/") return html("<body>Student</body>");
  if (path === "/messages/recipients") return html('<button class="recipient-block" data-source="/!123/messages/compose?r_teacher=55">Test Teacher</button>');
  if (path === "/messages/list/outbox") return json({ Messages: state.outbox ?? [] });
  if (path === "/messages/45?format=json" || path === "/messages/46?format=json") {
    return json({ messages: [{ Id: Number(path.slice(10,12)), Subject: "Question", Sender: "Test Teacher", TimeStamp: "2026-10-01 10:00", ReplyList: state.replies ?? [] }] });
  }
  if (path === "/messages/45") return html('<a href="/!123/messages/compose?replyid=45">Reply</a>');
  if (path === "/messages/46") return html('<form id="quickreply-form" action="/!123/messages/collatedreply/46"><textarea name="bodytext"></textarea><button type="submit" name="quickbtn">Send</button></form>');
  if (path === "/messages/compose?r_teacher=55" || path === "/messages/compose?replyid=45") {
    return html(`<form action="/!123/messages/compose"><input type="hidden" name="formkey" value="secret">
      <input type="text" name="Subject" value="${path.includes("replyid") ? "Re: Question" : ""}">
      <span class="recipient-item"><span>Test Teacher</span><input type="hidden" name="r_teacher" value="55"></span>
      <textarea name="BodyText"></textarea><button type="submit" name="addsavebtn">Send</button></form>`);
  }
  if (path === "/attendance/report") {
    if (state.onReport) await state.onReport();
    return html(`<form action="/!123/attendance/savereport"><input type="hidden" name="formkey" value="secret">
      <input type="hidden" name="ReportDate" value="46302">
      <select name="type"><option value="83">Terveydellinen syy</option></select>
      <input type="text" name="text"><button type="submit" name="savebtn">Send</button></form>`);
  }
  if (req.method === "POST") {
    let data = "";
    for await (const chunk of req) data += chunk;
    const fields = new URLSearchParams(data);
    state.posts.push(path);
    state.last = Object.fromEntries(fields);
    if (path === "/attendance/savereport") return html('<div class="alert alert-success">Saved</div>');
    if (path === "/messages/compose") {
      state.outbox ??= [];
      state.outbox.push({ Id: 800 + state.outbox.length, Subject: fields.get("Subject"), TimeStamp: "2026-10-01 10:00" });
      return html("Sent");
    }
    if (path === "/messages/collatedreply/46") {
      state.replies = [{ Id: 10, Sender: "Test", TimeStamp: "2026-10-01 10:00", ContentHtml: fields.get("bodytext") }];
      return html("Sent");
    }
  }
  res.writeHead(404).end();
});
await new Promise(r => school.listen(0, "127.0.0.1", r));
const tenantUrl = `http://127.0.0.1:${school.address().port}`;
const clients = [];
const text = result => result.content[0].text;
const post = (url, body, origin = new URL(url).origin) => fetch(url, {
  method: "POST", headers: { Origin: origin, "Content-Type": typeof body === "string" ? "text/plain" : "application/json" },
  body: typeof body === "string" ? body : JSON.stringify(body),
});
async function connect(extra = {}) {
  const env = { ...process.env, WILMAI_CONFIG_PATH: config, WILMAI_NO_UPDATE_CHECK: "1",
    PATH: temp + ":" + process.env.PATH, DISPLAY: ":0", MOCK_BROWSER: browser };
  for (const key of ["WILMAI_MCP_ACCESS", "WILMAI_NO_BROWSER", "WILMA_TENANT", "WILMA_USERNAME", "WILMA_PASSWORD", "WILMA_TOTP_SECRET"]) delete env[key];
  const client = new Client({ name: "test", version: "1" });
  clients.push(client);
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [resolve("dist/index.js"), "mcp"], env: { ...env, ...extra }, stderr: "pipe",
  }));
  return client;
}
async function launched() {
  for (let i = 0; i < 250; i++) {
    const url = await readFile(browser, "utf8").catch(() => "");
    if (url.trim()) {
      await rm(browser);
      return url.trim();
    }
    await sleep(20);
  }
  throw new Error("Missing browser launch");
}
const find = async client => (await client.listTools()).tools.find(t => t.name === name);
try {
  const plain = await startLoginServer();
  try {
    assert.equal((await post(plain.url + "api/permissions", { id: "x", allow: true })).status, 403);
  } finally { plain.close(); }

  if (process.platform !== "win32") {
    for (const cmd of ["open", "xdg-open"]) await writeFile(join(temp, cmd), '#!/bin/sh\necho "$1" > "$MOCK_BROWSER"\n', { mode: 0o700 });
    const client = await connect();
    const call = (tool, args = {}) => client.callTool({ name: tool, arguments: args });
    assert.equal(await find(client), undefined);
    const login = await call("wilma_login");
    assert.doesNotMatch(text(login), /127\.0\.0\.1/);
    const url = await launched();
    const page = await (await fetch(url)).text();
    assert.match(page, /MANAGE_PERMISSIONS = true/);
    const api = (path, data) => post(url + "api/" + path, data).then(r => r.json());
    const creds = { tenantUrl, username: "test", password: "pass" };
    const saved = await api("login", creds);
    assert.equal(saved.status, "ok", JSON.stringify(saved));
    const { id } = saved.accounts[0];
    const grant = allow => api("permissions", { id, allow });
    const readInvite = async () => JSON.parse(text(await call("wilma_read_message", { id: 42, student: "123" }))).message;
    const meeting = await readInvite();
    const [slot] = meeting.invitation.slots;
    assert.equal(meeting.invitation.open, 1);
    assert.equal(meeting.invitation.canDecline, true);
    assert.equal(slot.state, "open");
    assert.equal(slot.wilmaState, "available");
    assert.equal(slot.start, "2035-01-15T17:00:00+02:00");
    assert.deepEqual(state.posts, [], "read-only login can see availability without submitting");
    assert.equal(await find(client), undefined);
    assert.equal((await post(url + "api/permissions", { id, allow: true }, "https://example.org")).status, 403);
    assert.equal((await grant("true")).status, "error");
    assert.equal((await grant(true)).accounts[0].writeAccess, true);
    assert.equal((await find(client)).annotations.destructiveHint, true);
    const account = JSON.parse(text(await call("wilma_account"))).wilmas[0].writeAccount;
    assert.equal(account, id);
    const env = await connect({ WILMA_TENANT: tenantUrl, WILMA_USERNAME: "test", WILMA_PASSWORD: "pass" });
    assert.equal(await find(env), undefined);
    const headless = await connect({ WILMAI_NO_BROWSER: "1" });
    assert.ok(await find(headless), "saved grant works unattended");
    const second = await connect();
    assert.ok(await find(second), "grant survives restart");
    const apply = { id: meeting.wilmaId, account, student: "123", action: "apply", slotId: slot.id, expectedStart: slot.start };
    const decline = { id: 42, account, student: "123", action: "decline" };
    for (const change of [{ account: "different" }, { student: "999" }, { expectedStart: "wrong" }, { slotId: "8" }]) {
      assert.equal((await call(name, { ...apply, ...change })).isError, true);
    }
    state.role = "student";
    assert.equal((await call(name, apply)).isError, true);
    state.role = "guardian";
    const ok = async (tool, args) => {
      const result = await call(tool, { account, student: "123", ...args });
      assert.ok(!result.isError, text(result));
      return JSON.parse(text(result));
    };
    const denied = async (tool, args) => {
      const n = state.posts.length;
      const result = await call(tool, { account, student: "123", ...args });
      assert.ok(result.isError, text(result));
      assert.equal(state.posts.length, n);
    };
    assert.deepEqual(state.posts, []);
    state.start = "2035-01-15 17:30";
    await denied(name, apply);
    state.start = "2035-01-15 17:00";
    assert.equal((await ok(name, apply)).status, "confirmed");
    const booked = (await readInvite()).invitation;
    assert.equal(booked.open, 0);
    assert.equal(booked.slots[0].state, "chosen");
    await denied(name, apply);
    await denied(name, decline);
    await ok(name, { ...apply, action: "cancel", slotId: booked.slots[0].id, expectedStart: booked.slots[0].start });
    assert.equal((await readInvite()).invitation.open, 1);
    state.silent = true;
    assert.match(text(await call(name, apply)), /Do not retry/);
    state.silent = false;
    await ok(name, decline);
    await ok(name, { ...decline, action: "undecline" });
    assert.deepEqual(state.posts, ["apply", "cancel", "apply", "dismiss", "canceldismiss"]);

    const recipients = await ok("wilma_message_recipients", { query: "teacher" });
    assert.equal(recipients.recipients[0].name, "Test Teacher");
    const message = { text: "Hello!", subject: "News", recipientIds: [recipients.recipients[0].id] };
    await denied("wilma_send_message", { ...message, recipientIds: ["/!456/messages/compose?r_teacher=55"] });
    await denied("wilma_send_message", { ...message, account: "wrong" });
    await ok("wilma_send_message", message);
    assert.equal(state.last.r_teacher, "55");
    assert.equal(state.last.BodyText, "Hello!");
    const reply = { text: "Thank you", mode: "private" };
    await denied("wilma_reply_message", { ...reply, id: 46 });
    await denied("wilma_reply_message", { ...reply, id: 45, mode: "discussion" });
    await ok("wilma_reply_message", { ...reply, id: 45 });
    assert.equal(state.last.BodyText, reply.text);
    await ok("wilma_reply_message", { ...reply, id: 46, mode: "discussion" });
    assert.equal(state.last.bodytext, reply.text);

    const form = await ok("wilma_absence_options", {});
    assert.equal(form.date, "2026-10-07");
    assert.equal(form.reasons[0].value, "83");
    assert.doesNotMatch(JSON.stringify(form), /secret|formkey/);
    const report = { date: form.date, reason: "83", text: "Example" };
    await denied("wilma_report_absence", { ...report, date: "2026-10-08" });
    await denied("wilma_report_absence", { ...report, reason: "off-menu" });
    state.onReport = async () => { await grant(false); await grant(true); };
    await denied("wilma_report_absence", report);
    state.onReport = undefined;
    await ok("wilma_report_absence", report);
    assert.equal(state.last.type, "83");
    assert.equal(state.last.text, report.text);
    assert.deepEqual(state.posts.slice(5), ["/messages/compose", "/messages/compose", "/messages/collatedreply/46", "/attendance/savereport"]);

    // Applying for leave is allowed separately: read and write alone, as given before it existed, doesn't cover it.
    const leave = { from: day(30), to: day(31), reason: "Family trip" };
    const lists = async (client, tool) => (await client.listTools()).tools.some(t => t.name === tool);
    const may = async () => JSON.parse(text(await call("wilma_account"))).wilmas[0].applyForLeave;
    assert.deepEqual([await lists(client, "wilma_apply_leave"), await may()], [false, false]);
    await denied("wilma_apply_leave", leave);
    assert.equal((await api("permissions", { id, allow: false, leave: true })).status, "error");
    assert.equal((await api("permissions", { id, allow: true, leave: "yes" })).status, "error");
    assert.equal((await api("permissions", { id, allow: true, leave: true })).accounts[0].leaveAccess, true);
    assert.deepEqual([await lists(client, "wilma_apply_leave"), await lists(client, "wilma_leave_options"), await may()], [true, true, true]);
    assert.match(text(await call("wilma_leave_options", { account, student: "123" })), /only in Helsinki's Wilma/);
    await denied("wilma_apply_leave", leave);
    assert.equal((await grant(true)).accounts[0].leaveAccess, undefined, "unticked again");
    assert.deepEqual([await lists(client, "wilma_apply_leave"), await lists(client, "wilma_report_absence"), await may()], [false, true, false]);
    assert.match(text(await second.callTool({ name: "wilma_apply_leave", arguments: { account, student: "123", ...leave } })), /doesn't cover applications for leave|disabled/);
    // A version that doesn't know the leave permission revokes and grants again: only the write grant is new.
    await api("permissions", { id, allow: true, leave: true });
    const edited = JSON.parse(await readFile(config, "utf8"));
    edited.profiles[0].mcpWriteGrant = "0123456789abcdef";
    await writeFile(config, JSON.stringify(edited));
    assert.equal(await may(), false);
    await assert.rejects(readFile(browser), "no per-action browser prompts");
    await grant(false);
    assert.equal(await find(client), undefined);
    for (const [tool, args] of [[name, apply], ["wilma_send_message", message], ["wilma_report_absence", report], ["wilma_reply_message", { ...reply, id: 45 }], ["wilma_apply_leave", leave]]) {
      assert.equal((await second.callTool({ name: tool, arguments: { account, student: "123", ...args } })).isError, true, "stale tool list cannot bypass revocation");
    }
    await grant(true);
    await api("children", { id, hidden: ["123"] });
    assert.equal(await find(client), undefined);
    assert.equal((await second.callTool({ name, arguments: apply })).isError, true);
    await api("children", { id, hidden: [] });
    await api("login", creds);
    assert.equal(await find(client), undefined, "replacement login starts read-only");
    state.role = "student";
    await api("login", creds);
    assert.equal((await grant(true)).status, "error", "student profiles cannot opt in");
    assert.equal(await find(client), undefined);
    await api("done", {});
    state.role = "guardian";
  }

  // Onboarding from a secret environment or a scripted, verified login. No browser.
  const env = { WILMAI_CONFIG_PATH: join(temp, "headless.json"), WILMAI_NO_BROWSER: "1",
    WILMA_TENANT: tenantUrl, WILMA_USERNAME: "guardian", WILMA_PASSWORD: "pass" };
  assert.equal(await find(await connect(env)), undefined);
  assert.equal(await find(await connect({ ...env, WILMAI_MCP_ACCESS: "true" })), undefined);
  const automatic = await connect({ ...env, WILMAI_MCP_ACCESS: "read-write" });
  assert.ok(await find(automatic));
  const login = JSON.parse(text(await automatic.callTool({ name: "wilma_account", arguments: {} }))).wilmas[0];
  assert.equal(login.mcpAccess, "read-write");
  const args = { account: login.writeAccount, student: "123", date: "2026-10-07", reason: "83" };
  const before = state.posts.length;
  assert.equal((await automatic.callTool({ name: "wilma_report_absence", arguments: args })).isError, undefined);
  assert.equal(state.posts.length, before + 1);
  state.role = "student";
  assert.equal((await automatic.callTool({ name: "wilma_report_absence", arguments: args })).isError, true);
  assert.equal(state.posts.length, before + 1);
  state.role = "guardian";
  const noninteractive = async mode => promisify(execFile)(process.execPath, [
    resolve("dist/index.js"), "login", "--tenant", tenantUrl, "--username", "guardian", "--json", "--mcp-access", mode,
  ], { env: { ...process.env, ...env, WILMAI_NO_UPDATE_CHECK: "1" } });
  await assert.rejects(noninteractive("typo"));
  assert.equal(JSON.parse((await noninteractive("read-write")).stdout).mcpAccess, "read-write");
  const saved = await connect({ WILMAI_NO_BROWSER: "1", WILMAI_CONFIG_PATH: env.WILMAI_CONFIG_PATH });
  assert.ok(await find(saved));
  await noninteractive("read-only");
  assert.equal((await saved.callTool({ name: "wilma_report_absence", arguments: args })).isError, true);
  assert.equal(await find(await connect({ WILMAI_CONFIG_PATH: env.WILMAI_CONFIG_PATH, WILMAI_MCP_ACCESS: "read-write" })), undefined);
  // Applying for leave has an access mode of its own.
  const appliesForLeave = async client => (await client.listTools()).tools.some(t => t.name === "wilma_apply_leave");
  assert.equal(await appliesForLeave(automatic), false);
  assert.equal(await appliesForLeave(await connect({ ...env, WILMAI_MCP_ACCESS: "read-write+leave" })), true);
  for (const [mode, allowed] of [["read-write", false], ["read-write+leave", true]]) {
    const { mcpAccess, applyForLeave } = JSON.parse((await noninteractive(mode)).stdout);
    assert.deepEqual([mcpAccess, applyForLeave], ["read-write", allowed]);
    assert.equal(await appliesForLeave(await connect({ WILMAI_NO_BROWSER: "1", WILMAI_CONFIG_PATH: env.WILMAI_CONFIG_PATH })), allowed);
  }
  console.log("mcp-writes: all assertions passed");
} finally {
  for (const client of clients) await client.close();
  school.close();
  await rm(temp, { recursive: true, force: true });
}
