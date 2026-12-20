import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { SCHEDULE_MAX_DAYS, type FetchedAttachment, type WilmaAccess } from "./agent-data.js";
import { normalizeResourceId } from "./downloads.js";
import { toAgentJson } from "./output-json.js";

/*
 * Wilma data tools for the local stdio server (`wilma mcp`) and any other
 * host. Each host decides how a tool call gets a WilmaAccess.
 */

export const INSTRUCTIONS = `Read Finland's Wilma school system for a guardian, or for a student with their own login.
- Use the configured connection. Direct access is the default, also for Muse and Instinct. Don't set up a proxy while access works.
- On login_blocked, stop retrying that tenant: Wilma refused this network before any password was sent. Don't start a new login. Suggest an allowed network first. Only if the tenant blocks this agent and the school and provider permit it, point the operator to https://github.com/aikarjal/wilmai/tree/main/apps/proxy for self-hosted HTTPS CONNECT or secure WebSockets (WSS) (local CLI: wilma config proxy --help, a route for that tenant only). Never choose a proxy automatically or ask for tokens in chat.
- Start with wilma_summary: lessons, exams, homework, lesson notes, news and messages for every child in one call.
- Tools cover every child; pass "student" (name or student number) for one.
- Wilma is mostly in Finnish: answer in the user's language. Write dates as that language does: Finnish "ke 7.10.", English "Wed 7 Oct".
- wilma_read_message marks the message read in Wilma; the lists don't.
- Lesson notes are teachers' feedback and absences. Course and report-card grades: wilma_gradebook. Class and teachers: wilma_contacts.
- Not logged in: relay the login link or instructions exactly; never ask for the Wilma password in chat.
- Wilma allows one session per account, so a WilmAI login logs the user out of Wilma in their browser. If they want the browser, call wilma_logout and call Wilma tools again only when they ask.
- If a result ends with an "Update note", answer first, then pass the note on in one sentence.`;

export const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
// Every tool definition is sent at the start of every conversation: keep descriptions to what changes the
// assistant's behaviour, not a list of the fields the answer shows anyway.
const INLINE_ATTACHMENT_LIMIT = 10 * 1024 * 1024;

const studentArg = z
  .string()
  .optional()
  .describe("Child's name or student number; omit for every child.");

/*
 * MCP answers are read by a model, so they drop what costs tokens and says
 * nothing (measured on a two-child family: list_news -56%, a week's
 * schedule -41%, list_messages -28%). The CLI's --json output keeps its shape.
 */

type StudentLists<K extends string, T> = { students: ({ student: { studentNumber?: string | null } } & { [k in K]?: T[] })[] };

/**
 * Siblings at one school get the same bulletins: those every child lists go
 * once into `shared`, and each child keeps only their own.
 */
export function shareCommonNews<D extends StudentLists<"news", { wilmaId: number }>>(data: D): D & { shared?: { news: unknown[] } } {
  if (data.students.length < 2) return data;
  const lists = data.students.map((s) => new Set((s.news ?? []).map((n) => n.wilmaId)));
  const common = new Set([...lists[0]].filter((id) => lists.every((l) => l.has(id))));
  if (!common.size) return data;
  const shared = (data.students[0].news ?? []).filter((n) => common.has(n.wilmaId));
  return {
    ...data,
    shared: { news: shared },
    students: data.students.map((s) => ({ ...s, news: (s.news ?? []).filter((n) => !common.has(n.wilmaId)) })),
  };
}

/** Lessons grouped by day, without the codes and weekday the names and date already say. */
export function lessonsByDay<L extends { date: string }>(lessons: L[]) {
  const days = new Map<string, Omit<L, "date" | "dayOfWeek" | "subjectCode" | "teacherCode" | "groupId">[]>();
  for (const lesson of lessons) {
    const { date, dayOfWeek: _d, subjectCode: _s, teacherCode: _t, groupId: _g, ...rest } = lesson as L & Record<string, unknown>;
    days.set(date, [...(days.get(date) ?? []), rest]);
  }
  return [...days].map(([date, dayLessons]) => ({ date, lessons: dayLessons }));
}

/** A listed message without its default values: unread only when true, replyCount only when there are replies. */
export function compactMessage<M extends object>(message: M, dropFolder: boolean): Partial<M> {
  const out: Record<string, unknown> = { ...(message as Record<string, unknown>) };
  if (out.unread === false) delete out.unread;
  if (out.replyCount === 0) delete out.replyCount;
  for (const key of ["invitationStatus", "invitationInfo"]) if (out[key] === null) delete out[key];
  if (dropFolder) delete out.folder;
  return out as Partial<M>;
}

/** A listed bulletin without pinned/archived when false (both are optional). */
export function compactNews<N extends { pinned?: boolean; archived?: boolean }>(news: N): N {
  const out: Record<string, unknown> = { ...news };
  if (out.pinned === false) delete out.pinned;
  if (out.archived === false) delete out.archived;
  return out as N;
}

export function json(data: unknown): CallToolResult {
  return { content: [{ type: "text", text: toAgentJson(data) }] };
}

export function textResult(text: string, isError = false): CallToolResult {
  return { content: [{ type: "text", text }], isError };
}

export interface ToolHost {
  /** Run a tool with Wilma access, or return a result explaining why there is none (e.g. not logged in). */
  withAccess(run: (access: WilmaAccess) => Promise<CallToolResult>): Promise<CallToolResult>;
  /** Local hosts can save attachments to disk; returns the saved path. */
  saveAttachment?: (fetched: Extract<FetchedAttachment, { status: "fetched" }>) => Promise<string>;
}

function attachmentResult(
  fetched: FetchedAttachment & { student: unknown },
  savedPath?: string
): CallToolResult {
  if (fetched.status === "not_a_file") {
    return json({
      status: "not_a_file",
      newsId: fetched.newsId,
      url: fetched.resource.url,
      label: fetched.resource.label,
      message: fetched.message,
    });
  }
  const meta = {
    status: "fetched",
    ...(fetched.printoutId ? { printoutId: fetched.printoutId } : { newsId: fetched.newsId, resourceId: fetched.resource.id }),
    label: fetched.resource.label,
    fileName: fetched.fileName,
    contentType: fetched.contentType,
    sizeBytes: fetched.data.byteLength,
    savedTo: savedPath ?? null,
  };
  const content: CallToolResult["content"] = [{ type: "text", text: toAgentJson(meta) }];
  const type = fetched.contentType ?? "application/octet-stream";
  if (fetched.data.byteLength > INLINE_ATTACHMENT_LIMIT) {
    content.push({
      type: "text",
      text: `The file is too large to include here (${(fetched.data.byteLength / 1048576).toFixed(1)} MB). ${
        fetched.resource.authContext === "wilma" ? "Ask the user to open it in Wilma" : `It can be opened at ${fetched.resource.url}`
      }${savedPath ? `; a copy was saved to ${savedPath}` : ""}.`,
    });
  } else if (/^text\/|json|csv|xml/.test(type)) {
    content.push({ type: "text", text: fetched.data.toString("utf-8") });
  } else if (/^image\/(png|jpeg|gif|webp)$/.test(type)) {
    content.push({ type: "image", data: fetched.data.toString("base64"), mimeType: type });
  } else {
    content.push({
      type: "resource",
      resource: {
        uri: fetched.resource.url,
        mimeType: type,
        blob: fetched.data.toString("base64"),
      },
    });
  }
  return { content };
}

export function registerWilmaTools(server: McpServer, ctx: ToolHost): void {
  server.registerTool(
    "wilma_summary",
    {
      title: "School summary",
      description:
        "Daily briefing per child, the best first call: today's and the next school day's lessons, upcoming exams, recent homework, lesson notes since the previous school day, recent bulletins and messages (as in wilma_list_messages). unavailable lists what this Wilma didn't give (\"news\": bulletins aren't shown to this account).",
      inputSchema: {
        student: studentArg,
        days: z.number().int().min(1).max(60).optional().describe("How many days back to include news and messages (default 7)."),
        since: z
          .string()
          .optional()
          .describe("Only what is new from this day on (YYYY-MM-DD or 'yesterday'): bulletins, messages, homework, lesson notes. For daily runs."),
      },
      annotations: { ...READ_ONLY },
    },
    async ({ student, days, since }) =>
      ctx.withAccess(async (a) => {
        const data = await a.summary({ student, days, since });
        return json({
          ...data,
          students: data.students.map((s) => ({
            ...s,
            // The folder stays: the summary mixes the inbox and invitations
            summary: { ...s.summary, messages: s.summary.messages.map((m) => compactMessage(m, false)), news: s.summary.news.map(compactNews) },
          })),
        });
      })
  );

  server.registerTool(
    "wilma_schedule",
    {
      title: "Lesson schedule",
      description:
        "Each child's lessons by day, in time order: today, the next school day, this or next week (Mon-Fri), a date, the next given weekday, or any period with from/to. A day without school isn't listed.",
      inputSchema: {
        student: studentArg,
        when: z.enum(["today", "tomorrow", "week", "next-week"]).optional().describe("Default: week. 'tomorrow' means the next school day."),
        date: z.string().optional().describe("A specific date, YYYY-MM-DD. Overrides 'when'."),
        weekday: z
          .string()
          .optional()
          .describe("Next occurrence of a weekday: mon..sun (Finnish ma..su also work). Overrides 'when'."),
        from: z.string().optional().describe("Start of a period, YYYY-MM-DD. Overrides 'when'."),
        to: z
          .string()
          .optional()
          .describe(`End of the period, YYYY-MM-DD (default: the Friday of from's week). At most ${SCHEDULE_MAX_DAYS} days.`),
      },
      annotations: { ...READ_ONLY },
    },
    async ({ student, when, date, weekday, from, to }) =>
      ctx.withAccess(async (a) => {
        const { students, ...rest } = await a.schedule({ student, when, date, weekday, from, to });
        return json({ ...rest, students: students.map(({ lessons, ...s }) => ({ ...s, days: lessonsByDay(lessons) })) });
      })
  );

  server.registerTool(
    "wilma_homework",
    {
      title: "Homework",
      description:
        "Homework teachers entered, newest first, as far back as Wilma's front page lists it.",
      inputSchema: {
        student: studentArg,
        limit: z.number().int().min(1).max(100).optional().describe("How many entries per child, newest first (default 10)."),
      },
      annotations: { ...READ_ONLY },
    },
    async ({ student, limit }) => ctx.withAccess(async (a) => json(await a.homework({ student, limit })))
  );

  server.registerTool(
    "wilma_upcoming_exams",
    {
      title: "Upcoming exams",
      description:
        "Exams from today on without a grade yet, soonest first, with the topic to study. Graded exams: wilma_grades.",
      inputSchema: {
        student: studentArg,
        limit: z.number().int().min(1).max(100).optional().describe("How many exams per child, soonest first (default 20)."),
      },
      annotations: { ...READ_ONLY },
    },
    async ({ student, limit }) => ctx.withAccess(async (a) => json(await a.upcomingExams({ student, limit })))
  );

  server.registerTool(
    "wilma_grades",
    {
      title: "Exam grades",
      description:
        "Graded exams, newest first, as far back as Wilma's front page lists them. With from: Wilma's past exams for that period, as far back as the school keeps them, including ungraded ones (grade: null). Course and report-card grades: wilma_gradebook.",
      inputSchema: {
        student: studentArg,
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("How many grades per child, newest first (default 20; with from, every exam of the period)."),
        from: z.string().optional().describe("YYYY-MM-DD: past exams from this day on, e.g. 1 August for this school year."),
        to: z.string().optional().describe("YYYY-MM-DD, with from. Default: today."),
      },
      annotations: { ...READ_ONLY },
    },
    async ({ student, limit, from, to }) => ctx.withAccess(async (a) => json(await a.grades({ student, limit, from, to })))
  );

  server.registerTool(
    "wilma_lesson_notes",
    {
      title: "Lesson notes and absences",
      description:
        "Lesson notes (merkinnät): absences, lateness, praise, missing books or homework, in the teacher's words. One day (default today), the last N days, or from/to, which may reach ahead (e.g. a noted make-up exam).",
      inputSchema: {
        student: studentArg,
        date: z.string().optional().describe("YYYY-MM-DD, default today."),
        days: z.number().int().min(1).max(365).optional().describe("The last N days up to today, instead of one date."),
        from: z.string().optional().describe("Start of a period, YYYY-MM-DD, instead of a date or days."),
        to: z.string().optional().describe("End of the period, YYYY-MM-DD (default today; may be after today)."),
      },
      annotations: { ...READ_ONLY },
    },
    async ({ student, date, days, from, to }) => ctx.withAccess(async (a) => json(await a.lessonNotes({ student, date, days, from, to })))
  );

  server.registerTool(
    "wilma_lesson_notes_summary",
    {
      title: "Absences and feedback summary",
      description:
        "Lesson notes counted by kind (absences by reason, lateness, praise, missing materials): this school year, or from a date.",
      inputSchema: {
        student: studentArg,
        from: z.string().optional().describe("YYYY-MM-DD. Default: the start of the school year."),
        to: z.string().optional().describe("YYYY-MM-DD. Default: today."),
      },
      annotations: { ...READ_ONLY },
    },
    async ({ student, from, to }) => ctx.withAccess(async (a) => json(await a.lessonNotesSummary({ student, from, to })))
  );

  server.registerTool(
    "wilma_gradebook",
    {
      title: "Gradebook",
      description:
        "Gradebook (Suoritukset): completed courses by subject with grades, codes, credits and dates, plus term and report-card grades. Exam grades: wilma_grades.",
      inputSchema: { student: studentArg },
      annotations: { ...READ_ONLY },
    },
    async ({ student }) => ctx.withAccess(async (a) => json(await a.gradebook({ student })))
  );

  server.registerTool(
    "wilma_contacts",
    {
      title: "Class and teachers",
      description:
        "Each child's class, class teacher and other supervisors, and the child's own teachers with the subjects each teaches them this and next week. Other staff aren't included.",
      inputSchema: { student: studentArg },
      annotations: { ...READ_ONLY },
    },
    async ({ student }) => ctx.withAccess(async (a) => json(await a.contacts({ student })))
  );

  server.registerTool(
    "wilma_list_printouts",
    {
      title: "List printouts",
      description:
        "PDF documents the school offers (Tulosteet), such as report cards or absence reports. Fetch one with wilma_get_printout.",
      inputSchema: { student: studentArg },
      annotations: { ...READ_ONLY },
    },
    async ({ student }) => ctx.withAccess(async (a) => json(await a.printouts({ student })))
  );

  server.registerTool(
    "wilma_get_printout",
    {
      title: "Get printout",
      description:
        "Fetch one printout PDF so you can read it." +
        (ctx.saveAttachment ? " Set save=true to also save it to the user's Downloads folder." : ""),
      inputSchema: {
        id: z.string().describe("Printout id from wilma_list_printouts."),
        student: studentArg.describe("The student the printout was listed under."),
        ...(ctx.saveAttachment ? { save: z.boolean().optional().describe("Also save the file to ~/Downloads/WilmAI.") } : {}),
      },
      annotations: {
        readOnlyHint: !ctx.saveAttachment,
        destructiveHint: false,
        idempotentHint: !ctx.saveAttachment,
        openWorldHint: false,
      },
    },
    async (args: { id: string; student?: string; save?: boolean }) =>
      ctx.withAccess(async (a) => {
        const fetched = await a.printout({ id: args.id, student: args.student });
        const savedPath =
          args.save && ctx.saveAttachment && fetched.status === "fetched" ? await ctx.saveAttachment(fetched) : undefined;
        return attachmentResult(fetched, savedPath);
      })
  );

  server.registerTool(
    "wilma_list_messages",
    {
      title: "List messages",
      description:
        "Messages newest first, without marking them read. Folder appointments: event invitations (parents' evenings, learning discussions) with invitationStatus (\"Applied\": signed up, time in invitationInfo; \"ExpiredReg\": sign-up closed; null: no answer shown). Full text or time slots: wilma_read_message, which marks it read.",
      inputSchema: {
        student: studentArg,
        folder: z.enum(["inbox", "archive", "outbox", "drafts", "appointments"]).optional().describe("Default: inbox."),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: { ...READ_ONLY },
    },
    async ({ student, folder, limit }) =>
      ctx.withAccess(async (a) => {
        const { students, ...rest } = await a.messages({ student, folder, limit });
        // The folder is the one asked for: listing it on every message says nothing
        return json({ ...rest, folder: folder ?? "inbox", students: students.map((s) => ({ ...s, messages: s.messages.map((m) => compactMessage(m, true)) })) });
      })
  );

  server.registerTool(
    "wilma_read_message",
    {
      title: "Read message",
      description: "Open a message and its replies. This marks the message as read in Wilma.",
      inputSchema: {
        id: z.number().int().positive().describe("Message id from a list."),
        student: studentArg.describe("The student it was listed under (required with several Wilmas)."),
      },
      annotations: { ...READ_ONLY, readOnlyHint: false },
    },
    async ({ id, student }) => ctx.withAccess(async (a) => json(await a.message({ id, student })))
  );

  server.registerTool(
    "wilma_list_news",
    {
      title: "List school news",
      description:
        "School bulletins (tiedotteet): the newest dated ones, then pinned ones; include_older adds older ones (archived). Bulletins every child gets are listed once, under shared. Full text: wilma_read_news. unavailable: [\"news\"] means bulletins aren't shown to this account, not that there are none.",
      inputSchema: {
        student: studentArg,
        limit: z.number().int().min(1).max(100).optional().describe("How many dated bulletins (default 20). Pinned ones are always included."),
        include_older: z.boolean().optional().describe("Also list older bulletins (titles only until read)."),
      },
      annotations: { ...READ_ONLY },
    },
    async ({ student, limit, include_older }) =>
      ctx.withAccess(async (a) => {
        const data = await a.news({ student, limit, includeOlder: include_older });
        return json(shareCommonNews({ ...data, students: data.students.map((s) => ({ ...s, news: s.news.map(compactNews) })) }));
      })
  );

  server.registerTool(
    "wilma_read_news",
    {
      title: "Read news bulletin",
      description:
        "Full text of one bulletin with its attachments and links (fetch one with wilma_get_news_attachment).",
      inputSchema: {
        id: z.number().int().positive().describe("News id from a list."),
        student: studentArg.describe("The student it was listed under (required with several Wilmas)."),
      },
      annotations: { ...READ_ONLY },
    },
    async ({ id, student }) => ctx.withAccess(async (a) => json(await a.newsItem({ id, student })))
  );

  server.registerTool(
    "wilma_get_news_attachment",
    {
      title: "Get bulletin attachment",
      description:
        "Fetch a file linked from a bulletin (e.g. a PDF letter or menu); a link to a web page returns not_a_file with its URL." +
        (ctx.saveAttachment ? " Set save=true to also save it to the user's Downloads folder." : ""),
      inputSchema: {
        news_id: z.number().int().positive(),
        resource_id: z.string().describe("Resource id from wilma_read_news, e.g. resource-1 (or just 1)."),
        student: studentArg,
        ...(ctx.saveAttachment ? { save: z.boolean().optional().describe("Also save the file to ~/Downloads/WilmAI.") } : {}),
      },
      annotations: {
        readOnlyHint: !ctx.saveAttachment,
        destructiveHint: false,
        idempotentHint: !ctx.saveAttachment,
        openWorldHint: true,
      },
    },
    async (args: { news_id: number; resource_id: string; student?: string; save?: boolean }) =>
      ctx.withAccess(async (a) => {
        const fetched = await a.newsAttachment({
          newsId: args.news_id,
          resourceId: normalizeResourceId(args.resource_id) ?? args.resource_id,
          student: args.student,
        });
        const savedPath =
          args.save && ctx.saveAttachment && fetched.status === "fetched" ? await ctx.saveAttachment(fetched) : undefined;
        return attachmentResult(fetched, savedPath);
      })
  );
}
