import type { InvitationListing, Message, NewsItem } from "@wilma-client/src/core";
import { aboutShown, loginOfId } from "./logins";
import type { MessageRec, NewsRec, Snapshot } from "./model";
import { getState } from "./store";

/** Children in the family's order (not in the order a sync happened to read them). */
function inFamilyOrder(numbers: string[]): string[] {
  const family = getState().snapshot?.children.map((c) => c.number) ?? [];
  const rank = (n: string) => (family.includes(n) ? family.indexOf(n) : family.length);
  return [...new Set(numbers)].sort((a, b) => rank(a) - rank(b));
}

function mergeMessages(current: Record<number, MessageRec>, lists: [string, Message[]][]): Record<number, MessageRec> {
  const next: Record<number, MessageRec> = {};
  for (const [child, list] of lists) {
    for (const m of list) {
      const before = next[m.wilmaId] ?? current[m.wilmaId];
      const replyCount = m.replyCount ?? 0;
      next[m.wilmaId] = {
        id: m.wilmaId,
        subject: m.subject,
        sender: m.senderName ?? null,
        sentAt: m.sentAt,
        unreadInWilma: Boolean(m.unread),
        replyCount,
        children: inFamilyOrder([...(next[m.wilmaId]?.children ?? []), child]),
        // A new reply means the thread must be read again.
        thread: before?.thread && before.replyCount === replyCount ? before.thread : undefined,
      };
    }
  }
  return next;
}

/**
 * Adds what the family sent, from Wilma's Sent folder. A thread someone answered is in the inbox too, and the inbox's
 * listing wins (its sender is the family, data/feed.ts).
 */
export function withSent(next: Record<number, MessageRec>, before: Record<number, MessageRec>, lists: [string, Message[]][]): Record<number, MessageRec> {
  for (const [child, list] of lists) {
    for (const m of list) {
      const listed = next[m.wilmaId];
      if (listed && !listed.sent) continue;
      const was = listed ?? before[m.wilmaId];
      const replyCount = m.replyCount ?? 0;
      next[m.wilmaId] = {
        id: m.wilmaId,
        subject: m.subject,
        // Who the Sent folder names isn't the sender; the thread says who it went to.
        sender: null,
        sentAt: m.sentAt,
        unreadInWilma: false,
        replyCount,
        children: inFamilyOrder([...(listed?.children ?? []), child]),
        thread: was?.thread && was.replyCount === replyCount ? was.thread : undefined,
        sent: true,
      };
    }
  }
  return next;
}

/** Marks invitations, and reads one again when its sign-up state changed in Wilma. */
function withInvites(next: Record<number, MessageRec>, before: Record<number, MessageRec>, lists: [string, InvitationListing[]][]): Record<number, MessageRec> {
  for (const [, list] of lists) {
    for (const { message, status, extra } of list) {
      const rec = next[message.wilmaId];
      if (!rec) continue;
      const changed = before[message.wilmaId]?.invite?.status !== status;
      next[message.wilmaId] = { ...rec, invite: { status, extra }, thread: changed ? undefined : rec.thread };
    }
  }
  return next;
}

function mergeNews(current: Record<number, NewsRec>, lists: [string, NewsItem[]][]): Record<number, NewsRec> {
  const next: Record<number, NewsRec> = {};
  for (const [child, list] of lists) {
    for (const n of list) {
      const before = next[n.wilmaId] ?? current[n.wilmaId];
      next[n.wilmaId] = {
        id: n.wilmaId,
        title: n.title,
        subtitle: n.subtitle ?? null,
        author: n.author ?? null,
        published: n.published ?? null,
        pinned: Boolean(n.pinned),
        children: inFamilyOrder([...(next[n.wilmaId]?.children ?? []), child]),
        // Text read by an older wilma-client (bulletins kept the page's raw layout before 2) is read again.
        detail: before?.detail?.v === NEWS_TEXT_V ? before.detail : undefined,
      };
    }
  }
  return next;
}

/** What one login's Wilma listed for its children, with family ids (data/logins.ts). */
export interface LoginLists {
  unavailableInvites: Set<string>;
  messages: [string, Message[]][];
  sent: [string, Message[]][];
  news: [string, NewsItem[]][];
  invites: [string, InvitationListing[]][];
}

/** One login's records of the family's messages or bulletins (their ids carry the login). */
function ofLogin<T>(items: Record<number, T>, slot: number): Record<number, T> {
  return Object.fromEntries(Object.entries(items).filter(([id]) => loginOfId(Number(id)) === slot)) as Record<number, T>;
}

/** How bulletin text is read: 2 = as text with its paragraphs and lists (wilma-client's htmlToText). */
export const NEWS_TEXT_V = 2;

/** Replace complete lists only. Keep unseen children and unavailable folders. */
export function mergeLists(s: Snapshot, lists: Map<number, LoginLists>): Snapshot {
  const messages = { ...s.messages };
  const news = { ...s.news };
  const unshown = <T extends { children: string[] }>(items: Record<number, T>) => Object.fromEntries(Object.entries(items).filter(([, x]) => !aboutShown(s, x.children)));
  for (const [slot, read] of lists) {
    const before = ofLogin(s.messages, slot);
    for (const id of Object.keys(before)) delete messages[Number(id)];
    // Unavailable is distinct from a successful empty appointments list.
    const retained = Object.fromEntries(Object.entries(before).filter(([, m]) =>
      m.invite && m.children.some((child) => read.unavailableInvites.has(child))
    ));
    Object.assign(messages, unshown(before), retained, withInvites(withSent(mergeMessages(before, read.messages), before, read.sent), before, read.invites));
    const beforeNews = ofLogin(s.news, slot);
    for (const id of Object.keys(beforeNews)) delete news[Number(id)];
    Object.assign(news, unshown(beforeNews), mergeNews(beforeNews, read.news));
  }
  return {
    ...s,
    messages,
    news,
    firstSyncAt: s.firstSyncAt ?? Date.now(),
    // The first login's is the snapshot's own (from before there were more).
    logins: s.logins?.map((l) => (l.slot && lists.has(l.slot) && !l.firstSyncAt ? { ...l, firstSyncAt: Date.now() } : l)),
  };
}
