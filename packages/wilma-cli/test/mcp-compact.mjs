// MCP answers drop what costs tokens and says nothing; the CLI's --json keeps its shape.
import assert from "node:assert/strict";
import { compactMessage, compactNews, lessonsByDay, shareCommonNews } from "../dist/mcp-tools.js";

const lesson = (date, start, subject) => ({ date, dayOfWeek: 1, start, end: "09:45", subject, subjectCode: "MA", teacher: "Teacher", teacherCode: "TEA", groupId: 7, room: "101" });
assert.deepEqual(lessonsByDay([lesson("2026-01-12", "08:15", "Matematiikka"), lesson("2026-01-12", "10:00", "Kemia"), lesson("2026-01-13", "08:15", "Biologia")]), [
  { date: "2026-01-12", lessons: [{ start: "08:15", end: "09:45", subject: "Matematiikka", teacher: "Teacher", room: "101" }, { start: "10:00", end: "09:45", subject: "Kemia", teacher: "Teacher", room: "101" }] },
  { date: "2026-01-13", lessons: [{ start: "08:15", end: "09:45", subject: "Biologia", teacher: "Teacher", room: "101" }] },
]);

const message = { wilmaId: 1, subject: "Retki", folder: "inbox", unread: false, replyCount: 0, invitationStatus: null, invitationInfo: null };
assert.deepEqual(compactMessage(message, true), { wilmaId: 1, subject: "Retki" });
assert.deepEqual(compactMessage({ ...message, unread: true, replyCount: 2 }, false), { wilmaId: 1, subject: "Retki", folder: "inbox", unread: true, replyCount: 2 });
assert.deepEqual(compactMessage({ ...message, folder: "appointments", invitationStatus: "Applied" }, false).invitationStatus, "Applied");

assert.deepEqual(compactNews({ wilmaId: 5, title: "T", pinned: false, archived: false }), { wilmaId: 5, title: "T" });
assert.equal(compactNews({ wilmaId: 5, title: "T", pinned: true }).pinned, true);

const a = { student: { studentNumber: "1" }, news: [{ wilmaId: 1 }, { wilmaId: 2 }, { wilmaId: 3 }] };
const b = { student: { studentNumber: "2" }, news: [{ wilmaId: 2 }, { wilmaId: 3 }, { wilmaId: 4 }] };
assert.deepEqual(shareCommonNews({ students: [a, b] }), {
  shared: { news: [{ wilmaId: 2 }, { wilmaId: 3 }] },
  students: [{ ...a, news: [{ wilmaId: 1 }] }, { ...b, news: [{ wilmaId: 4 }] }],
});
assert.deepEqual(shareCommonNews({ students: [a] }), { students: [a] }, "one child: unchanged");
assert.deepEqual(shareCommonNews({ students: [a, { ...b, news: [{ wilmaId: 9 }] }] }).shared, undefined, "nothing in common: no shared");

console.log("mcp-compact: all assertions passed");
