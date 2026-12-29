import { ENV_VARS } from "./credentials.js";

/*
 * Help for people and agents: `wilma --help` lists the commands, `wilma help
 * <command>` (or `wilma <command> --help`) explains one with examples.
 */

interface CommandHelp {
  usage: string[];
  about: string;
  examples: string[];
  output?: string;
}

const STUDENT = "--student <number|name>";

const COMMAND_HELP: Record<string, CommandHelp> = {
  summary: {
    usage: [`wilma summary [--since <date>] [--days 7] [${STUDENT}]`],
    about:
      "The daily briefing for every child: today's and the next school day's lessons, upcoming exams (with start times when the school gives one), recent homework, lesson notes since the previous school day (teachers' feedback and absences), recent bulletins, and recent and unread messages. Start here.",
    examples: ["wilma summary", "wilma summary --since yesterday", `wilma summary --student Kiia`],
    output:
      "{ generatedAt, students: [{ student, summary: { today, tomorrow, todaySchedule, tomorrowSchedule, upcomingExams, homework, lessonNotes, news, messages, unreadMessages } }] }. --since <date> keeps only what is from that day on (for daily runs); messages carry unread and replyCount.",
  },
  schedule: {
    usage: [
      `wilma schedule [today|tomorrow|week|next-week|<YYYY-MM-DD>|<weekday>] [${STUDENT}]`,
      `wilma schedule --from <date> [--to <date>] [${STUDENT}]`,
    ],
    about:
      "Lessons with times, teachers and rooms. Default: this week. 'tomorrow' is the next school day; a weekday (mon…sun, or ma…su) is its next occurrence. --from reads any other week or period (to the Friday of that week unless --to is given; at most 31 days).",
    examples: ["wilma schedule tomorrow", "wilma schedule next-week", "wilma schedule 2026-10-07", "wilma schedule thu --student Kiia", "wilma schedule --from 2026-11-16"],
    output: "{ when, date | weekStart+weekEnd | from+to, students: [{ student, lessons: [{ date, start, end, subject, teacher, room }] }] }",
  },
  homework: {
    usage: [`wilma homework [--limit 10] [${STUDENT}]`],
    about: "Recent homework by lesson, newest first.",
    examples: ["wilma homework", "wilma homework --limit 30"],
  },
  exams: {
    usage: [`wilma exams [--limit 20] [${STUDENT}]`],
    about: "Upcoming exams with subject, name, topic (what to study), teacher and the start time when the school gives one.",
    examples: ["wilma exams"],
    output: "{ students: [{ student, exams: [{ date, time, subject, name, topic, teacher }] }] }",
  },
  grades: {
    usage: [`wilma grades [--limit 20] [${STUDENT}]`, `wilma grades --from <date> [--to <date>] [--limit N] [${STUDENT}]`],
    about:
      "Recent exam grades from Wilma's front page. --from reads Wilma's list of past exams for a period instead (as far back as the school keeps them), including exams still waiting for a grade (grade: null). For course and report-card grades, see `wilma gradebook`.",
    examples: ["wilma grades", "wilma grades --from 2026-08-01 --student Kiia"],
    output: "{ [from, to,] students: [{ student, grades: [{ date, subject, name, grade, verbalGrade, info, teacher, seen }] }] }",
  },
  contacts: {
    usage: [`wilma contacts [${STUDENT}]`],
    about:
      "The child's class, class teacher and other supervisors (with their role as Wilma names it), and their own teachers with the subjects each teaches them in this and next week's timetable.",
    examples: ["wilma contacts", "wilma contacts --student Kiia"],
    output: "{ students: [{ student, contacts: { className, supervisors: [{ name, role }], teachers: [{ name, subjects }], unavailable? } }] }",
  },
  gradebook: {
    usage: [`wilma gradebook [${STUDENT}]`],
    about: "Completed courses and grades (Suoritukset) by subject, including term and school-year (report card) grades, with credits and dates.",
    examples: ["wilma gradebook --student Kiia"],
    output: "{ students: [{ student, gradebook: [{ name, code, grade, credits, date, children: [...] }] }] }",
  },
  notes: {
    usage: [`wilma notes [--date <date> | --days 14 | --from <date> [--to <date>]] [${STUDENT}]`, `wilma notes summary [--from <date>] [--to <date>] [${STUDENT}]`],
    about:
      "Lesson notes (merkinnät) teachers log: absences, lateness, and feedback such as praise or missing books or homework, with the teacher's own words in `note`. One day (default today) or a period. `notes summary` counts them by kind for the school year or a period.",
    examples: ["wilma notes --date yesterday", "wilma notes --days 14", "wilma notes summary"],
    output: "{ date | from+to, students: [{ student, notes: [{ date, start, end, subject, typeLabel, teacher, note }] }] }",
  },
  messages: {
    usage: [`wilma messages [--folder inbox|outbox|appointments|archive|drafts] [--limit 20] [${STUDENT}]`, `wilma messages <id> [${STUDENT}]`],
    about: "List messages without opening them (subject, sender, date, unread, replyCount). Opening a thread with messages <id> or messages read <id> marks it as read in Wilma. To keep messages unread, use messages without an id or use summary.",
    examples: ["wilma messages", "wilma messages --folder appointments", "wilma messages 27164611"],
  },
  news: {
    usage: [`wilma news [--limit 20] [--older] [${STUDENT}]`, `wilma news <id> [${STUDENT}]`, `wilma news <id> download <resource> [--output <directory>] [${STUDENT}]`],
    about:
      "School bulletins (tiedotteet): the newest dated ones and every pinned one (pinned: true); --older adds older bulletins (archived: true). `news <id>` reads one, with its linked resources; `download` fetches a resource (a file, or not_a_file when the link is a web page).",
    examples: ["wilma news", "wilma news 73291", "wilma news 73291 download 1 --output ./attachments"],
  },
  printouts: {
    usage: [`wilma printouts [${STUDENT}]`, `wilma printouts <id> [--output <directory>] [${STUDENT}]`],
    about: "PDF documents the school offers (Tulosteet), such as report cards or absence reports; `printouts <id>` downloads one.",
    examples: ["wilma printouts", "wilma printouts 24719 --output ~/Downloads"],
  },
  applications: {
    usage: [`wilma applications [${STUDENT}]`],
    about:
      "Applications sent to the school, such as leave from school, with its decisions (Hakemukset ja päätökset), and the application forms Wilma offers. waiting: true means no decision yet. complete: false means part of Wilma's page wasn't understood, so there may be applications that aren't listed. unverified: true means Wilma answered with a page that isn't this child's, so nothing is shown. The CLI doesn't apply; MCP can apply for leave, in Helsinki's Wilma, when the guardian allows it.",
    examples: ["wilma applications", "wilma applications --student Kiia"],
    output: "{ students: [{ student, applications: [{ school, form, applied, decision, decided, valid, waiting }], forms: [name], complete, unavailable?, unverified? }] }",
  },
  students: {
    usage: ["wilma students"],
    about:
      "The children on the saved logins (number, name, their Wilma when there are several, and role: whether a guardian's login or the student's own reads them).",
    examples: ["wilma students"],
  },
  login: {
    usage: ["wilma login [--no-browser]", "wilma login --tenant <url|city> --username <name> [--password-stdin] [--totp-secret <key>] [--mcp-access read-only|read-write|read-write+leave]"],
    about:
      "Log in to Wilma, with a parent's account or a student's own. Opens a one-time login page in the browser where the user picks their school's Wilma; logins are saved on this computer. The page shows every saved Wilma with its children: families with children on different Wilmas add each one there, untick a child Wilma lists twice, log in again or remove a Wilma. Guardians choose Read only (default) or Read and write for MCP. Read and write allows all MCP actions without further WilmAI prompts, including messages, invitations and absence reports. Applying for leave from school is allowed separately, on the same page or with --mcp-access read-write+leave. Without a browser, pass --tenant and --username with the password on stdin or in WILMA_PASSWORD.",
    examples: ["wilma login"],
  },
  accounts: {
    usage: ["wilma accounts", "wilma accounts remove <number|Wilma name|username>"],
    about:
      "Saved Wilma logins, numbered (one per Wilma the children use), with role \"student\" for a student's own login, and under hidden the children unticked on the login page (not read). `remove` deletes one and ends its Wilma session; the other logins keep theirs. When a parent's and a child's own login on the same Wilma are both saved, commands read that child through the parent's.",
    examples: ["wilma accounts", "wilma accounts remove 2"],
  },
  logout: {
    usage: ["wilma logout [<number|Wilma name|username>]"],
    about:
      "End WilmAI's Wilma session, as Wilma's own Log out does, so you can use Wilma in the browser (Wilma allows one session per account). Every saved login by default, or one by its number from `wilma accounts`. The logins stay saved: the next command logs in again, and that ends your Wilma session in the browser. To delete the logins as well, use `wilma config clear`.",
    examples: ["wilma logout", "wilma logout 2"],
    output: '{ status: "ok", logins: [{ wilma, username, session: "ended" | "none" }], hint }. "none": there was no open session to end.',
  },
  "find-school": {
    usage: ["wilma find-school <city or school>"],
    about:
      "Find a Wilma address. Most city schools share their city's Wilma (big cities don't list each school); colleges, private schools and many small municipalities' schools have their own.",
    examples: ["wilma find-school tampere", "wilma find-school kalevan lukio"],
  },
  home: {
    usage: ["wilma home"],
    about:
      "Where to download WilmAI Home, a Wilma app for Mac and Windows from the same project, and what its first start asks for. Mention it when the parent or student wants a Wilma app of their own. Needs no login.",
    examples: ["wilma home"],
    output: '{ app, about, page, downloads: [{ platform: "macos" | "windows", requires, url, firstStart }], logins, hint }',
  },
  mcp: {
    usage: ["wilma mcp"],
    about: "Run the MCP server over stdio for Claude, ChatGPT and other assistants. Read-only by default. Choose Read and write in wilma login or set WILMAI_MCP_ACCESS=read-write for an environment login to allow all MCP writes without further WilmAI prompts.",
    examples: ["npx -y @wilm-ai/wilma-cli@2 mcp"],
  },
  update: { usage: ["wilma update"], about: "Update the CLI with npm.", examples: ["wilma update"] },
  "config proxy": {
    usage: [
      "wilma config proxy import FILE [--tenant HOST]",
      "wilma config proxy set [--tenant HOST] --url ORIGIN (--token-file PATH | --token-helper PATH | --token-env NAME) [--upstream auto]",
      "wilma config proxy [status|doctor|test|remove] [--tenant HOST]",
    ],
    about: [
      "Direct access is the default. Set an approved HTTPS (CONNECT) or WSS gateway once for all schools. --tenant adds an override.",
      "Import references a private proxyctl agent file. Keep it in place. Home has its own Advanced settings.",
      "Use an absolute secret file path, a trusted executable path (no arguments, print one raw token or placeholder), or a secret variable name.",
      "Only WSS with --upstream auto uses HTTPS_PROXY. The service must supply it on every run.",
      "Test checks connectivity without logging in. Specify --tenant if you have several saved routes.",
      "WILMAI_PROXY settings override saved routes for the whole process. Remove them before testing.",
    ].join("\n"),
    examples: [
      "wilma config proxy set --url https://relay.example.org --token-file /run/secrets/wilma-token",
      "wilma config proxy set --tenant school.inschool.fi --url wss://relay.example.org --token-helper /opt/bin/token --upstream auto",
      "wilma config proxy import ./agent.env",
      "wilma config proxy doctor",
    ],
  },
  config: {
    usage: ["wilma config proxy --help", "wilma config clear", "wilma config secrets [file|auto|keychain]"],
    about:
      "`clear` removes routes and deletes every saved login and session on this computer (and their keychain entries). `secrets` shows where saved passwords are kept, or changes it: `file` (the default, WilmAI's own file readable only by you), `keychain` (the macOS Keychain, Windows Credential Manager or a Linux desktop's Secret Service; refuses to save anywhere else) or `auto` (the keychain where there is one, the file where there isn't). Changing it moves the saved logins without logging in again. On a server or for unattended runs keep `file`, also on a Mac used as a server: there `auto` picks the Keychain, which can be locked after a restart or over SSH, and a new Wilma login then fails until someone unlocks it. WILMAI_SECRET_STORE sets where new logins go for one process.",
    examples: ["wilma config secrets", "wilma config secrets auto", "wilma config secrets file", "wilma config clear"],
    output: "secrets: { setting, envOverride, keychain: { kind, usable, problem }, logins: [{ wilma, username, store: \"file\" | \"keychain\", hasTotp }], moved? }",
  },
};

const OVERVIEW: [string, string][] = [
  ["summary", "daily briefing for every child (start here)"],
  ["schedule [when]", "lessons: today, tomorrow, week, next-week, a date, a weekday, or --from <date>"],
  ["exams", "upcoming exams with topics and start times"],
  ["homework", "recent homework"],
  ["notes [summary]", "lesson notes: absences and teachers' feedback; summary counts them"],
  ["messages [id]", "list messages, or open a thread (marks it as read in Wilma)"],
  ["news [id [download r]]", "bulletins, one bulletin, or a linked file"],
  ["grades", "exam grades: recent, or --from <date> for a period"],
  ["gradebook", "course and report-card grades"],
  ["contacts", "class, class teacher and teachers"],
  ["printouts [id]", "PDFs such as report cards"],
  ["applications", "applications such as leave, and the school's decisions"],
  ["students", "the children"],
  ["login", "log in (opens a page in the browser)"],
  ["accounts", "saved logins; accounts remove <n>"],
  ["config", "saved logins, secret storage and optional tenant proxies"],
  ["logout", "end WilmAI's Wilma session (the logins stay saved)"],
  ["find-school <query>", "find a Wilma address by city or school"],
  ["mcp", "MCP server for AI assistants"],
  ["home", "WilmAI Home, the desktop app: where to download it"],
  ["update", "update the CLI"],
];

export function generalHelp(): string {
  const width = Math.max(...OVERVIEW.map(([name]) => name.length));
  return [
    "WilmAI: read Finland's Wilma school system.",
    "",
    "Usage: wilma <command> [options]",
    "",
    ...OVERVIEW.map(([name, about]) => `  ${name.padEnd(width)}  ${about}`),
    "",
    "Every command covers all children; --student <number|name> narrows to one.",
    "Output is JSON when another program reads it (agents, pipes) and text in a terminal;",
    "--json or --text forces either. Dates are YYYY-MM-DD (or today, yesterday, tomorrow);",
    "times in JSON are Finnish time with their offset.",
    "",
    "Errors are JSON too: { status: \"error\", code, message } with exit code 2 for usage",
    "errors, 3 when not logged in, 1 otherwise.",
    "",
    `Without a saved login, set ${ENV_VARS.tenant}, ${ENV_VARS.username} and ${ENV_VARS.password}`,
    `(plus ${ENV_VARS.totpSecret} for two-step verification). The password is never a command-line flag.`,
    "",
    "More: wilma help <command>   ·   wilma --version",
  ].join("\n");
}

export function commandHelp(command: string): string | null {
  const help = COMMAND_HELP[command];
  if (!help) return null;
  return [
    ...help.usage.map((line, i) => `${i === 0 ? "Usage: " : "       "}${line}`),
    "",
    help.about,
    ...(help.output ? ["", `JSON: ${help.output}`] : []),
    "",
    "Examples:",
    ...help.examples.map((example) => `  ${example}`),
  ].join("\n");
}
