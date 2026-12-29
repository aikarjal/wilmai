// "Applications and decisions" (Hakemukset ja päätökset), on made-up pages
// built like Helsinki's.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseApplicationsHtml } from "../dist/parsers/applications.js";

const fixture = (name) => readFileSync(new URL(`./fixtures/synthetic/${name}`, import.meta.url), "utf8");
const english = fixture("applications-en.html");
const finnish = fixture("applications-fi.html");
const parse = (html) => parseApplicationsHtml(html, "https://school.example/!101/decisions");
/** The English page with its list replaced by something else. */
const withMain = (body) => english.replace(/(<main[^>]*>)[\s\S]*<\/main>/, (_, main) => `${main}${body}</main>`);
const table = (head, ...rows) =>
  withMain(`<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`);
const HEAD = ["Application", "Decision", "Decision date"];
const addRow = (row) => english.replace("</tbody></table></div></main>", `${row}</tbody></table></div></main>`);

/* ---------------- the page as Wilma shows it ---------------- */
{
  const { applications, forms, complete } = parse(english);
  assert.equal(complete, true);
  assert.deepEqual(applications, [
    { school: "Kalevan koulu", form: "A1 Exemption from schoolwork", applied: "2026-12-20", decision: null, decided: null, valid: null, waiting: true },
    { school: "Kalevan koulu", form: "A1 Exemption from schoolwork", applied: "2026-09-03", decision: "Exemption granted", decided: "2026-09-04", valid: "2026-09-14 – 2026-09-15", waiting: false },
    { school: "Kalevan koulu", form: null, applied: null, decision: "Finnish as a second language", decided: "2025-08-10", valid: "2025-08-11 –", waiting: false },
  ]);
  assert.deepEqual(forms[1], { id: "41", name: "Exemption from schoolwork", path: "/!101/forms/41/new?sid=5" });
  assert.equal(forms.length, 3);

  const fi = parse(finnish);
  assert.equal(fi.complete, true);
  assert.deepEqual(fi.applications.map((a) => [a.applied, a.decision, a.waiting]), [
    ["2026-12-20", null, true],
    ["2026-09-03", "Myönnetty", false],
    [null, "Suomi toisena kielenä", false],
    [null, "Myönnetty", false],
  ]);
  assert.equal(fi.forms.length, 4, "Wilma offers more forms in Finnish");
  assert.equal(parse(finnish.replace("Päätöksen pvm", "Päätöksen päivämäärä")).applications[1].decided, "2026-09-04");
}

/* ---------------- waiting only when Wilma shows nothing about a decision ---------------- */
{
  const waiting = (head, row) => parse(table(head, row)).applications[0].waiting;
  assert.equal(waiting(HEAD, ["Leave", " &nbsp;", ""]), true);
  assert.equal(waiting(HEAD, ["Leave", '<a href="/!101/decisions/students/7001/view/9003"></a>', ""]), true, "Wilma's link without words");
  assert.equal(waiting(HEAD, ["Leave", '<a href="/!101/decisions/students/7001/view/9003"></a>', "4.9.2026"]), false);
  for (const decision of ['<img src="/ok.png" alt="Myönnetty">', '<i class="icon-ok"></i>', '<a href="/view/9003"><img src="/ok.png"></a>', '<a href="/view/9003" title="Myönnetty"></a>', '<a href="/view/9003" class="icon-ok"></a>']) {
    assert.equal(waiting(HEAD, ["Leave", decision, ""]), false, `may be a decision: ${decision}`);
  }
  assert.equal(waiting(HEAD, ["Leave", "", "4.9.2026"]), false);
  assert.equal(waiting(["Application", "Decision"], ["Leave", ""]), false, "no column for the day of the decision");
  assert.equal(waiting([...HEAD, "Handled"], ["Leave", "", "", "4.9.2026"]), false, "something in a column that isn't known");
}

/* ---------------- nothing is guessed, and nothing is lost quietly ---------------- */
{
  // Wilma's own signs for "none": a list without rows, or its words.
  assert.deepEqual([parse(table(HEAD)).applications, parse(table(HEAD)).complete], [[], true]);
  assert.equal(parse(withMain("<p>Opiskelijalla ei ole hakemuksia tai päätöksiä.</p>")).complete, true);
  // Anything else isn't "none".
  for (const body of ["", "<p>Something new</p>", "<div class='card'><h3>Leave</h3><p>Granted 3.9.2026</p></div>"]) {
    const { applications, forms, complete } = parse(withMain(body));
    assert.deepEqual([applications, forms.length, complete], [[], 3, false]);
  }
  assert.equal(parse(table(["Ansökan", "Beslut"], ["Ledighet", "Beviljad"])).complete, false, "headings that aren't known");

  // A row that can't be read is told, and never puts words under the wrong heading.
  for (const row of [
    '<tr><td colspan="6">Notice</td></tr>',
    "<tr><td>Notice</td></tr>",
    `<tr><td colspan="2">Notice</td>${"<td>x</td>".repeat(5)}</tr>`,
    `<tr><td>Notice</td>${"<td></td>".repeat(5)}</tr>`,
  ]) {
    const { applications, complete } = parse(addRow(row));
    assert.deepEqual([applications.length, complete], [3, false], row);
    assert.ok(!JSON.stringify(applications).includes("Notice"));
  }
  assert.equal(parse(english.replace("</html>", "")).complete, false, "a page cut short");
  const twice = parse(english.replace("<main id=\"main-content\">", (main) => `${main}<table><tr><th>Application</th><th>Decision</th></tr><tr><td>Leave</td><td>Yes</td></tr></table>`));
  assert.deepEqual([twice.applications, twice.complete], [[], false], "two lists");
  assert.equal(parse(table(["Application", "Decision", "Decision"], ["Leave", "", "Yes"])).complete, false, "two columns for one thing");

  const [row] = parse(table([...HEAD, "Handler", ""], ["Leave", "<div>No</div><div>Laine</div>", "31.2.2027", "Laine", "Open"])).applications;
  assert.deepEqual(row.other, { Handler: "Laine", "column 5": "Open" });
  assert.equal(row.decision, "No Laine");
  assert.equal(row.decided, "31.2.2027", "a day that doesn't exist stays as Wilma wrote it");
}

/* ---------------- only this child's new applications ---------------- */
{
  const extra = [
    '<a href="/!102/forms/50/new?sid=5">A sibling\'s</a>',
    '<a href="https://other.example/!101/forms/51/new">Elsewhere</a>',
    '<a href="/!101/forms/52/9001">Sent earlier</a>',
    '<a href="/!101/forms/41/new?sid=5">Exemption from schoolwork</a>',
    '<a href="http://[">Broken</a>',
  ].join("");
  assert.deepEqual(parse(english.replace("<h1", `${extra}<h1`)).forms, parse(english).forms);
}

console.log("parser-applications: all assertions passed");
