/*
 * Asking for the week's review of the family calendar (data/calendar-review.ts says which weeks, what they're shown and
 * what the answers do). After the reading, each week from this one on that has something to judge and changed since its
 * last review is shown to the reviewing model (Luna unless set), with the messages its entries come from. Its
 * answers are kept by the week (CalendarLocal.reviews), so a week is asked once until something in it changes.
 */
import { accountScope, getState, setState } from "../data/store";
import { buildFeed, type FeedItem } from "../data/feed";
import { calendarEvents, goesToCalendar, type CalEvent } from "../data/calendar";
import { CALENDAR_REVIEW, REVIEW_EVERY_WEEK, keptReviews, needsReview, reviewUnits, weekHash, type CalendarReview, type ReviewUnit, type ReviewVerdict } from "../data/calendar-review";
import { SYNC_DAYS } from "../data/calendar-sync";
import { addDays, mondayOf, today } from "../data/dates";
import { intelligenceOn, pupilName, type Snapshot } from "../data/model";
import { LUNA, LunaError, READING_MODELS, respond } from "./client";
import { day } from "./events";
import { providerIdentity } from "../ai/config";

/**
 * The model that reviews (Settings.calendarReview), else Luna at medium: on the eval suite and a real term (3 Dec 2026)
 * it reviewed as well as Sol 6.1 and 6.2, for about a tenth of the cost.
 */
export const reviewModel = () => {
  const m = getState().settings.calendarReview?.model;
  return m && READING_MODELS[m] ? m : LUNA;
};
export const REVIEW_EFFORT = "medium" as const;

const KIND_WORDS: Record<CalEvent["kind"], string> = {
  exam: "exam",
  event: "event",
  trip: "trip",
  holiday: "day off or holiday",
  schedule: "changed school day",
  deadline: "deadline",
};

const INSTRUCTIONS = `You check one week of a Finnish family's school calendar before it is written to the family's own shared calendar, where every entry should be worth a parent's attention: nothing twice, nothing the family needn't know.

Each entry below is one child's, on one day. Most were read from the school's messages and bulletins by a smaller AI (the sources are given); some come from Wilma's own data (marked Wilma), which is exact.

For every entry, answer one of:
- keep: it stays as its own entry.
- join: it is the same thing as another entry of the SAME child on the SAME day: one change told twice (in two messages, or in one message in other words, e.g. "the celebration" and "a changed school day" for one day), or one day's programme in parts (a service, the report cards and a meal on one Saturday). Name in "into" the entry it joins: the one that says the most (it has the time, it names the occasion). That one is kept.
- drop, with "why":
  - "same": it repeats an entry the child keeps that day, and joining adds nothing;
  - "nothing": it is part of the child's ordinary school day and needs nothing from home (a reading hour, a visitor or a show during a lesson, a lunch, the teachers' meeting about the class, a lesson of the timetable held somewhere else like PE at a field or a beach), a remark about the child (an absence, forgotten things), or an open invitation outside school hours that anyone may come to (a concert, a fair) and that doesn't say the child takes part (a show or concert the class goes to during the school day is a trip: keep it);
  - "not_theirs": it is for another class, grade or group than this child's (check the class in the child's name against the source).
Keep what changes the family's day or needs something from home: an exam; a trip or visit away from school, even within school hours; a camp; work experience; a day off; other school hours; a sports or theme day; a party or celebration at school (not just a meal); a school day on a Saturday; a slot of the child's own (a school photo, a meeting with the teacher); an evening for the guardians of the child's class or grade; a deadline for something to return, sign, pay or apply for.
Two different things on one day stay apart (an exam and a trip; two exams). Never drop an entry marked Wilma; you may join it into a read entry that says more.
For a kept entry that others join, give "title": a short title in the school's language naming the occasion (e.g. "Itsenäisyyspäivän juhla", "Joulujuhla ja todistukset"), without the child's name or the time. Otherwise "title" is null. Use only what the sources say.`;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["entries"],
  properties: {
    entries: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "verdict", "into", "why", "title"],
        properties: {
          id: { type: "string" },
          verdict: { type: "string", enum: ["keep", "join", "drop"] },
          into: { type: ["string", "null"] },
          why: { type: ["string", "null"], enum: ["same", "nothing", "not_theirs", null] },
          title: { type: ["string", "null"] },
        },
      },
    },
  },
} as const;

type Answer = { entries: { id: string; verdict: "keep" | "join" | "drop"; into: string | null; why: "same" | "nothing" | "not_theirs" | null; title: string | null }[] };

/** Where Wilma's own entry comes from, by its key (calendar.ts). */
const ownSource = (e: CalEvent) =>
  e.key.startsWith("exam:") ? "Wilma's exam list" : e.key.startsWith("day:") ? "Wilma's timetable" : e.key.startsWith("invite:") ? "a time booked in Wilma" : "a sign-up in Wilma";

/** A source's text as the review is shown it: the whole of most messages, the start of a long bulletin. */
const MAX_SOURCE = 2500;

/** The week as the review is shown it: the children, the sources, and each child's entries with an id. */
export function reviewInput(snap: Snapshot, units: ReviewUnit[], items: FeedItem[], monday: string): { input: string; ids: Map<string, ReviewUnit> } {
  const byKey = new Map(items.map((i) => [i.key, i]));
  const sources: string[] = [];
  const sourceId = new Map<string, string>();
  const sourceOf = (u: ReviewUnit) => {
    const key = u.e.origin?.key;
    if (!key) return null;
    if (!sourceId.has(key)) {
      const item = byKey.get(key);
      const id = `S${sourceId.size + 1}`;
      sourceId.set(key, id);
      if (item) {
        const what = item.kind === "news" ? "Bulletin" : item.kind === "note" ? "Teacher's note" : "Message";
        const text = (item.text ?? "").length > MAX_SOURCE ? `${item.text!.slice(0, MAX_SOURCE)} […]` : item.text ?? "";
        sources.push(`${id} · ${what} "${item.title}", ${day(item.at.toISOString().slice(0, 10))}, to ${item.children.map((n) => pupilName(snap, n)).join(" and ")}:\n${text}`);
      } else sources.push(`${id} · ${u.e.detail ?? "a teacher's note"}`);
    }
    return sourceId.get(key)!;
  };
  const ids = new Map<string, ReviewUnit>();
  const order = [...units].sort((a, b) => a.child.localeCompare(b.child) || a.e.date.localeCompare(b.e.date) || (a.e.start ?? "").localeCompare(b.e.start ?? ""));
  const lines = order.map((u, i) => {
    const id = `E${i + 1}`;
    ids.set(id, u);
    const time = u.e.start ? `, ${u.e.start}${u.e.end ? `–${u.e.end}` : ""}` : "";
    const range = u.e.endDate ? ` to ${day(u.e.endDate)}` : "";
    const from = u.own ? `Wilma: ${ownSource(u.e)}` : `from ${sourceOf(u)}: "${u.e.origin!.quote}"`;
    return `${id} · ${pupilName(snap, u.child)} · ${day(u.e.date)}${range}${time} · ${KIND_WORDS[u.e.kind]} · "${u.e.title}" · ${from}`;
  });
  const children = snap.children.map((c) => pupilName(snap, c.number)).join(", ");
  const input = [`The children: ${children}.`, `The week from ${day(monday)}.`, "", "Entries:", ...lines, "", "Sources:", ...sources].join("\n");
  return { input, ids };
}

/** The answers as verdicts, by unit; an entry left unanswered is kept. */
export function verdictsOf(answer: Answer, ids: Map<string, ReviewUnit>): CalendarReview["verdicts"] {
  const verdicts: CalendarReview["verdicts"] = {};
  for (const [id, u] of ids) {
    const a = answer.entries.find((x) => x.id === id);
    const into = a?.verdict === "join" && a.into ? ids.get(a.into) : undefined;
    const verdict: ReviewVerdict =
      a?.verdict === "drop" ? { drop: a.why ?? "same" } : into ? { into: into.unit } : { keep: true, title: a?.title ?? null };
    verdicts[u.unit] = { fp: u.fp, verdict };
  }
  return verdicts;
}

/** Review the weeks that need it (after the reading, or from the eval suite). */
export async function runReview(): Promise<void> {
  const s = getState();
  const cfg = s.settings.calendarReview;
  if (cfg?.off || !intelligenceOn(s.settings) || !s.snapshot) return;
  const scope = accountScope();
  const identity = providerIdentity(s.settings);
  const current = () => scope === accountScope() && intelligenceOn(getState().settings) && providerIdentity(getState().settings) === identity && Boolean(getState().snapshot);
  const now = today();
  const from = mondayOf(now);
  const snap = s.snapshot;
  const feed = buildFeed(s);
  const local = s.local.calendar;
  const events = calendarEvents(snap, feed, local, { from, until: addDays(now, SYNC_DAYS), children: [], leftOut: s.local.leftOut }, s.luna).filter((e) => goesToCalendar(e, local));
  const model = reviewModel();
  for (const [monday, units] of reviewUnits(events)) {
    if (!current()) return;
    if (monday < from || !needsReview(units, monday, { unsure: cfg?.unsure, all: cfg?.all ?? REVIEW_EVERY_WEEK })) continue;
    const h = weekHash(units);
    const had = getState().local.calendar?.reviews?.[monday];
    if (had && had.hash === h && had.v === CALENDAR_REVIEW && !had.error) continue;
    const { input, ids } = reviewInput(snap, units, feed, monday);
    let review: CalendarReview;
    try {
      const answer = await respond<Answer>({ name: "calendar_review", instructions: INSTRUCTIONS, input, schema: SCHEMA as unknown as Record<string, unknown>, model, effort: cfg?.effort ?? REVIEW_EFFORT });
      review = { v: CALENDAR_REVIEW, hash: h, at: Date.now(), model, verdicts: verdictsOf(answer, ids) };
    } catch (err) {
      // A refused key or the AI limit stops the run; the week's read entries wait. A busy moment is asked again next time.
      if (err instanceof LunaError && err.retryable) continue;
      if (!(err instanceof LunaError) && !(err instanceof SyntaxError)) return;
      review = { v: CALENDAR_REVIEW, hash: h, at: Date.now(), model, verdicts: {}, error: err instanceof Error ? err.message : String(err) };
    }
    if (!current()) return;
    setState((st) => {
      const calendar = st.local.calendar ?? { decisions: {}, kinds: {} };
      return { local: { ...st.local, calendar: { ...calendar, reviews: { ...keptReviews(calendar.reviews, now), [monday]: review } } } };
    });
  }
}
