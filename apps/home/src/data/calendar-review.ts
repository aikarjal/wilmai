/*
 * The week's review of the family calendar (docs/google-calendar-sync.md, "The review"). The reading sees one item at a
 * time, so it can't see that a bulletin and a reminder tell of the same change, or that three entries are one Saturday.
 * A stronger model looks at a week of what would go to the family calendar, each child's day at a time, and can join an
 * entry into another of the same child that day, or leave one out (the same as another, nothing for the family, not this
 * child's). It can't add an entry or move a date, and Wilma's own data is never left out.
 *
 * This file is the code side: which weeks need it, what it's shown, and what its answers do. luna/review.ts asks.
 */
import { goesToCalendar, type CalEvent } from "./calendar";
import type { CalendarLocal } from "./model";
import { addDays, mondayOf } from "./dates";
import { hash } from "./hash";

/** The review's version: a change here asks the weeks again. */
export const CALENDAR_REVIEW = "calendar-review@1";

/**
 * Review every week with an entry read from a message, not only weeks with two entries on a child's day: on two real terms
 * and the eval cases (3 Dec 2026, 3 runs) it left less noise (96 % of entries wanted, from 94 %) and found as much, for
 * $0.0006 a term more. Settings.calendarReview.all can turn it off.
 */
export const REVIEW_EVERY_WEEK = true;

/** The review's word on one child's entry. */
export type ReviewVerdict =
  | { keep: true; title?: string | null }
  /** Part of another entry of the same child that day (its unit). */
  | { into: string }
  | { drop: "same" | "nothing" | "not_theirs" };

/** A week's review, kept by the week's Monday (CalendarLocal.reviews). */
export interface CalendarReview {
  v: string;
  /** Of the week's entries as shown to the review: asked again when it changes. */
  hash: string;
  at: number;
  model: string;
  /** By unit (`${event key}|${child}`), with the entry's fingerprint when it was asked. */
  verdicts: Record<string, { fp: string; verdict: ReviewVerdict }>;
  error?: string;
}

/** One child's entry, as the review sees it. */
export interface ReviewUnit {
  /** `${event key}|${child}`. */
  unit: string;
  e: CalEvent;
  child: string;
  /** Wilma's own data (an exam on Wilma's list, the timetable's day, a booked time): exact, never left out. */
  own: boolean;
  /** What the entry was when shown: a verdict counts only for the same. */
  fp: string;
}

/** Wilma's own data has no words read from a message (calendar.ts: `origin`). */
export const ownData = (e: CalEvent) => !e.origin;

const fingerprint = (e: CalEvent, child: string) =>
  hash([e.key, child, e.kind, e.date, e.endDate, e.start, e.end, e.title, e.origin?.quote ?? null, e.sure]);

/** The entries of each week (by its Monday): every child's of every event, at the week its first day is in. */
export function reviewUnits(events: CalEvent[]): Map<string, ReviewUnit[]> {
  const weeks = new Map<string, ReviewUnit[]>();
  for (const e of events)
    for (const child of e.children) {
      const monday = mondayOf(e.date);
      const unit: ReviewUnit = { unit: `${e.key}|${child}`, e, child, own: ownData(e), fp: fingerprint(e, child) };
      weeks.set(monday, [...(weeks.get(monday) ?? []), unit]);
    }
  return weeks;
}

const covers = (e: CalEvent, date: string) => e.date <= date && (e.endDate ?? e.date) >= date;

/**
 * Whether a week has something to judge: a child with two or more entries on one day, one of them read from a message;
 * or (`unsure`) an entry read from a message the reading was less sure of; or (`all`) any entry read from a message. A
 * week with one clear entry a day needs no call unless `all`.
 */
export function needsReview(units: ReviewUnit[], monday: string, opts: { unsure?: boolean; all?: boolean } = {}): boolean {
  if (opts.all && units.some((u) => !u.own)) return true;
  if (opts.unsure && units.some((u) => !u.own && (u.e.confidence ?? 1) < 0.9)) return true;
  for (let k = 0; k < 7; k++) {
    const date = addDays(monday, k);
    const byChild = new Map<string, ReviewUnit[]>();
    for (const u of units) if (covers(u.e, date)) byChild.set(u.child, [...(byChild.get(u.child) ?? []), u]);
    for (const day of byChild.values()) if (day.length > 1 && day.some((u) => !u.own)) return true;
  }
  return false;
}

/** The week's hash: asked again when an entry in it changes. */
export const weekHash = (units: ReviewUnit[]) => hash([CALENDAR_REVIEW, units.map((u) => u.fp).sort()]);

export interface ReviewOptions {
  /** Off (the setting, or no AI): what the reading put there goes as it is. */
  on: boolean;
  /** Weeks before this one aren't reviewed (they're history). */
  today: string;
  /** Review weeks with an entry the reading was less sure of, too. */
  unsure?: boolean;
  /** Review every week with an entry read from a message. */
  all?: boolean;
}

/**
 * What goes to the family calendar: the events goesToCalendar() lets through, with each week's review applied. In a week
 * that needs a review and has none yet (or an older one), entries read from messages wait (`held`); Wilma's own go in.
 */
export function familyEntries(events: CalEvent[], local: CalendarLocal | undefined, opts: ReviewOptions): { entries: CalEvent[]; held: CalEvent[] } {
  const wanted = events.filter((e) => goesToCalendar(e, local));
  if (!opts.on) return { entries: wanted, held: [] };
  // Copies, so the review's changes stay here.
  const copies = new Map(wanted.map((e) => [e, { ...e, children: [...e.children] }]));
  const out = (e: CalEvent) => copies.get(e)!;
  const held = new Set<CalEvent>();
  const thisWeek = mondayOf(opts.today);
  for (const [monday, units] of reviewUnits(wanted)) {
    if (monday < thisWeek || !needsReview(units, monday, opts)) continue;
    const review = local?.reviews?.[monday];
    const verdictOf = (u: ReviewUnit) => {
      const v = review && !review.error && review.v === CALENDAR_REVIEW ? review.verdicts[u.unit] : undefined;
      return v && v.fp === u.fp ? v.verdict : undefined;
    };
    const byUnit = new Map(units.map((u) => [u.unit, u]));
    // Where a joined entry ends up: follow "into" to an entry that's kept, of the same child on a day it covers.
    const target = (u: ReviewUnit): ReviewUnit | null => {
      let at = u;
      for (let hops = 0; hops < units.length; hops++) {
        const v = verdictOf(at);
        if (!v || !("into" in v)) return at === u ? null : at;
        const next = byUnit.get(v.into);
        if (!next || next.child !== u.child || next === u || !(covers(next.e, u.e.date) || covers(u.e, next.e.date))) return at === u ? null : at;
        at = next;
      }
      return null;
    };
    for (const u of units) {
      const v = verdictOf(u);
      // Not answered for this entry as it is now: one read from a message waits for the review (for this child); Wilma's
      // own goes in.
      if (!v) {
        if (!u.own) {
          held.add(u.e);
          out(u.e).children = out(u.e).children.filter((n) => n !== u.child);
        }
        continue;
      }
      if ("keep" in v) {
        if (v.title) out(u.e).title = v.title;
        continue;
      }
      // Wilma's own data is never left out, and an exam on Wilma's list stays its own entry.
      if (u.own && ("drop" in v || u.e.key.startsWith("exam:"))) continue;
      if ("into" in v) {
        const to = target(u);
        if (!to) continue;
        const keeper = out(to.e);
        // The group starts at its earliest time, and ends at its latest.
        const starts = [keeper.start, u.e.start].filter((x): x is string => Boolean(x)).sort();
        const ends = [keeper.end, u.e.end].filter((x): x is string => Boolean(x)).sort();
        if (starts.length) keeper.start = starts[0];
        if (ends.length && keeper.start) keeper.end = ends[ends.length - 1];
        keeper.aliases = [...(keeper.aliases ?? []), u.e.key];
      }
      const mine = out(u.e);
      mine.children = mine.children.filter((n) => n !== u.child);
    }
  }
  const entries = wanted.map(out).filter((e) => e.children.length);
  return { entries, held: [...held] };
}

/** The reviews still worth keeping: from four weeks before this one. */
export function keptReviews(reviews: Record<string, CalendarReview> | undefined, today: string): Record<string, CalendarReview> {
  const from = addDays(mondayOf(today), -28);
  return Object.fromEntries(Object.entries(reviews ?? {}).filter(([monday]) => monday >= from));
}
