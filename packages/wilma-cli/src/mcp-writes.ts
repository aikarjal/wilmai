import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { finnishIsoString, slotState, type MessageRecipient, type WilmaClient } from "@wilm-ai/wilma-client";
import {
  answerInvitation, composeToAll, declineInvitation, leaveDaysProblem, NotOfferedError, prepareAbsenceReport,
  prepareLeaveApplication, prepareMessage, prepareReply, sendAbsenceReport, sendLeaveApplication, sendMessage,
  sendReply, WriteRefusedError,
} from "@wilm-ai/wilma-client/write";
import { createAccess } from "./access.js";
import { withProxyScope } from "./cli-proxy.js";
import { allowsLeave, loadConfig } from "./config.js";
import { resolveAccounts, type ActiveAccount } from "./credentials.js";
import { json, READ_ONLY, textResult } from "./mcp-tools.js";

const target = {
  account: z.string().min(1).describe("Exact writeAccount from wilma_account."),
  student: z.string().min(1).describe("Exact student number on that guardian login."),
};
const messageId = z.number().int().positive().describe("Wilma message ID for this child.");
const words = z.string().trim().min(1);
const writes = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false };
type Target = { account: string; student: string };
type Operation = (client: WilmaClient, beforeSubmit: () => Promise<void>) => Promise<object>;

// An environment opt-in belongs to that one complete environment login. It can never
// turn on writes for a saved profile, even if a credential is missing.
// Applying for leave has a permission of its own: older grants didn't list it.
function grant(account: ActiveAccount, student?: string, leave = false): string | undefined {
  if (account.source === "env") {
    const mode = process.env.WILMAI_MCP_ACCESS;
    return mode === "read-write+leave" || (mode === "read-write" && !leave) ? mode : undefined;
  }
  const p = account.stored;
  if (!p || typeof p.mcpWriteGrant !== "string" || !/^[a-f0-9]{16}$/.test(p.mcpWriteGrant)) return;
  if (leave && !allowsLeave(p)) return;
  if (p.students?.some(s => s.role === "guardian" && s.studentNumber &&
      (!student || s.studentNumber === student) && !p.hidden?.includes(s.studentNumber))) return p.mcpWriteGrant;
}

export function writeAccount(account: ActiveAccount): string | undefined {
  if (!grant(account)) return;
  return account.stored?.id ?? `${account.profile.baseUrl}|${account.profile.username}`;
}

/** Whether assistants may also apply for leave with this login. */
export const mayApplyForLeave = (account: ActiveAccount) => grant(account, undefined, true) !== undefined;

async function recipients(client: WilmaClient) {
  const [list, details] = await Promise.all([client.messages.recipients(), client.student.get()]);
  const directory = new Map<string, MessageRecipient>();
  for (const entry of [...list, ...details.supervisors.map(s => s.recipient), ...details.messageGroups]) {
    if (entry && !directory.has(entry.composePath)) directory.set(entry.composePath, entry);
  }
  return directory;
}

/** All writes go through the same account, role, revocation and one-submit checks. */
export function registerWrites(server: McpServer, disconnected: AbortSignal) {
  let pending = false;
  const attempts: number[] = [];
  async function run(args: Target, signal: AbortSignal, write: boolean, operation: Operation, leave = false) {
    if (write) {
      const now = Date.now();
      while (attempts.length && attempts[0] <= now - 3_600_000) attempts.shift();
      if (pending || attempts.length >= 20) return textResult("Another write is pending or the hourly limit was reached. Nothing submitted.", true);
      pending = true;
    }
    let submitting = false;
    try {
      const config = await loadConfig();
      const account = (await resolveAccounts(config)).find(a => writeAccount(a) === args.account);
      const initial = account && grant(account, args.student, leave);
      if (leave && account && !initial && grant(account, args.student)) {
        return textResult("This login's permission doesn't cover applications for leave. The guardian can allow them on the login page (wilma_login). Nothing submitted.", true);
      }
      if (!account || !initial || signal.aborted || disconnected.aborted) {
        return textResult("No write access for this login and child. Nothing submitted.", true);
      }
      return await withProxyScope(config, async () => {
        const access = createAccess([account]);
        const child = await access.guardianFor(args.student);
        if (!child) return textResult("A verified guardian login for this child is required. Nothing submitted.", true);
        const beforeSubmit = async () => {
          const live = await access.guardianFor(args.student);
          const fresh = (await resolveAccounts(await loadConfig())).find(a => writeAccount(a) === args.account);
          if (!write || submitting || signal.aborted || disconnected.aborted || !live || live.student.name !== child.student.name ||
              !fresh || fresh.source !== account.source || fresh.profile.baseUrl !== account.profile.baseUrl ||
              fresh.profile.username !== account.profile.username || fresh.stored?.credentialsStamp !== account.stored?.credentialsStamp ||
              grant(fresh, args.student, leave) !== initial) {
            throw new NotOfferedError("The login, child or permission changed. Check wilma_account.");
          }
          submitting = true;
          attempts.push(Date.now());
        };
        const result = await operation(child.client, beforeSubmit);
        return json({ ...(write ? { status: "confirmed" } : {}), student: child.student.name, ...result });
      });
    } catch (error) {
      if (error instanceof WriteRefusedError) return textResult("Wilma refused this change. " + error.message, true);
      if (submitting) return textResult("The change may have reached Wilma. Check Wilma. Do not retry.", true);
      return textResult("Nothing submitted. " + (error instanceof NotOfferedError ? error.message : "Could not verify access or the Wilma form."), true);
    } finally {
      if (write) pending = false;
    }
  }

  const tools = [
    server.registerTool("wilma_answer_invitation", {
      title: "Answer an event invitation",
      description: "Sign up for one person, cancel, decline the invitation or undo a decline. Declining cancels a current booking. From wilma_read_message, use an open slot for apply or the chosen slot for cancel or decline with a booking. Copy its id and full start timestamp to slotId and expectedStart. Opens the message as read.",
      inputSchema: {
        ...target, id: messageId, action: z.enum(["apply", "cancel", "decline", "undecline"]),
        slotId: words.optional(), expectedStart: words.optional().describe("Full timestamp with Finnish offset."),
      },
      annotations: writes,
    }, (args, { signal }) => run(args, signal, true, async (client, beforeSubmit) => {
      const { action, id, slotId, expectedStart } = args;
      const checkSlot = (start: Date | null) => {
        if (!start || finnishIsoString(start) !== expectedStart) throw new NotOfferedError("The appointment time doesn't match. Review the invitation again.");
      };
      if (action === "apply" || action === "cancel") {
        if (!slotId || !expectedStart) throw new NotOfferedError("Choose a slot and its start time first.");
        const result = await answerInvitation(client, id, slotId, action, {
          expectedStart: new Date(expectedStart),
          beforeSubmit: async message => {
            const matches = message.invitation?.slots.filter(s => s.id === slotId) ?? [];
            if (message.wilmaId !== id || matches.length !== 1) throw new NotOfferedError("No matching invitation slot.");
            checkSlot(matches[0].start);
            await beforeSubmit();
          },
        });
        return { action, slotId, start: expectedStart, notice: result.notice };
      }
      const result = await declineInvitation(client, id, {
        undo: action === "undecline",
        beforeSubmit: async message => {
          const bookings = message.invitation?.slots.filter(s => s.selected || s.selectedByOther) ?? [];
          const booking = bookings[0];
          if (message.wilmaId !== id || bookings.length > 1 || booking?.id !== slotId ||
              (booking && (action !== "decline" || slotState(booking) !== "chosen")) || (!booking && expectedStart !== undefined)) {
            throw new NotOfferedError("Review any booking this would cancel and include its slot ID and start.");
          }
          if (booking) checkSlot(booking.start);
          await beforeSubmit();
        },
      });
      return { action, notice: result.notice };
    })),

    server.registerTool("wilma_message_recipients", {
      title: "Find message recipients",
      description: "People and groups Wilma offers for a new message. Filter by name, school or group. Use exact recipient IDs for wilma_send_message.",
      inputSchema: { ...target, query: words.optional() }, annotations: READ_ONLY,
    }, (args, { signal }) => run(args, signal, false, async client => {
      const query = args.query?.toLowerCase();
      return { recipients: [...(await recipients(client)).values()]
        .filter(r => !query || [r.name, r.school, r.group].some(v => v?.toLowerCase().includes(query)))
        .map(({ composePath, ...r }) => ({ ...r, id: composePath })) };
    })),

    server.registerTool("wilma_send_message", {
      title: "Send a new message",
      description: "Send plain text to selected recipients from wilma_message_recipients. Groups may reach many people. Multiple recipients may see each other's names. Set collatedReplies for an open discussion.",
      inputSchema: { ...target, recipientIds: z.array(words).min(1), subject: words, text: words, collatedReplies: z.boolean().optional() },
      annotations: writes,
    }, (args, { signal }) => run(args, signal, true, async (client, beforeSubmit) => {
      const directory = await recipients(client);
      const selected = [...new Set(args.recipientIds)].map(id => {
        const entry = directory.get(id);
        if (!entry) throw new NotOfferedError("Unknown recipient for this child. Check wilma_message_recipients.");
        return entry;
      });
      const composePath = composeToAll(selected.map(r => r.composePath));
      const form = await prepareMessage(client, { composePath });
      if (args.collatedReplies && form.collatedReplies == null) throw new NotOfferedError("This form doesn't offer discussion replies.");
      await sendMessage(client, form, { subject: args.subject, text: args.text, collatedReplies: args.collatedReplies ?? false, beforeSubmit });
      return { recipients: form.recipients.length ? form.recipients : selected.map(r => r.name), subject: args.subject };
    })),

    server.registerTool("wilma_reply_message", {
      title: "Reply to a message",
      description: "Send a reply to the sender (private) or everyone in an open discussion (discussion). Use wilma_read_message first. Opening marks the thread read. Refuses a different audience.",
      inputSchema: { ...target, id: messageId, mode: z.enum(["private", "discussion"]), text: words }, annotations: writes,
    }, (args, { signal }) => run(args, signal, true, async (client, beforeSubmit) => {
      const form = await prepareReply(client, args.id);
      if (form.mode !== args.mode) throw new NotOfferedError(`Wilma offers a ${form.mode} reply. Check the intended audience.`);
      await sendReply(client, form, args.text, beforeSubmit);
      return { id: args.id, mode: form.mode, recipients: form.mode === "discussion" ? "everyone on the thread" : form.recipients };
    })),

    server.registerTool("wilma_absence_options", {
      title: "Check absence reporting options",
      description: "The day Wilma currently accepts for this child, available reasons and whether details are allowed.",
      inputSchema: target, annotations: READ_ONLY,
    }, (args, { signal }) => run(args, signal, false, async client => {
      const { date, dateLabel, reasons, acceptsText, guidance } = await prepareAbsenceReport(client);
      return { date, dateLabel, reasons, acceptsText, guidance };
    })),

    server.registerTool("wilma_report_absence", {
      title: "Report an absence",
      description: "Report a child's absence for the exact date and reason selected from wilma_absence_options. Use only details the guardian wants shared with the school.",
      inputSchema: { ...target, date: z.iso.date(), reason: words.describe("Reason value from wilma_absence_options."), text: words.optional() },
      annotations: writes,
    }, (args, { signal }) => run(args, signal, true, async (client, beforeSubmit) => {
      const form = await prepareAbsenceReport(client);
      const reason = form.reasons.find(r => r.value === args.reason);
      if (form.date !== args.date || !reason || (args.text && !form.acceptsText)) {
        throw new NotOfferedError("Date, reason or details unavailable. Check wilma_absence_options again.");
      }
      const { notice } = await sendAbsenceReport(client, form, { reason: args.reason, text: args.text, beforeSubmit });
      return { date: args.date, reason: reason.label, notice };
    })),
  ];
  // Listed only when a login allows applying for leave too.
  const leaveTools = [
    server.registerTool("wilma_leave_options", {
      title: "Check the leave form",
      description: "Wilma's form for leave known in advance, such as a trip: its instructions, the guardian it names as the applicant, and how many applications on it already wait for a decision (null: not known). Works in Helsinki's Wilma so far. For being ill today or tomorrow use wilma_absence_options.",
      inputSchema: target, annotations: READ_ONLY,
    }, (args, { signal }) => run(args, signal, false, async client => {
      const { name, guidance, guardian, maxReasonLength, waiting } = await prepareLeaveApplication(client);
      return { form: name, guidance, guardian, maxReasonLength, waiting };
    }, true)),

    server.registerTool("wilma_apply_leave", {
      title: "Apply for leave",
      description: "Apply to the school for a child's leave on days known in advance. The school decides: wilma_applications shows the decision. Check wilma_leave_options first, and wilma_applications for earlier applications. A waiting one shows the day it was filed (applied), never the days of leave it asks for: don't infer them. If one is waiting that could be for the same days, ask the guardian to check it in Wilma before you submit. One call per child. Use only a reason the guardian wants shared with the school.",
      inputSchema: {
        ...target, from: z.iso.date().describe("First day of leave."),
        to: z.iso.date().describe("Last day of leave. The same as from for one day."), reason: words,
      },
      annotations: writes,
    }, (args, { signal }) => run(args, signal, true, async (client, beforeSubmit) => {
      const { from, to, reason } = args;
      const problem = leaveDaysProblem(from, to);
      if (problem) throw new NotOfferedError(problem);
      const form = await prepareLeaveApplication(client);
      if (form.maxReasonLength && reason.length > form.maxReasonLength) throw new NotOfferedError(`The reason can have at most ${form.maxReasonLength} characters.`);
      await sendLeaveApplication(client, form, { from, to, reason, beforeSubmit });
      return { form: form.name, from, to, reason, guardian: form.guardian,
        notice: "Wilma saved the application and showed it with these days and this reason. It waits for the school's decision." };
    }, true)),
  ];
  for (const tool of [...tools, ...leaveTools]) tool.disable();
  return async () => {
    const accounts = disconnected.aborted ? [] : await resolveAccounts(await loadConfig());
    for (const [list, allowed] of [[tools, accounts.some(a => grant(a))], [leaveTools, accounts.some(mayApplyForLeave)]] as const) {
      for (const tool of list) if (tool.enabled !== allowed) tool.update({ enabled: allowed });
    }
  };
}
