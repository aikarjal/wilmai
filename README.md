# WilmAI

<img src="apps/site/public/og-en.png" alt="WilmAI: Wilma access for your AI assistant. Asked what the kids have at school tomorrow, the assistant answers: Kiia has an English exam on Thursday, units 7 to 9; Eino has swimming, so pack a towel." width="100%">

**Wilma, Finland's school system, with AI.** Two ways to use it, both free and open source:

<table>
<tr>
<td width="50%" valign="top">

<a href="#add-wilmai-to-your-assistant"><img src="assets/readme-assistants-tiles.png" alt="The assistants WilmAI works with: Claude Desktop, ChatGPT Desktop, Grok Bot, Meta Muse, OpenClaw, Claude Code, Codex and the terminal." width="100%"></a>

**For your AI assistant or agent**<br>
An MCP server, a CLI and agent skills. Ask Claude, ChatGPT, Codex, OpenClaw, Grok Bot or Meta Muse about school in plain words, or let your agent post one briefing for the whole family every morning.

**[Set up your assistant →](#add-wilmai-to-your-assistant)**

</td>
<td width="50%" valign="top">

<a href="https://wilm.ai/en/home"><img src="assets/readme-home-top.png" alt="WilmAI Home's Today with a made-up sample family: each child's school day, today and tomorrow." width="100%"></a>

**WilmAI Home, the desktop app**<br>
A fast, modern Wilma app for students and parents: lessons, messages, homework, exams and grades in one view, a notification when something needs you, and AI if you want it. Free and open, now in beta, for Mac and Windows.

**[Download WilmAI Home →](https://wilm.ai/en/home#download)** · [More](#wilmai-home-the-desktop-app)

</td>
</tr>
</table>

[![npm downloads](https://img.shields.io/endpoint?url=https%3A%2F%2Fwilm.ai%2Fapi%2Fbadge%2Fdownloads&label=downloads)](https://www.npmjs.com/package/@wilm-ai/wilma-cli)
[![GitHub stars](https://img.shields.io/github/stars/aikarjal/wilmai?label=stars&color=17545b&style=flat)](https://github.com/aikarjal/wilmai/stargazers)
[![npm version](https://img.shields.io/npm/v/%40wilm-ai%2Fwilma-cli?label=wilma-cli&color=1b2b34)](https://www.npmjs.com/package/@wilm-ai/wilma-cli)
[![MIT license](https://img.shields.io/badge/license-MIT-ffd84d)](LICENSE)

**[wilm.ai](https://wilm.ai)** (English and Finnish) · [Set up](#add-wilmai-to-your-assistant) · [WilmAI Home, the desktop app](#wilmai-home-the-desktop-app) · [Built with WilmAI](#built-with-wilmai) · [Changelog](CHANGELOG.md)

> **You:** What do the kids have at school tomorrow?
>
> **Your assistant:** Kiia has crafts, geography and math, 8:30–14:00, and her English exam is on Thursday (units 7–9). Eino starts at 9:15 with swimming, so pack a swimsuit and a towel.
>
> **You:** Is there anything I need to do this week?
>
> **Your assistant:** Two things. Eino's trip on Friday needs your permission: return the form by Wednesday. And Kiia's art lesson on Monday is marked as an absence, so explain it in Wilma.

WilmAI connects Wilma, the system Finnish schools use for schedules, homework, exams, grades and messages, to the AI assistant or agent you already use. It's an MCP server, a command-line tool and two agent skills, free and open source. There's also [WilmAI Home](#wilmai-home-the-desktop-app), a desktop app of its own for students and parents.

> **Disclaimer:** This is an independent open-source project by a parent, not affiliated with, endorsed by, or connected to Visma or the official Wilma service.

## What you get

- **21 MCP tools.** Summary, schedule, homework, exams, grades and the gradebook, lesson notes and absences, class and teachers, messages with replies, news with attachments, printouts, applications and decisions, and a logout. One call covers every child, across every Wilma the family uses.
- **A CLI for people and agents.** Text in a terminal, JSON when a program reads it: the same JSON as the MCP tools. `wilma summary --since yesterday` returns only what's new, for daily runs.
- **It all runs on your computer.** No WilmAI server, no account, no telemetry. It logs in only to your school's Wilma. MCP starts read-only. Guardians can enable writes for their login. Opening a message marks it as read in Wilma. The password goes into a local login page, never into a chat, and is kept in a file only you can read or, if you prefer, in your computer's keychain.
- **Agent skills.** `wilma` teaches an agent the tools and commands; `wilma-triage` turns them into a morning briefing that flags what needs doing and puts exams in the family calendar.
- **Any school on Wilma.** The login page finds your school's Wilma by city or school name. Two-step verification and families with several Wilmas work.
- **Students can use it too.** With their own Wilma login, a student asks about their own lessons, homework and exams.

## Try it in one line

```bash
# Claude Code
claude mcp add --scope user wilma -- npx -y @wilm-ai/wilma-cli@2 mcp

# Codex
codex plugin marketplace add aikarjal/wilmai && codex plugin add wilma@wilmai

# Any MCP client
npx -y @wilm-ai/wilma-cli@2 mcp

# Just the terminal (Node.js 20.18 or newer)
npm i -g @wilm-ai/wilma-cli && wilma login && wilma summary
```

Then ask about school. The first time, a login page opens in your browser: pick your school's Wilma and log in. The login is saved on your computer.

## Add WilmAI to your assistant

Step-by-step guides for parents, in English and Finnish: **[wilm.ai](https://wilm.ai/en#quickstart)**.

<a href="https://wilm.ai/en#quickstart"><img src="assets/readme-assistants.png" alt="The assistant picker on wilm.ai: Claude Desktop, ChatGPT Desktop, Grok Bot, Meta Muse and OpenClaw, and for the terminal Claude Code, Codex and Terminal, with the Claude Desktop guide open: download one file, open it, ask Claude about school." width="100%"></a>

| Assistant | How | Guide |
|---|---|---|
| **Claude Desktop** (Mac, Windows) | Download [`wilmai.mcpb`](https://wilm.ai/get/claude) and open it; Claude asks whether to install it | [wilm.ai#claude](https://wilm.ai/en#claude) |
| **ChatGPT desktop app** (Mac, Windows) | In Work mode (not Chat), send ChatGPT one message and it installs the plugin itself; or add the MCP server `npx -y @wilm-ai/wilma-cli@2 mcp` yourself | [wilm.ai#chatgpt](https://wilm.ai/en#chatgpt) |
| **Grok Bot** | Send one message; the bot installs the CLI and skill itself | [wilm.ai#grok](https://wilm.ai/en#grok) |
| **Meta Muse** (not in Finland yet) | Send one message; Muse installs the CLI and skill itself, and asks you to save your Wilma login in its vault | [wilm.ai#muse](https://wilm.ai/en#muse) |
| **OpenClaw** | Send one message and OpenClaw installs the CLI and the [`wilma`](https://clawhub.ai/aikarjal/skills/wilma) skill; a second one starts a daily briefing with [`wilma-triage`](https://clawhub.ai/aikarjal/skills/wilma-triage) | [wilm.ai#openclaw](https://wilm.ai/en#openclaw) |
| **Claude Code** | `claude mcp add --scope user wilma -- npx -y @wilm-ai/wilma-cli@2 mcp` | [wilm.ai#claude-code](https://wilm.ai/en#claude-code) |
| **Codex** | `codex plugin marketplace add aikarjal/wilmai`, then `codex plugin add wilma@wilmai` | [wilm.ai#codex](https://wilm.ai/en#codex) |
| **Terminal** | `npm i -g @wilm-ai/wilma-cli`, then `wilma login` | [wilm.ai#cli](https://wilm.ai/en#cli) |

Not supported: Claude and ChatGPT on the web and in the phone apps. Your login stays on your own devices and WilmAI runs no server in between; for updates on your phone, use an agent with its own computer, such as OpenClaw or Grok Bot. Not yet available in Finland: Meta Muse (US and Canada so far), Instinct, and OpenAI dots on consumer plans.

## What you can ask

In your own words; every question covers all your children.

- "What do my kids have going on at school this week?"
- "Is there any homework for tomorrow?"
- "Are there any exams coming up? What should she study?"
- "Has any teacher left a note about Eino this month?"
- "Any new messages from school? Read the attached letter too."
- "How did the last exams go? What was on the spring report card?"

Or give an agent a routine: "Every weekday at 7, post a school briefing for both kids to the family channel, and put new exams in the family calendar." The `wilma-triage` skill does exactly that.

## What's inside

- `packages/wilma-client` – TypeScript Wilma client (auth + parsing + tenant list)
- `packages/wilma-cli` – CLI (`wilma`), browser login (`wilma login`), and MCP server (`wilma mcp`)
- `skills/` – Agent skills (`wilma`, `wilma-triage`); also the plugin root for Claude Code and Codex
- `apps/site` – wilm.ai (Next.js, built as static files and served by Cloudflare Workers)
- `apps/home` – WilmAI Home, the desktop app (Tauri), and its eval suite

## Logging in

```bash
wilma login
```

Opens a one-time page on `127.0.0.1` in your browser. Pick your school's Wilma, log in, and the verified login is saved to `~/.config/wilmai/config.json` (or `$XDG_CONFIG_HOME/wilmai/config.json`; override with `WILMAI_CONFIG_PATH`). The password is entered on that page — never in an agent's chat — and kept in that file, or in your computer's keychain if you choose (see [Credentials & Privacy](#credentials--privacy)).

Children on different Wilmas (say, a city school and a private school or lukio)? Press **Add another school's Wilma** on the same page, or run `wilma login` again. The page works like WilmAI Home's: one row per Wilma with its children, where you can untick a child Wilma lists twice, log in again or remove a Wilma. Every saved login is used together: every command covers all your children. `wilma accounts` lists the saved logins and `wilma accounts remove <number>` removes one. If a parent's login and a child's own login on the same Wilma are both saved (with `wilma login --tenant`), that child is read through the parent's.

Wilma allows one session per account: when WilmAI logs in, Wilma logs you out in your browser, and the other way round. WilmAI keeps its session and logs in again only when Wilma has ended it. To use Wilma in the browser, run `wilma logout` or ask your assistant to log out of Wilma (`wilma_logout`). That ends WilmAI's session and keeps the login; the next command or question logs in again.

Without a browser (scripts, agents on cloud computers), first find the Wilma address:

```bash
wilma find-school <city or school>
```

then:

```bash
WILMA_PASSWORD=... wilma login --tenant <city> --username you@example.com
printf '%s' "$PASSWORD" | wilma login --tenant https://<school>.inschool.fi --username you@example.com --password-stdin
```

Or skip the saved login entirely by setting environment variables, e.g. in an agent's secret settings:

| Variable | Value |
|---|---|
| `WILMA_TENANT` | Wilma address (`https://<school>.inschool.fi`) or city/school name |
| `WILMA_USERNAME` | Wilma username |
| `WILMA_PASSWORD` | Wilma password |
| `WILMA_TOTP_SECRET` | Authenticator setup key, if the account uses two-step verification |

The CLI and MCP server cache sessions next to the config file, even for environment logins. The CLI, MCP server and Home now save sessions under a label based only on the Wilma address and username. They can still pick up an older session automatically. For session sharing, use CLI or extension 2.5.0 or later and Home 0.4.0 or later. Set `WILMAI_NO_SESSION_CACHE=1` to disable CLI and MCP session caching.

Running `wilma` without arguments in a terminal opens an interactive menu.

## MCP server

```bash
wilma mcp
```

A stdio MCP server with these tools: `wilma_summary`, `wilma_schedule`, `wilma_homework`, `wilma_upcoming_exams`, `wilma_grades`, `wilma_gradebook`, `wilma_contacts`, `wilma_lesson_notes`, `wilma_lesson_notes_summary`, `wilma_list_messages`, `wilma_read_message`, `wilma_list_news`, `wilma_read_news`, `wilma_get_news_attachment`, `wilma_list_printouts`, `wilma_get_printout`, `wilma_applications`, `wilma_account`, `wilma_find_school`, `wilma_login`, `wilma_logout`. `wilma_read_message` marks the thread as read in Wilma. Use `wilma_list_messages` or `wilma_summary` to leave it unread. `wilma_logout` ends WilmAI's Wilma session. School data queries cover all children unless `student` is given and use the same JSON as the CLI. If nobody is logged in, tools open the browser login and tell the assistant what to relay.

**Choose access per guardian login.** Open `wilma_login` or run `wilma login`. **Read only** is the default. **Read and write** lets every MCP app using that saved login send messages and replies, manage invitations and report absences for selected children. Applying for leave from school (Helsinki's Wilma so far) is a separate choice under it. WilmAI won't prompt again for individual actions. Return to **Read only** to revoke access. [MCP access and non-interactive setup](packages/wilma-cli/README.md#mcp-access)

The CLI has no commands for answering invitations, sending messages, reporting absences or applying for leave. Home provides its own controls for those actions. The client library provides programmatic access, and each application controls what it lets callers do.

Any MCP client can run it with `npx -y @wilm-ai/wilma-cli@2 mcp`. For Claude Code: `claude mcp add --scope user wilma -- npx -y @wilm-ai/wilma-cli@2 mcp` (`--scope user` makes it available in every project).

Build the Claude Desktop extension locally with `pnpm --filter @wilm-ai/wilma-cli build:mcpb` (output: `packages/wilma-cli/build/wilmai.mcpb`). The release workflow attaches it to each GitHub release.

## CLI

```bash
npm i -g @wilm-ai/wilma-cli

wilma summary                 # daily briefing for every child
wilma schedule tomorrow
wilma exams
wilma notes --days 7          # absences and teachers' feedback
wilma messages                # list without opening threads
wilma messages 27164611       # opens a thread and marks it as read
wilma news 73291 download 1   # a file linked from a bulletin
wilma help <command>
```

Every command covers all children (`--student` narrows), prints JSON when another program reads it and text in a terminal, and gives times in Finnish time. Commands continue the last Wilma session instead of logging in each time. See the [CLI README](packages/wilma-cli/README.md).

News JSON includes structured `resources` for every link in a bulletin. Any resource can be downloaded with `wilma news <news-id> download <resource-id> --output <directory>`. Wilma-hosted files download through the authenticated session; external URLs are fetched with an isolated, unauthenticated request that never carries Wilma credentials. The CLI does not guess whether a URL is a file — it attempts the download and reports `downloaded` or `not_a_file` (a web page answered, e.g. a sign-in wall).

### Skills

```bash
npx skills add aikarjal/wilmai
```

### From source

```bash
pnpm install
pnpm --filter @wilm-ai/wilma-client build
pnpm --filter @wilm-ai/wilma-cli build
node packages/wilma-cli/dist/index.js
```

Working on WilmAI or releasing it: [DEVELOPING.md](DEVELOPING.md). Tests: [TESTING.md](TESTING.md).

## WilmAI Home, the desktop app

**School, sorted.** WilmAI Home is a fast, modern Wilma app for students and parents, free and open, now in beta: messages, timetables, homework, exams and grades for every child in one view, a notification when something new needs you, and optional AI that reads each new message and picks out what needs you and by when.

**[Download for Mac or Windows](https://wilm.ai/en/home#download)** · [What it does](https://wilm.ai/en/home) · [Releases](https://github.com/aikarjal/wilmai/releases?q=home-v)

<img src="apps/site/public/home-today-en.png" alt="WilmAI Home's Today with a made-up sample family: each child's school day, what needs you, and this week's exams and events." width="100%">

- **Children at different schools.** When your children's schools are on different Wilmas (another town, an upper secondary school, a private school), sign in to each one, and every view shows all the children together.
- **Reads and writes.** Reply to teachers, write new messages, sign up for parents' evenings and report absences, without opening Wilma. Pin the messages you keep coming back to.
- **In your language.** The app is in English, Finnish or Swedish, and with AI on it translates messages, bulletins and teachers' notes as they arrive, into Finnish, Swedish, English, Ukrainian or Arabic.
- **For a student too.** Sign in with a student's own Wilma account and choose "A student": the app then reads things from the student's side.
- **AI is optional.** No AI (the default), OpenAI with your own API key (usually tens of cents a month; the app stops at a monthly limit you set), or local AI on an Apple Silicon Mac with 16 GB of memory, where nothing goes to an AI service.
- **Stays on your computer.** No WilmAI server and no tracking. Your Wilma password goes only to your school's Wilma; the app keeps it only if you turn on staying signed in, and then in your computer's keychain (the macOS Keychain or Windows Credential Manager), like your OpenAI key.
- **Updates itself.** New versions arrive in the app, signed with the project's update key; you choose when to install them.

Mac (Apple Silicon, macOS 13.3 or later) and Windows 10 or 11. The installers aren't signed by Apple or Microsoft yet, so the first start needs one extra step: on a Mac, System Settings → Privacy & Security → Open Anyway (the install window has a link); on Windows, More info → Run anyway. On Windows, notifications and local AI aren't there yet.

The source is in [`apps/home`](apps/home) (Tauri, React and Rust), with its own README for building and the eval suite that measures how well the AI reads school messages.

## Built with WilmAI

Parents and developers use WilmAI to connect Wilma to their own apps and AI assistants. Some combine school messages with email and WhatsApp for an evening briefing. Others put tomorrow's lessons on a kitchen display or add exam dates to the family calendar.

WilmAI handles the Wilma login and gives your project structured school data. For an AI agent, start the [MCP server](#mcp-server) with `wilma mcp` so the agent can look up homework, lessons and messages. A script can read JSON from [CLI](#cli) commands like `wilma summary`, or you can use the [TypeScript client](packages/wilma-client) directly in your app.

### Family briefings and assistants

- **[Parent Recap](https://github.com/kinlace/parent-recap)** – Emails each parent a short evening brief in their own language from Wilma, school email, class WhatsApp groups, MyClub, Eepos and eVaka. Runs on the family's own Mac or Windows PC.
- **[Parent Recap Docker](https://github.com/Ageral-Bao/parent-recap-docker)** – A Docker version of Parent Recap for a home server or NAS.
- **[Parenting MCP](https://github.com/acidmole/parenting-mcp)** – Sends homework reminders, school schedules and weekly exam summaries to the family WhatsApp group.
- **[Family Wilma](https://github.com/eerovil/family-wilma)** – Combines several Wilma accounts into one inbox and uses Claude to find events to add to Google Calendar.
- **[Family Agent](https://github.com/henrijantti/family-agent-showcase)** – A showcase of how one family brings Wilma, MyClub, email and calendars together in Telegram and on a kitchen iPad.

### Calendars

- **[Wilmaton Wilma](https://github.com/Gerlitek/wilmaton-wilma)** – Adds exams and dates from teachers' messages to iCloud Calendar and turns weekly timetables into printable coloring pages.
- **[wilma-icald](https://github.com/aok/wilma-rich-ical)** – Creates a calendar feed for each child with lessons, homework, exams and notes from teachers' messages.

### Home Assistant and family dashboards

- **[Wilma Briefing](https://github.com/ahellsten/wilma_briefing)** – Shows the next school day on a Home Assistant dashboard and sends a notification the evening before.
- **[Wilma for Home Assistant](https://github.com/Arvekari/Wilma-HA)** – A Home Assistant integration built on a Python port of WilmAI's TypeScript client.
- **[ha-ai](https://github.com/tonttu/ha-ai)** – Turns schedules, homework and AI summaries of school messages into Home Assistant cards for a kitchen wall display.
- **[Nextday Dashboard](https://github.com/zenix/nextday)** – Shows Wilma schedules, homework and exams alongside Google Calendar, weather and public holidays on a self-hosted dashboard.
- **[Infonäyttö](https://github.com/Bassomarsu/Infopaneeli)** – Puts Wilma messages and timetables, daycare schedules, electricity prices, weather and a shared family calendar on one screen.

**Built something with WilmAI?** [Edit this README](https://github.com/aikarjal/wilmai/edit/main/README.md) and open a pull request with a link to your project and one sentence about what it does.

## Troubleshooting

### Wilma blocks a server or cloud agent (`login_blocked`)

**Most people can skip proxy setup.** WilmAI connects directly by default. Each city or school controls access to its own Wilma. The same agent, including Muse or Instinct, can reach one city and be refused by another.

If you see `login_blocked`, Wilma refused the network before receiving your password. Stop retrying and check which networks the school allows. If direct access works, keep using it. A timeout or a rejected password alone is a different issue.

For a blocked tenant, an operator can run a [self-hosted proxy](apps/proxy/README.md) where the school and provider permit it. Use HTTPS CONNECT for a standard proxy or [secure WebSockets](apps/proxy/README.md#managed-agents-and-websockets) for a managed agent that needs vault substitution during the handshake. WebSockets require CLI/MCP 2.7.0 or Node client 1.12.0 and a compatible gateway. Keep tokens out of chat. A shared hosted service is planned and is currently unavailable.

**[Set up a private proxy on UpCloud, another VPS or a home server](apps/proxy/UPCLOUD.md)**. The walkthrough includes a prompt for your agent, a verified Docker installer for Linux AMD64 and ARM64, automatic HTTPS and separate credentials for Home and scheduled workers.

CLI 2.8.0 and later can [save a default gateway or a school-specific route](apps/proxy/README.md#set-up-once) with `wilma config proxy set`. The CLI and local MCP server then use it automatically. Check availability with `wilma config proxy --help`. Desktop Home has its own optional **Advanced → Wilma connection** settings from version 0.5.0. It stores a separate token. The packaged Claude Desktop extension ignores saved CLI routes.

### `fetch failed` on a managed or corporate laptop

If any command fails with a TLS certificate error, your network is very likely
intercepting TLS ("break-and-inspect") and re-signing certificates with a private
root CA — standard on devices behind a corporate secure web gateway. Node ships its
own CA bundle and ignores the operating system trust store, so a root your browser
already trusts is invisible to Node.

The CLI reports the underlying cause code (for example
`UNABLE_TO_GET_ISSUER_CERT_LOCALLY`) and the fix. In order of preference:

```bash
# 1. Node >=22.19 / >=24.6
NODE_USE_SYSTEM_CA=1 wilma summary

# 2. Node >=22.15 (the flag has wider version support than the env var)
node --use-system-ca "$(command -v wilma)" summary

# 3. Point Node at the proxy root explicitly
NODE_EXTRA_CA_CERTS=/path/to/root-ca.pem wilma summary
```

Never set `NODE_TLS_REJECT_UNAUTHORIZED=0`. It disables certificate verification
entirely, on a network that is already inspecting your traffic.

Two things that make this hard to recognise:

- **A working `npm install` proves nothing.** Inspection policies commonly exempt
  `registry.npmjs.org`, so installing the CLI succeeds while every Wilma request
  fails.
- **`curl` and your browser work fine**, because they use the OS trust store. Only
  Node is affected, which makes the network look healthy.

## Credentials & Privacy

Your Wilma login is stored locally in `~/.config/wilmai/config.json` (or `$XDG_CONFIG_HOME/wilmai/config.json`), readable only by your user account. By default the password is in that file too, obfuscated (not encrypted): one file, the same on every platform, and it works on servers and in unattended runs.

**Prefer the keychain?** Since 2.5.0 the CLI can keep the password and the authenticator key in your operating system's keychain instead: the macOS Keychain, Windows Credential Manager, or a Linux desktop's Secret Service.

```bash
wilma config secrets auto   # the keychain where there is one, the file where there isn't
wilma config secrets        # where each saved login's password is now
wilma config secrets file   # back to the file
```

Switching moves your saved logins without logging in again. On a server, a cloud computer or anything that runs unattended (cron, CI, an agent's own computer), keep the file: with nobody logged in, a keychain can be locked. That includes a Mac used as a server, such as a Mac mini running an agent: on a Mac `auto` always picks the Keychain, which can be locked after a restart or over SSH, and the next new Wilma login would then fail. WilmAI Home keeps its passwords and your OpenAI key in the keychain by itself. Details: [packages/wilma-cli/README.md](packages/wilma-cli/README.md#passwords-in-the-keychain-optional).

The current Wilma session is kept next to the config (`wilmai-sessions.json`, readable only by you, at most 6 hours) so commands don't log in each time; set `WILMAI_NO_SESSION_CACHE=1` to turn that off. `wilma logout` ends the session in Wilma and removes it, keeping the login; `wilma config clear` removes both, and any keychain entries.

The CLI, MCP server and Claude Desktop extension connect directly to your school by default. An optional self-hosted proxy forwards an encrypted connection. Its operator can observe connection metadata such as your IP address, school hostname, timing and traffic volume. Besides Wilma, they open links from school bulletins when you ask for an attachment (only public websites, never with your Wilma login), and once a day they ask npm whether a newer version is out (not when started through `npx`, which fetches the newest version itself; `WILMAI_NO_UPDATE_CHECK=1` turns it off). When an AI assistant uses WilmAI, the school information it reads goes to that assistant's provider, the same as pasting it into a chat; your password does not.

**Do not share your config file.** It accesses the same data as the official Wilma app or website; it is your responsibility to handle that data appropriately.

## License

MIT. Questions, bugs and ideas: [GitHub issues](https://github.com/aikarjal/wilmai/issues). If WilmAI is useful to you, a star helps other parents find it.
