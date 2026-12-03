/*
 * The family calendar on a real term, against the family's own calendar. The reading reads the family's real messages
 * and bulletins (the app's export, as in replay.ts) with a config's settings, the week's review runs if the config has
 * one, and the entries Home would write to the family calendar are compared with the school entries the family's own
 * calendar has (evals/private/truth/family-calendar.json: what the OpenClaw job and the parent put there, by hand left
 * to school's). Both stay on this computer: the report holds the family's subjects (evals/results/, not in git).
 *
 *   op run --env-file evals/keys.env -- pnpm family-truth --classes Aino=9C,Veeti=7G --config checks-all,review-sol
 *
 * There's no exam list or timetable in the export, so the exams on Wilma's list (most of the calendar's exams) aren't
 * there to find: their share is shown, not counted against the reading. The family's calendar isn't perfect either: an
 * entry only Home has is listed for a person to judge (noise, or something the calendar missed).
 */
import { RealDate, setNow } from "./shim.ts";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const arg = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : "");
const classes = Object.fromEntries(arg("--classes").split(",").filter(Boolean).map((pair) => pair.split("=")));
const file = arg("--material") || join(homedir(), "Library/Application Support/ai.wilm.home/luna-material.json");
const truthFile = arg("--truth") || join(here, "private/truth/family-calendar.json");
/** A name for the reports of another term (`--label spring`). */
const tag = arg("--label") ? `-${arg("--label")}` : "";

const { overrideBridge } = await import("../src/wilma/transport.ts");
const store = await import("../src/data/store.ts");
const { DEFAULT_SETTINGS } = await import("../src/data/model.ts");
const { runLuna, lunaBacklog } = await import("../src/luna/events.ts");
const { runReview } = await import("../src/luna/review.ts");
const { costOf, totalUsage, readingOf } = await import("../src/luna/client.ts");
const { calendarEvents } = await import("../src/data/calendar.ts");
const { familyEntries, REVIEW_EVERY_WEEK } = await import("../src/data/calendar-review.ts");
const { buildFeed } = await import("../src/data/feed.ts");
type Snapshot = import("../src/data/model.ts").Snapshot;
type CalEvent = import("../src/data/calendar.ts").CalEvent;

const OPENAI_KEY = process.env.OPENAI_API_KEY ?? "";
if (!OPENAI_KEY) throw new Error("OPENAI_API_KEY isn't set (op run --env-file evals/keys.env -- pnpm family-truth)");
overrideBridge(async (path, init) => {
  if (path === "openai-reach") return { reachable: true };
  if (path !== "openai") return { error: `No route ${path}`, status: 404 };
  const resp = await fetch(`https://api.openai.com${init.headers?.["x-openai-path"]}`, {
    method: "POST",
    headers: { authorization: `Bearer ${OPENAI_KEY}`, "content-type": "application/json" },
    body: JSON.stringify(init.body),
  });
  return { status: resp.status, retryAfter: resp.headers.get("retry-after"), body: await resp.text() };
});

interface Material {
  at: string;
  children: string[];
  messages: { key: string; sent: string; from: string | null; subject: string; pupils: string[]; text: string | null }[];
  news: { key: string; published: string | null; from: string | null; title: string; pupils: string[]; text: string | null }[];
  notes: { key: string; pupil: string; date: string; start: string | null; end: string | null; subjects: string[]; kind: string; text: string }[];
}
interface Truth {
  from: string;
  until: string;
  entries: { date: string; endDate: string | null; children: string[]; kind: "exam" | "other"; title: string; start: string | null }[];
  /** The family's other entries for a child that can come through Wilma (health, support lessons): not to be found, but kept. */
  also?: { date: string; endDate: string | null; children: string[]; title: string }[];
}
const material = JSON.parse(readFileSync(file, "utf8")) as Material;
const truth = JSON.parse(readFileSync(truthFile, "utf8")) as Truth;

function snapshotOf(m: Material): Snapshot {
  const children = m.children.map((first, i) => ({ number: String(3001 + i), name: first, first, color: i }));
  const num = (first: string) => children.find((c) => c.first === first)?.number ?? children[0].number;
  const snap: Snapshot = {
    version: 1,
    account: { baseUrl: "https://replay.inschool.fi", username: "replay", tenantName: "Replay", via: "demo" },
    children,
    perChild: Object.fromEntries(children.map((c) => [c.number, { lessons: [], notes: [], exams: [], className: { value: classes[c.first] ?? null, fetchedAt: new RealDate() } }])),
    messages: {},
    news: {},
    firstSyncAt: 0,
  };
  for (const msg of m.messages) {
    if (!msg.text) continue;
    const id = Number(msg.key.slice(2));
    const sentAt = new RealDate(msg.sent);
    snap.messages[id] = { id, subject: msg.subject, sender: msg.from, sentAt, unreadInWilma: false, replyCount: 0, children: msg.pupils.map(num), thread: { content: msg.text, recipients: null, replies: [], collated: false, invite: null, fetchedAt: sentAt } };
  }
  for (const n of m.news) {
    if (!n.text) continue;
    const id = Number(n.key.slice(2));
    const published = n.published ? new RealDate(n.published) : null;
    // A bulletin with no date in the export is a pinned one (the school year's): the app reads those whatever their age.
    snap.news[id] = { id, title: n.title, subtitle: null, author: n.from, published, pinned: !published, children: n.pupils.map(num), detail: { content: n.text, resources: [], fetchedAt: new RealDate(), v: 2 } };
  }
  for (const note of m.notes)
    for (const subject of note.subjects)
      snap.perChild[num(note.pupil)].notes.push({ date: note.date, start: note.start, end: note.end, subject, typeLabel: note.kind, typeClass: "", teacher: "", note: note.text });
  return snap;
}

interface EvalConfig {
  label: string;
  readingStrategy: "fixed" | "gated" | "tiered";
  readingModel: string;
  readingEffort?: "low" | "medium" | "high";
  escalateToSol?: boolean;
  solModel?: string;
  checks?: { choices?: boolean; fields?: boolean; crossItem?: boolean };
  review?: { model?: string; effort?: "none" | "low" | "medium" | "high"; unsure?: boolean; all?: boolean };
}
const configs = JSON.parse(readFileSync(join(here, "configs.json"), "utf8")) as Record<string, EvalConfig | string>;
const asked = arg("--config").split(",").filter(Boolean);
if (!asked.length) throw new Error("Name the configs: --config checks-all,review-sol");

const snap = snapshotOf(material);
const nameOf = (n: string) => snap.children.find((c) => c.number === n)?.first ?? n;
type Unit = { date: string; endDate: string | null; child: string; exam: boolean; title: string; school: boolean };
const overlap = (a: Unit, b: Unit) => a.child === b.child && a.date <= (b.endDate ?? b.date) && b.date <= (a.endDate ?? a.date);
const truthUnits: Unit[] = [
  ...truth.entries.flatMap((t) => t.children.map((child) => ({ date: t.date, endDate: t.endDate, child, exam: t.kind === "exam", title: t.title, school: true }))),
  ...(truth.also ?? []).flatMap((t) => t.children.map((child) => ({ date: t.date, endDate: t.endDate, child, exam: false, title: t.title, school: false }))),
];
const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)} %` : "–");
const line = (u: Unit) => `${u.date}${u.endDate ? `–${u.endDate}` : ""} ${u.child}: ${u.title}`;

/**
 * Each of Home's entries against one of the calendar's at most (the same child, overlapping days; an exam with an exam
 * first, then the same first day): a second entry of Home's for one of the calendar's is twice, one with nothing that
 * day only in Home.
 */
function match(home: Unit[]) {
  const taken = new Set<Unit>();
  const pairs = new Map<Unit, Unit>();
  const order = [...home].sort((a, b) => a.date.localeCompare(b.date) || Number(b.exam) - Number(a.exam));
  for (const h of order) {
    const free = truthUnits.filter((t) => !taken.has(t) && overlap(h, t));
    const best = free.find((t) => t.exam === h.exam && t.date === h.date) ?? free.find((t) => t.exam === h.exam) ?? free.find((t) => t.date === h.date) ?? free[0];
    if (!best) continue;
    taken.add(best);
    pairs.set(h, best);
  }
  return { taken, pairs };
}

const summary: string[] = [];
const report: string[] = [`# The family calendar on a real term (${new RealDate().toISOString().slice(0, 16)})`, "", `Against the family's own calendar, ${truth.from} to ${truth.until}: ${truthUnits.filter((u) => !u.exam).length} entries other than exams and ${truthUnits.filter((u) => u.exam).length} exams (one per child).`, ""];

// Configs that read the same way share one reading (they differ only in the review): read once, reviewed each way.
const repeat = Math.max(1, Number(arg("--repeat") || 1));
/** Each config's numbers in each run, for the average. */
const runs: Record<string, { found: number; others: number; right: number; home: number; only: number; twice: number; cost: number }[]> = {};
for (let run = 1; run <= repeat; run++) {
const readings = new Map<string, { luna: unknown; usage: unknown }>();
if (repeat > 1) report.push(`# Run ${run}`, "");
for (const name of asked) {
  const cfg = configs[name];
  if (!cfg || typeof cfg !== "object") throw new Error(`No config ${name}`);
  const readKey = JSON.stringify([cfg.readingStrategy, cfg.readingModel, cfg.readingEffort, cfg.escalateToSol, cfg.solModel, cfg.checks]);
  const shared = readings.get(readKey);
  setNow(RealDate.parse(material.at));
  store.setState({
    snapshot: snap,
    jev: {},
    jevBaseline: {},
    luna: {},
    usage: {},
    openaiBlocked: null,
    local: { opened: {}, done: {} },
    settings: {
      ...DEFAULT_SETTINGS,
      aiProvider: "openai",
      openaiKey: "from the environment",
      readingModel: cfg.readingModel,
      readingEffort: cfg.readingEffort ?? "low",
      readingStrategy: cfg.readingStrategy,
      escalateToSol: Boolean(cfg.escalateToSol),
      solModel: cfg.solModel,
      lunaChecks: cfg.checks,
      // The review comes below, from the term's first week (the reading's own run would start at the export's day).
      calendarReview: { off: true },
    },
  });
  if (shared) {
    store.setState({ luna: shared.luna as never, usage: shared.usage as never });
    process.stdout.write(`${name}: the same reading … `);
  } else {
    process.stdout.write(`${name}: reading … `);
    await runLuna();
    if (lunaBacklog().length) await runLuna();
    if (store.getState().lunaStatus.error) throw new Error(`${name}: the reading stopped: ${store.getState().lunaStatus.error}`);
    readings.set(readKey, { luna: store.getState().luna as never, usage: store.getState().usage as never });
  }
  const readCost = costOf(totalUsage(store.getState().usage));
  // The week's review as the app would have asked it week by week: from the term's first week, every week that needs it.
  let reviewCost = 0;
  if (cfg.review) {
    process.stdout.write("the review … ");
    setNow(RealDate.parse(`${truth.from}T08:00:00Z`));
    store.setState((s) => ({ settings: { ...s.settings, calendarReview: cfg.review } }));
    await runReview();
    reviewCost = costOf(totalUsage(store.getState().usage)) - readCost;
  }
  setNow(RealDate.parse(`${truth.from}T08:00:00Z`));
  const state = store.getState();
  const local = state.local.calendar;
  const events = calendarEvents(snap, buildFeed(state), local, { from: truth.from, until: truth.until, children: [] }, state.luna);
  const { entries, held } = familyEntries(events, local, { on: Boolean(cfg.review), today: truth.from, unsure: cfg.review?.unsure, all: cfg.review?.all ?? REVIEW_EVERY_WEEK });
  const home: (Unit & { e: CalEvent })[] = entries.flatMap((e) => e.children.map((n) => ({ date: e.date, endDate: e.endDate, child: nameOf(n), exam: e.kind === "exam", title: `${e.title} (${e.kind}${e.start ? ` ${e.start}` : ""})`, school: true, e })));
  const { taken, pairs } = match(home);
  const others = truthUnits.filter((u) => u.school && !u.exam);
  const exams = truthUnits.filter((u) => u.school && u.exam);
  const othersFound = others.filter((t) => taken.has(t));
  const examsFound = exams.filter((t) => taken.has(t));
  const right = home.filter((h) => pairs.has(h));
  const unmatched = home.filter((h) => !pairs.has(h));
  const twice = unmatched.filter((h) => truthUnits.some((t) => taken.has(t) && overlap(h, t)));
  const onlyHome = unmatched.filter((h) => !twice.includes(h));
  // Why a calendar entry Home missed didn't go: Home's events that day for that child that stayed out, with the reason.
  const reasonOf = (e: CalEvent, child: string) => {
    if (!e.sure) return "a suggestion";
    if (e.duringSchool) return "during the school day";
    if (held.some((x) => x.key === e.key)) return "waiting for the review";
    if (!entries.some((x) => x.key === e.key && x.children.includes(child))) return entries.some((x) => x.aliases?.includes(e.key)) ? "joined by the review" : "left out (review, kind off or done)";
    return "in";
  };
  const whyMissed = (t: Unit) =>
    events
      .flatMap((e) => e.children.filter((n) => nameOf(n) === t.child).map((n) => ({ e, n })))
      .filter(({ e }) => e.date <= (t.endDate ?? t.date) && t.date <= (e.endDate ?? e.date))
      .map(({ e, n }) => `${e.title} (${e.kind}; ${reasonOf(e, n)})`)
      .join(" | ");
  const reviews = Object.keys(local?.reviews ?? {}).length;
  const reading = readingOf(totalUsage(state.usage));
  const s = `${name}: found ${othersFound.length}/${others.length} (${pct(othersFound.length, others.length)}) of the other entries, ${examsFound.length}/${exams.length} exams; ${right.length}/${home.length} of Home's entries are the family's (${pct(right.length, home.length)}), ${onlyHome.length} only in Home, ${twice.length} twice${held.length ? `, ${held.length} waiting` : ""}. Reading $${readCost.toFixed(3)}${cfg.review ? `, review $${reviewCost.toFixed(4)} (${reviews} weeks)` : ""}.`;
  console.log(s.slice(name.length + 2));
  summary.push(s);
  (runs[name] ??= []).push({ found: othersFound.length, others: others.length, right: right.length, home: home.length, only: onlyHome.length, twice: twice.length, cost: reviewCost });
  mkdirSync(join(here, "results"), { recursive: true });
  writeFileSync(
    join(here, "results", `family-truth${tag}-${name}.json`),
    JSON.stringify({ home: home.map(({ e, ...u }) => ({ ...u, key: e.key })), events: events.map((e) => ({ key: e.key, date: e.date, endDate: e.endDate, start: e.start, kind: e.kind, title: e.title, children: e.children.map(nameOf), sure: e.sure, duringSchool: Boolean(e.duringSchool) })) }, null, 1)
  );
  report.push(
    `## ${name}`,
    "",
    cfg.label,
    "",
    s,
    "",
    `Models: ${Object.entries(reading).map(([m, u]) => `${m} ${u.calls} calls`).join(", ")}.`,
    "",
    "Only in Home (noise, or something the calendar missed):",
    "",
    ...(onlyHome.length ? onlyHome.map((h) => `- ${line(h)}`) : ["- none"]),
    "",
    "Twice in Home (a second entry for one of the calendar's):",
    "",
    ...(twice.length ? twice.map((h) => `- ${line(h)} ← the calendar: ${truthUnits.filter((t) => taken.has(t) && overlap(h, t)).map((t) => t.title).join(" | ")}`) : ["- none"]),
    "",
    "In the calendar, not found (other than exams), and what Home had that day:",
    "",
    ...others.filter((t) => !taken.has(t)).map((t) => `- ${line(t)} ← ${whyMissed(t) || "nothing"}`),
    "",
    ...(held.length ? ["Waiting for the review:", "", ...held.map((e) => `- ${e.date} ${e.children.map(nameOf).join(", ")}: ${e.title}`), ""] : [])
  );
}

}

// Over the runs: each config's average.
if (repeat > 1) {
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const lines = ["", `Over ${repeat} runs (averages):`];
  for (const [name, rs] of Object.entries(runs)) {
    const found = avg(rs.map((r) => r.found));
    const right = rs.reduce((a, r) => a + r.right, 0) / Math.max(1, rs.reduce((a, r) => a + r.home, 0));
    lines.push(`- ${name}: found ${found.toFixed(1)}/${rs[0].others}; ${Math.round(100 * right)} % of Home's entries are the family's (${avg(rs.map((r) => r.home)).toFixed(1)} entries), ${avg(rs.map((r) => r.only)).toFixed(1)} only in Home, ${avg(rs.map((r) => r.twice)).toFixed(1)} twice; review $${avg(rs.map((r) => r.cost)).toFixed(4)} a term.`);
  }
  summary.push(...lines);
  report.splice(2, 0, ...lines, "");
}

const out = join(here, "results");
mkdirSync(out, { recursive: true });
const stamp = new RealDate().toISOString().slice(0, 16).replace(/[:T]/g, "-");
writeFileSync(join(out, `family-truth${tag}-${stamp}.md`), report.join("\n"));
writeFileSync(join(out, `family-truth${tag}-latest.md`), report.join("\n"));
console.log(`\n${summary.join("\n")}\nReport: evals/results/family-truth${tag}-latest.md`);
