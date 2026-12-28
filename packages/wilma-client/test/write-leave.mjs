/*
 * Applying for leave, against a fake Wilma with made-up pages built like
 * Helsinki's: what is posted, what counts as proof that it was saved, and that
 * everything else is "unconfirmed" and never sent again.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SessionEndedError, WilmaClient, finnishDateString } from "../dist/core.js";
import { NotOfferedError, WriteRefusedError, WriteUnconfirmedError, leaveDaysProblem, prepareLeaveApplication, sendLeaveApplication } from "../dist/write.js";

const fixture = (name) => readFileSync(new URL(`./fixtures/synthetic/${name}`, import.meta.url), "utf8");
const EN = { list: fixture("applications-en.html"), form: fixture("leave-form-en.html"), id: "41", listed: "A1 Exemption from schoolwork" };
const FI = { list: fixture("applications-fi.html"), form: fixture("leave-form-fi.html"), id: "71", listed: "A1 Lyhytaikainen poissaolo koulutyöstä" };

const inDays = (n) => new Date(Date.parse(`${finnishDateString()}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const finnish = (iso) => iso.split("-").reverse().join(".");
const [from, to] = [inDays(30), inDays(31)];
const LEAVE = { from, to, reason: "Isovanhempien luona\nja takaisin" };

const ALERT = '<div class="alert alert-danger">Tarkista päivät</div>';
const withAlert = (html) => html.replace('<div id="alerts" class="container">', (at) => at + ALERT);
/** The form as Wilma shows it after saving: a number of its own, and what was sent. */
const saved = (html, o = {}) => {
  const v = { editid: "777", from: finnish(from), to: finnish(to), reason: LEAVE.reason, ...o };
  return html
    .replace('id="EditId" value="0"', `id="EditId" value="${v.editid}"`)
    .replace('id="f-pfield901" value=""', `id="f-pfield901" value="${v.from}"`)
    .replace('id="f-pfield902" value=""', `id="f-pfield902" value="${v.to}"`)
    .replace(/(<textarea[^>]*>)/, (tag) => tag + v.reason);
};
const addRow = (html, ...cells) => html.replace("<tbody>\n", `<tbody>\n<tr>${cells.map((c) => `<td>${c}</td>`).join("")}</tr>\n`);
// What Wilma has under "Decision" while an application waits
const undecided = '<a href="/!101/decisions/students/7001/view/9004"></a>';
const oneMore = (o = EN) => addRow(o.list, "Kalevan koulu", o.listed, "21.12.2026", undecided, "", "");

const HELSINKI = "https://helsinki.inschool.fi";
const forChild = (html, number) => html.replaceAll("/!101/", `/!${number}/`);

/**
 * `answer`: what Wilma answers the form with; `after`: the list from then on. Strings are pages, numbers are HTTP
 * statuses, objects are redirects. Child 102 has the same list and form, under its own addresses.
 */
async function setup({ list = EN.list, form = EN.form, answer = typeof form === "string" ? saved(form) : 500, after = list, baseUrl = HELSINKI, relogin = false } = {}) {
  const state = { posts: [], alive: true, logins: 0 };
  const reply = (status, body = "", headers = {}, setCookies = []) => ({ status, headers: new Headers({ "content-type": "text/html; charset=utf-8", ...headers }), setCookies, body });
  const show = (page) => {
    if (page instanceof Error) throw page;
    return typeof page === "number" ? reply(page) : typeof page === "object" ? reply(page.status ?? 303, "", { location: page.location }) : reply(200, page);
  };
  const transport = async (req) => {
    const url = new URL(req.url);
    if (url.pathname === "/login" && req.method === "GET" && state.logins) {
      state.reviving = true;
      await new Promise((resolve) => setTimeout(resolve, 20));
      state.alive = true;
    }
    if (url.pathname === "/login" && req.method === "GET") return reply(200, '<input type="hidden" name="SESSIONID" value="s">');
    if (url.pathname === "/login") {
      state.logins += 1;
      return reply(303, "", { location: "/" }, ["Wilma2SID=s; Path=/; HttpOnly"]);
    }
    if (!state.alive) return reply(req.method === "POST" ? 403 : 302, "", { location: "/login" });
    if (req.method === "POST") {
      state.posts.push({ path: url.pathname + url.search, body: req.body });
      if (answer.endsAfter) state.alive = false; // Wilma took the form, and the page after it says the session is gone
      return show(answer);
    }
    if (url.pathname === "/!101/decisions") return show(state.posts.length ? after : list);
    if (url.pathname.startsWith("/!101/forms/")) return show(form);
    if (url.pathname === "/!103/forms") return show(state.posts.length ? saved(EN.form) : EN.form);
    if (url.pathname === "/!102/decisions") return show(forChild(EN.list, 102));
    if (url.pathname.startsWith("/!102/forms/")) return show(forChild(EN.form, 102));
    return reply(url.pathname === "/" || url.pathname === "/!101/" ? 200 : 404, "<html></html>");
  };
  const account = await WilmaClient.login({ baseUrl, username: "parent", password: "right" }, undefined, { transport, relogin });
  return { state, account, child: account.forStudent("101") };
}
const apply = async (options, input = LEAVE) => {
  const { state, child } = await setup(options);
  const form = await prepareLeaveApplication(child);
  assert.equal(state.posts.length, 0, "preparing sends nothing");
  try {
    return { state, result: await sendLeaveApplication(child, form, input) };
  } catch (error) {
    return { state, error };
  }
};

// 1. The form, and exactly what a browser would post.
{
  const { state, child, account } = await setup();
  const form = await prepareLeaveApplication(child);
  assert.equal(form.name, "Exemption from schoolwork");
  assert.equal(form.guardian, "Liisa Virtanen");
  assert.equal(form.guidance, "Use this form to apply for an absence. Ask the teacher for the homework.");
  assert.equal(form.waiting, 1);
  assert.equal(form.maxReasonLength, 20000);
  assert.ok(!form.guidance.includes("2018"), "nothing about the child");
  await sendLeaveApplication(child, form, LEAVE);
  assert.equal(state.posts.length, 1);
  assert.equal(state.posts[0].path, "/!101/forms/41/new");
  assert.deepEqual([...new URLSearchParams(state.posts[0].body)], [
    ["formkey", "page-key"], ["checkcode", "A1B2"], ["formid", "41"], ["editid", "0"], ["sid", "5"],
    ["pfield901", finnish(from)], ["pfield902", finnish(to)], ["pfield903", "Isovanhempien luona\r\nja takaisin"], ["pfield904", "Liisa Virtanen"], ["savebtn", "Save"],
  ]);
  await assert.rejects(prepareLeaveApplication(account), TypeError, "per child");
}

// 2. Proof: the saved form, with a number of its own and the same days, reason and guardian.
{
  const short = saved(EN.form, { from: finnish(from).replace(/\b0/g, ""), to: finnish(to).replace(/\b0/g, "") });
  for (const [what, options] of [["in Finnish", { list: FI.list, form: FI.form }], ["days without zeros", { answer: short }]]) {
    const { state, error } = await apply(options);
    assert.equal(error, undefined, what);
    assert.equal(state.posts.length, 1, what);
  }
}

// 3. Anything else isn't known: it says so, and nothing is sent twice.
const refusedForm = withAlert(EN.form);
for (const [what, options] of Object.entries({
  "the form comes back empty": { answer: EN.form },
  "the form comes back unsaved, with what was sent": { answer: saved(EN.form, { editid: "0" }) },
  "another first day": { answer: saved(EN.form, { from: finnish(inDays(29)) }) },
  "another last day": { answer: saved(EN.form, { to: finnish(inDays(32)) }) },
  "another reason": { answer: saved(EN.form, { reason: "Matka" }) },
  "another guardian": { answer: saved(EN.form).replace(/value="Liisa Virtanen"/g, 'value="Pekka Virtanen"') },
  "another child's form": { answer: saved(EN.form).replace("/!101/forms/", "/!102/forms/") },
  "another form": { answer: saved(EN.form).replace('id="formid" value="41"', 'id="formid" value="42"') },
  "a form that points outside Wilma": { answer: saved(EN.form).replace("/!101/forms/", "https://other.example/!101/forms/") },
  "the saved form, with an error": { answer: withAlert(saved(EN.form)) },
  "the saved form, cut short": { answer: saved(EN.form).replace("</html>", "") },
  "an error without the form": { answer: `<html>${ALERT}</html>` },
  "an error that was there before": { form: refusedForm, answer: refusedForm },
  "a maintenance page": { answer: "<html><h1>Huoltokatko</h1></html>" },
  "HTTP 400": { answer: 400 },
  "HTTP 403 while the session lives": { answer: 403 },
  "HTTP 500": { answer: 500 },
  "another school's form": { answer: saved(EN.form).replace('name="sid" value="5"', 'name="sid" value="6"') },
  "the saved form, on another child's page": { answer: { location: "/!103/forms" } },
  "a 307 to a sibling's form, which would send it again": { answer: { status: 307, location: "/!102/forms/41/new" } },
  "a 308 to the same form": { answer: { status: 308, location: "/!101/forms/41/new" } },
  "a redirect to another site": { answer: { location: "https://other.example/" } },
  "the session ends after Wilma took it": { answer: { location: "/!101/forms/41/new", endsAfter: true } },
  "another school's form, when the link names none": { list: EN.list.replaceAll("?sid=5", ""), answer: saved(EN.form).replace('name="sid" value="5"', 'name="sid" value="6"') },
  "a redirect to a sibling's page": { answer: { location: "/!102/decisions" } },
  // One more waiting application can be the other guardian's, and the list shows neither its days nor its reason.
  "one more on the list, the form back empty": { answer: EN.form, after: oneMore() },
  "one more on the list, in Finnish": { list: FI.list, form: FI.form, answer: FI.form, after: oneMore(FI) },
  "one more on the list, after a redirect to it": { answer: { location: "/!101/decisions" }, after: oneMore() },
  "one more on the list, another first day": { answer: saved(EN.form, { from: finnish(inDays(29)) }), after: oneMore() },
  "one more on the list, another guardian": { answer: saved(EN.form).replace(/value="Liisa Virtanen"/g, 'value="Pekka Virtanen"'), after: oneMore() },
  "one more on the list, HTTP 500": { answer: 500, after: oneMore() },
})) {
  const { state, error } = await apply(options);
  assert.ok(error instanceof WriteUnconfirmedError, `${what}: ${error}`);
  assert.equal(state.posts.length, 1, what);
}
{
  const { state, error } = await apply({ answer: new Error("connection lost") });
  assert.ok(error && !(error instanceof WriteRefusedError) && !(error instanceof NotOfferedError), "a lost connection isn't a no");
  assert.equal(state.posts.length, 1);
}

// 4. A no is only Wilma's own words on the form it gives back. (Not seen on the real Wilma yet.)
{
  const { state, error } = await apply({ answer: refusedForm });
  assert.ok(error instanceof WriteRefusedError);
  assert.match(error.message, /Tarkista päivät/);
  assert.equal(state.posts.length, 1);
}

// 5. A form that isn't the known one is never filled in.
for (const [what, options, why] of [
  ["no leave form", { list: EN.list.replace(/<li><a href="\/!101\/forms\/41[^]*?<\/li>/, "") }, /no leave form/],
  ["a longer name", { list: EN.list.replace(">Exemption from schoolwork</a>", ">Exemption from schoolwork, over 5 days</a>") }, /no leave form/],
  ["two schools", { list: EN.list.replace('<ul class="dropdown-menu">', (ul) => `${ul}<li><a href="/!101/forms/41/new?sid=6">Exemption from schoolwork</a></li>`) }, /more than one/],
  ["not shown to this account", { list: 403 }, /doesn't show/],
  ["a question more", { form: EN.form.replace("</form></main>", '<label for="f-x">Diet</label><input type="text" name="pfield905" id="f-x"></form></main>') }, /other things/],
  ["a tick box", { form: EN.form.replace("</form></main>", '<input type="checkbox" name="pfield906" value="1"></form></main>') }, /other things/],
  ["another label", { form: EN.form.replace("Last day of absence", "Last day of school") }, /other things/],
  ["the days the other way round", { form: EN.form.replace("First day of absence ", "X").replace("Last day of absence", "First day of absence").replace(">X<", ">Last day of absence<") }, /other things/],
  ["a hidden field more", { form: EN.form.replace("</form></main>", '<input type="hidden" name="pfield907" value="0"></form></main>') }, /hidden fields/],
  ["a saved application", { form: EN.form.replace('id="EditId" value="0"', 'id="EditId" value="777"') }, /isn't a new/],
  ["no key", { form: EN.form.replace('value="A1B2"', 'value=""') }, /key is missing/],
  ["posts elsewhere", { form: EN.form.replace('/forms/41/new"', '/forms/41/remove"') }, /somewhere else/],
  ["no save button", { form: EN.form.replace('name="savebtn"', 'name="draftbtn"') }, /no save button/],
  ["no guardian", { form: EN.form.replace(/value="Liisa Virtanen"/g, 'value=""') }, /guardian's name/],
  ["another page", { form: "<html><h1>Etusivu</h1></html>" }, /isn't on its page/],
  ["another school's number on the form", { form: EN.form.replace('name="sid" value="5"', 'name="sid" value="6"') }, /another school/],
  ["another school's number where it posts", { form: EN.form.replace('/forms/41/new"', '/forms/41/new?sid=6"') }, /another school/],
  ["a redirect to a sibling's form", { form: { location: "/!102/forms/41/new?sid=5" } }, /another child/],
  ["a sibling's page that posts for this child", { form: { location: "/!103/forms" } }, /another child/],
  ["a list that leads to a sibling's", { list: { location: "/!102/decisions" } }, /isn't this child's/],
  ["another city's Wilma", { baseUrl: "https://espoo.inschool.fi" }, /only in Helsinki's Wilma/],
]) {
  const { child, state } = await setup(options);
  await assert.rejects(prepareLeaveApplication(child), (error) => error instanceof NotOfferedError && why.test(error.message), what);
  assert.equal(state.posts.length, 0, what);
}
{
  const coded = EN.list.replace(">Application for after-school activities</a>", ">B2 Exemption from schoolwork</a>");
  const { child } = await setup({ list: coded });
  assert.equal((await prepareLeaveApplication(child)).waiting, null, "it isn't known which form a row is on");
}

// 6. A form is sent only for the child and with the login it was read for: nothing is posted, and the caller isn't asked.
{
  const { state, account, child } = await setup();
  const form = await prepareLeaveApplication(child);
  const other = await setup(); // another login, to the same Wilma and for the same child
  const beforeSubmit = async () => assert.fail("asked before the form was checked");
  for (const [what, client, prepared] of [
    ["a sibling", account.forStudent("102"), form],
    ["another login", other.child, form],
    ["a form changed to post for a sibling", child, { ...form, form: { ...form.form, action: "/!102/forms/41/new" } }],
  ]) {
    await assert.rejects(sendLeaveApplication(client, prepared, { ...LEAVE, beforeSubmit }), TypeError, what);
  }
  assert.equal(state.posts.length + other.state.posts.length, 0);
  const sibling = await prepareLeaveApplication(account.forStudent("102"));
  assert.equal(sibling.form.action, "/!102/forms/41/new", "each child has a form of its own");
}

// 7. Days and reasons that can't be right, a veto, and a session that ended: nothing is sent.
{
  assert.equal(leaveDaysProblem("2027-03-01", "2027-03-01", "2027-03-01"), null, "one day, today");
  assert.equal(leaveDaysProblem("2027-03-01", "2027-03-31", "2027-01-01"), null, "31 days");
  assert.match(leaveDaysProblem("2027-03-01", "2027-04-01", "2027-01-01"), /at most 31/);
  assert.match(leaveDaysProblem("2027-02-31", "2027-03-01", "2027-01-01"), /isn't a day/);
  assert.match(leaveDaysProblem("2027-03-02", "2027-03-01", "2027-01-01"), /before the first/);
  assert.match(leaveDaysProblem("2027-03-01", "2027-03-02", "2027-03-02"), /has passed/);

  const { state, child } = await setup();
  const form = await prepareLeaveApplication(child);
  await assert.rejects(sendLeaveApplication(child, form, { ...LEAVE, to: inDays(29) }), TypeError);
  await assert.rejects(sendLeaveApplication(child, form, { ...LEAVE, reason: "  " }), TypeError);
  await assert.rejects(sendLeaveApplication(child, form, { ...LEAVE, reason: "a".repeat(20001) }), TypeError);
  await assert.rejects(sendLeaveApplication(child, form, { ...LEAVE, beforeSubmit: async () => { throw new Error("vetoed"); } }), /vetoed/);
  await assert.rejects(sendLeaveApplication(child, { ...form, sessionMark: form.sessionMark + 1 }, LEAVE), SessionEndedError);
  assert.equal(state.posts.length, 0);
  await assert.rejects(sendLeaveApplication(child, form, { ...LEAVE, beforeSubmit: async () => { state.alive = false; } }), SessionEndedError);
  assert.equal(state.posts.length + state.logins, 1, "one login, and nothing reached the form");
}
{
  // Another request is logging in again just when the form would be sent: it isn't posted under the new session.
  const { state, account, child } = await setup({ relogin: true });
  const form = await prepareLeaveApplication(child);
  let other;
  const beforeSubmit = async () => {
    state.alive = false;
    other = account.forStudent("102").applications.get();
    while (!state.reviving) await new Promise((resolve) => setTimeout(resolve, 1));
  };
  await assert.rejects(sendLeaveApplication(child, form, { ...LEAVE, beforeSubmit }), SessionEndedError);
  await other;
  assert.deepEqual([state.logins, state.posts.length], [2, 0]);
}

console.log("write-leave: all assertions passed");
