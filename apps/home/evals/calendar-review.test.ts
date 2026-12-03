import test from "node:test";
import assert from "node:assert/strict";
import { CALENDAR_REVIEW, familyEntries, needsReview, reviewUnits, weekHash, type CalendarReview, type ReviewVerdict } from "../src/data/calendar-review.ts";
import type { CalEvent } from "../src/data/calendar.ts";
import type { CalendarLocal } from "../src/data/model.ts";

const TODAY = "2026-11-30";
const MONDAY = "2026-11-30";
const A = "1";
const B = "2";

function read(key: string, over: Partial<CalEvent> = {}): CalEvent {
  return {
    key,
    kind: "schedule",
    children: [A],
    title: key,
    date: "2026-12-04",
    endDate: null,
    start: null,
    end: null,
    detail: null,
    itemKey: "n:1",
    source: { kind: "item", key: "n:1", line: null },
    sure: true,
    origin: { key: "n:1", quote: `words of ${key}` },
    ...over,
  };
}
const own = (key: string, over: Partial<CalEvent> = {}): CalEvent => {
  const e = read(key, over);
  delete e.origin;
  return { ...e, itemKey: null };
};

/** A stored review answering each entry (unit `${key}|${child}`) as given, for the week as it is. */
function reviewed(events: CalEvent[], answers: Record<string, ReviewVerdict>): CalendarLocal {
  const units = reviewUnits(events.filter((e) => e.sure)).get(MONDAY)!;
  const review: CalendarReview = {
    v: CALENDAR_REVIEW,
    hash: weekHash(units),
    at: 0,
    model: "test",
    verdicts: Object.fromEntries(units.map((u) => [u.unit, { fp: u.fp, verdict: answers[u.unit] ?? { keep: true } }])),
  };
  return { decisions: {}, kinds: {}, reviews: { [MONDAY]: review } };
}

test("a week needs the review when a child has two entries on a day, one of them read", () => {
  const week = (events: CalEvent[]) => needsReview(reviewUnits(events).get(MONDAY) ?? [], MONDAY);
  assert.equal(week([read("x"), read("y")]), true, "two read entries on one day");
  assert.equal(week([read("x"), read("y", { children: [B] })]), false, "one entry each for two children");
  assert.equal(week([own("exam:1"), own("exam:2")]), false, "Wilma's own entries only (an exam week)");
  assert.equal(week([read("trip", { date: "2026-12-01", endDate: "2026-12-04" }), read("y")]), true, "a range covering another entry's day");
  assert.equal(needsReview(reviewUnits([read("x", { confidence: 0.8 })]).get(MONDAY)!, MONDAY, { unsure: true }), true, "an unsure entry, when asked to");
});

test("read entries wait for the week's review; Wilma's own go in", () => {
  const events = [read("x"), read("y"), own("day:1:2026-12-04")];
  const { entries, held } = familyEntries(events, undefined, { on: true, today: TODAY });
  assert.deepEqual(entries.map((e) => e.key), ["day:1:2026-12-04"]);
  assert.deepEqual(held.map((e) => e.key).sort(), ["x", "y"]);
  assert.equal(familyEntries(events, undefined, { on: false, today: TODAY }).entries.length, 3, "review off: as the reading left them");
  assert.equal(familyEntries([read("x"), read("y")], undefined, { on: true, today: "2026-12-07" }).entries.length, 2, "a past week isn't reviewed");
});

test("a joined entry goes into the other, which starts at the earliest time and takes the review's title", () => {
  const events = [read("celebration", { start: "09:00", end: "12:15" }), read("changed", { start: "08:30", kind: "schedule" })];
  const local = reviewed(events, { [`changed|${A}`]: { into: `celebration|${A}` }, [`celebration|${A}`]: { keep: true, title: "Itsenäisyyspäivän juhla" } });
  const { entries, held } = familyEntries(events, local, { on: true, today: TODAY });
  assert.equal(held.length, 0);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].key, "celebration");
  assert.equal(entries[0].title, "Itsenäisyyspäivän juhla");
  assert.equal(entries[0].start, "08:30");
  assert.equal(entries[0].end, "12:15");
  assert.deepEqual(entries[0].aliases, ["changed"]);
  assert.equal(events[0].title, "celebration", "the events themselves stay as they were");
});

test("the review can't leave out Wilma's own data, and an exam on Wilma's list stays its own entry", () => {
  const events = [read("x"), own("day:1:2026-12-04"), own("exam:7", { kind: "exam" })];
  const local = reviewed(events, {
    [`day:1:2026-12-04|${A}`]: { drop: "same" },
    [`exam:7|${A}`]: { into: `x|${A}` },
  });
  const keys = familyEntries(events, local, { on: true, today: TODAY }).entries.map((e) => e.key).sort();
  assert.deepEqual(keys, ["day:1:2026-12-04", "exam:7", "x"]);
});

test("an entry for two children can stay for one and leave for the other", () => {
  const events = [read("evening", { children: [A, B] }), read("other")];
  const local = reviewed(events, { [`evening|${B}`]: { drop: "not_theirs" } });
  const { entries } = familyEntries(events, local, { on: true, today: TODAY });
  assert.deepEqual(entries.find((e) => e.key === "evening")?.children, [A]);
});

test("an answer counts only for the entry as it was; a changed one waits again", () => {
  const events = [read("x"), read("y")];
  const local = reviewed(events, { [`y|${A}`]: { drop: "nothing" } });
  assert.deepEqual(familyEntries(events, local, { on: true, today: TODAY }).entries.map((e) => e.key), ["x"]);
  const changed = [read("x"), read("y", { start: "10:00" })];
  const { entries, held } = familyEntries(changed, local, { on: true, today: TODAY });
  assert.deepEqual(entries.map((e) => e.key), ["x"]);
  assert.deepEqual(held.map((e) => e.key), ["y"]);
});

test("a join into an entry of another child, or into itself, is ignored", () => {
  const events = [read("x"), read("y"), read("z", { children: [B] })];
  const local = reviewed(events, { [`x|${A}`]: { into: `z|${B}` }, [`y|${A}`]: { into: `y|${A}` } });
  const keys = familyEntries(events, local, { on: true, today: TODAY }).entries.map((e) => e.key).sort();
  assert.deepEqual(keys, ["x", "y", "z"]);
});
