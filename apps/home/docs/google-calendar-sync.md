# WilmAI Home: Google Calendar sync (plan)

Planned 22 October 2026, extended 2 December 2026 (keeping the calendar up to
date in the background, and how to reach Google). The groundwork without Google
is built (below); the Google part isn't started.

Goal: Home replaces the OpenClaw job that today puts Wilma's dates in the
family calendar.

The Calendar view already decides what belongs in the family calendar. This
feature writes those events to a calendar of the app's own in the user's Google
account and keeps it up to date, straight from the user's computer, with no
WilmAI server.

## Decided earlier (8 October 2026)

- Google first, through the Calendar API. Outlook (Microsoft Graph) later.
- The app makes **its own calendar** and asks only for
  `calendar.app.created`: it can't see or change any other calendar.
- Desktop OAuth with PKCE. The browser opens Google's consent page and the
  answer comes back to the app.
- Which kinds sync is the existing setting in the Calendar view's "To the
  family calendar" card. Sure events sync by themselves, and suggestions sync
  once they're added.
- Titles are the calendar's own: "First: title", siblings "A, B: title", a
  holiday for every child bare, and markers in parentheses.
- An event the app wrote is removed when its source goes away, with no
  duplicates.

## Decided 22 October 2026

- The calendar groundwork first, in the app, with nothing about Google; Google
  is a later, separate step.
- An event deleted in the outside calendar counts as Dismiss: the app doesn't
  put it back.
- An event's description is its short detail and where it's from, never the
  school's whole message.

## What's there already

- `CalEvent` and `calendarEvents()` in `src/data/calendar.ts`.
  `goesToCalendar()` says what syncs (the kind is on and the event is sure or
  added), and `calendarTitle()` writes the title.
- `local.calendar.decisions` (added or dismissed) and `local.calendar.kinds` in
  `src/data/model.ts`. The settings card says "Google Calendar comes next".
- The background sync runs every 10 minutes, even with the window closed
  (`wilmai:tick` from `shell.rs`), but only while notifications are on. With
  them off, a hidden window only keeps the session alive (`keepAlive`).
- After every Wilma sync the engine starts the reading (`runLuna`), which ends
  in `afterReading()`.

## Groundwork (done 22 October 2026, uncommitted)

- `src/data/calendar.ts`: an exam without a Wilma id is keyed by its day and
  subject; one source's events that would share a key are all told apart by
  their titles; the same event from two places keeps the key of the first one
  the school said and is sure if either is; the parent's word counts on any of
  an event's keys (`aliases`, `calendarDecision`). This also fixed two bugs in
  today's Calendar view: dismissing an event two messages mention didn't stick,
  and adding one could be lost when the other source came first.
- `src/data/calendar-sync.ts`: `syncEntry` (an event as a calendar service
  takes it), `wantedEntries` (what goes there, for every child, in the window),
  and `reconcile` (what to add, change, remove, and dismiss), with no service
  behind it yet.
- `evals/calendar-sync.test.ts`, in `test:ai`.

Still to do before Google: call `wantedEntries` from the engine after a Wilma
sync and the reading, with `complete` from that sync.

## What had to change first

1. **Stable event keys.** The key is what ties a Google event to its source.
   Today:
   - Read events use `itemKey:date@start`, so a re-read that moves the date
     changes the key.
   - Their `+` suffix depends on the order the events were read.
   - Exams fall back to id `0` when Wilma gives none.
   - A merged twin keeps whichever key it saw first.

   Make the keys come from the source, not the date:
   - read events: item and index within the reading;
   - exams without an id: child, date and subject;
   - merging in a fixed order.

   A changed key only means delete and create, which is safe, but it shouldn't
   happen on every sync.
2. **Compute the calendar in the engine.** Today `calendarEvents()` only runs in
   the views' `useMemo`. The sync needs it after `runLuna()` too, for every child
   and a fixed window, not the visible month.
3. **Only delete on complete data.** If reading a source failed, or Wilma
   signed out mid-sync, skip deletions for that sync. Missing data must never
   look like cancelled events.

A test: build the events from the same snapshot twice, with the inputs shuffled,
and check that the keys come out the same. Add it to `test:ai` with the other
calendar tests.

## Only what's worth it (2 December 2026)

A family calendar full of noise gets ignored, and then the sync is worth
nothing. So the bar for writing to it is higher than for showing an event in
Home's Calendar view.

### What the real calendar looks like today

The app's compare report (`luna-compare.md`, 2 December) lists the events read
from messages for the next eight weeks for a family with two children: 22 in
all.

- 10 are suggestions, rightly: optional support lessons, the parents'
  association, an open day, an order to place. They'd wait for the parent.
- 12 are sure. One is a deadline (off by default), so 11 would go to the family
  calendar. Read by a parent, about half of those don't belong there:
  - **one day's programme as several entries**: a Saturday school day as three
    (the service, the report cards, the meal), each at its own time;
  - **one change twice**: a changed school day from two places, at two times
    and with two titles. The bulletin gave each grade its own hours, and the
    reading gave the older grade's time to both children, so the younger one
    got two entries;
  - **things during the school day that need nothing from home**: a reading
    hour, and a staff meeting about the class.
- None had a wrong date. The noise is about whether an entry is worth having
  and how many entries a day gets, not about reading.

The eval suite doesn't see this: its calendar checks (551 of 552 with
`checks-all`) look at each item's events (the date, whose, the days that stay
empty), never at the calendar a week of items makes together.

### What the family's own calendar holds (looked at 2 December 2026)

The family's Google calendar, which the OpenClaw job has filled from Wilma
since February, with the parent's own entries next to it: about 210 one-off
entries in 2026, besides the weekly hobbies. About 120 are school's:

- **Exams**, about 70, all-day, "Child: Subject koe (topic)": word tests, map
  tests, oral exams and talks, and a make-up exam for an exam the child had
  missed (not the school's list of make-up days).
- **Changed school days**, with the hours in the title or as the entry's
  time: the first day, a celebration, a sports day, a culture day, a Saturday
  school day and the day off that pays it back, the day off after a camp.
- **Holidays**, as several-day entries for both children.
- **Away from school during school hours**: trips (a concert hall, an island,
  a park, a library), a camp, a work-experience week, a business-game visit, a
  charity run.
- **At school, but a slot of the child's own**: the school photo, each child at
  their class's time.
- **For the parents**: the parents' evenings of the child's own class or
  grade, a remote application evening for one grade, a learning discussion
  booked on Teams, the spring celebration.
- **Evenings the child takes part in**: a school disco, a class picnic, a
  concert the child performs in. And one optional test the family added once
  the child had signed up for it.
- **Deadlines, five, marked ⚠️**: forms back (a work-experience contract and
  certificate, a photo permission), an application (the school travel card),
  a long assignment handed in.

Not there: a reading hour, a play or an author's visit during lessons, a lunch,
a teachers' meeting about the class, another grade's lecture, the open
invitations to concerts, the parents' association, an optional group, an open
day for new families, the make-up exam days as a list, the day laptops were
handed out, a lesson being filmed.

Against Home's eight weeks above, every sure event Home would push either
matches an entry there (the celebration day, the Christmas party, a show one
child goes to) or is one of the noise patterns already listed. Nothing in
Home's list is missing from the family calendar except the deadlines, which
are off.

What this changes:

1. **Deadlines go in.** The family keeps the dates of its own steps: a form
   back, an application, a piece of work handed in. Turn `deadline` on by
   default, for the guardian's steps (and a pupil's own big hand-in); a
   step marked done in Home leaves the family calendar. Deadlines of optional
   things stay suggestions, as now.
2. **The new question's wording** (below) must keep the school photo and
   outings during school hours: both happen in the ordinary school day, and
   the family keeps both.
3. **The review judges each child's day**, not each event: one entry can be
   right for one child and a duplicate for the other (the changed day at two
   grades' times). Its answer can take a child off an entry. Part of that
   case was the reading's: the "whose" question saw only the title and the
   date, so two same-titled events at different times couldn't be told apart.
   It now sees the time and the school's words (fixed 2 December; right in
   2 of 3 runs, from none). What's left is the review's: an event and a
   "changed day" entry for the same change.
4. **Titles name the day**: the celebration, not "a changed day", and a
   changed day shows its hours. The entry carries its end time already.
5. **What the family joins stays a suggestion**: the disco, the class picnic,
   the optional test. The family added them, but only it knows that it will
   go. The Calendar card should show how many suggestions are waiting, so they
   aren't missed.

The private eval cases now carry the family's real answer (tag `family-truth`,
16 cases from the same weeks), and two made-up cases follow the patterns
(a changed day timed by grade; a camp, the day off after it and its form).

The `wilma-triage` skill that drives the OpenClaw job says much the same,
with two differences. It skips "concerts, cultural performances", but the
family keeps a concert trip during school hours and a concert the child
performs in: what counts is whether the day changes, not what the event is.
And its "day-before logistics" (later start, what to bring, return time) are
what an entry's description should say for a changed day or a trip: its
hours and what to bring, from the school's words.

### Three levels of trust

1. **Wilma's own data** (Wilma's exam list, a booked time from an invitation,
   the timetable's days off and changed days) goes in by itself when its kind
   is on. No AI.
2. **Sure events read from messages** go in after the review below.
3. **Suggestions** wait for the parent in the Calendar view, as now.

### One more cheap question per event

The reading asks, for each event, whether the date is right, whether it's the
family's, and whom it's for. Add one more Decisions question (Luna,
probabilities, in the same call):

> Does it change the family's day or need something from home: the pupil away
> from school, even within school hours (a trip, a visit, a camp, work
> experience), at school at other hours (a first school day, a shortened
> day), a day off, a school day on a
> Saturday, a whole day unlike an ordinary school day (a sports day, a theme
> day), a party or celebration at school (not just a meal), a slot of the pupil's own (an exam, a school photo, a meeting with the
> teacher), an evening or an event for the guardians of the pupil's class or
> grade, or something to bring, prepare, pay, sign or return? No if it is
> part of the pupil's ordinary school day at school and needs nothing from
> home (a reading hour, a visitor or a performance during a lesson, a lunch,
> the teachers' meeting, or a lesson of the timetable held somewhere else,
> like PE at a field or a beach), or an open invitation outside school hours
> to a concert, show or fair anyone may come to (tickets on sale), unless the
> text says the pupil performs in it. A show or concert the class goes to
> during the school day is a trip.

A "no" keeps the event in Home's Calendar view but out of the family calendar,
unless the parent turns on "Things during the school day". An exam always
counts (it needs preparing). The question is asked for the events in the sync
window, not as a reason to read everything again. (Revised 2 December after
the family's own calendar: the first wording left out the school photo and
outings during school hours, which the family keeps.)

### The review: a stronger model, rarely

The reading sees one item at a time, so it can't see that three entries are
one Saturday, or that a bulletin and the timetable describe the same changed
day. A review of the whole week can:

- **Input:** for one week, every event that would go to the family calendar
  (sure, its kind and child on) and what's already there, each with its kind,
  day, time, whose, title, the school's own words and the message's subject,
  and whether it's Wilma's own data. The children and their classes.
- **Answer, per child and day:** for each event that child has that day, its
  own entry, part of another entry (which), or left out (the same as another,
  nothing for the family, not this child's). An event for two children can stay
  for one and be left out for the other. A group gets one title and starts at
  its earliest time.
- **It can't add an event or move a date.** It works only on what the reading
  found and checked, so it can't make anything up. Wilma's own data can be
  joined to another entry but never left out.
- **Every week with a read entry** (since 3 December; first planned only for
  weeks with something to judge: a child's day with two or more entries, or
  an unsure entry), asked again only when an entry in it changes.
- **The same answer every time:** kept by a hash of its input, until
  something in that week changes. A joined entry keeps the key of the first
  event the school mentioned, so Google sees changes, not new events.
- **The model:** Luna at medium (decided 3 December, below: it reviewed as
  well as Sol for a tenth of the cost; about $0.0005 a week reviewed).
  With local AI, the local reader, or no review, so read events become
  suggestions. When the review can't run (the AI limit is reached, OpenAI
  can't be reached), read events wait; they never go in unreviewed. Wilma's own
  data goes in either way.

Later, maybe: the parent's own dismissals as examples for the review ("this
family leaves these out").

### The review as built (3 December 2026, uncommitted)

`data/calendar-review.ts` (which weeks, what the review is shown, what its
answers do) and `luna/review.ts` (asking). It runs after the reading, from
this week on, for each week with a child's day of two or more entries (one
read from a message), cached by the week's entries. The reviewer sees each
child's entries with their kind, day, time, title and the school's words, and
the messages they come from (up to 2,500 characters each). Its answer per
entry: keep (with a title naming the occasion when others join it), join into
another entry of the same child that day, or drop (the same, nothing for the
family, not this child's). Code makes sure it can't drop Wilma's own data,
join an exam from Wilma's list away, or join across children or days. A read
entry in a week that needs a review and has none waits.

Measured on the eval cases (25 for the family calendar, 3 runs) and on a real
term (the family's real messages, 10 August to 31 December, against the
family's own calendar, `evals/family-truth.ts`, 3 runs):

| | Cases | Real term: the family's | Real term: found | Twice | Review a term |
| --- | ---: | ---: | ---: | ---: | ---: |
| No review | 92 % | 59 % | 25.7/30 | 9.7 | – |
| Luna reviews the weeks to judge | 95–96 % | 79 % | 25.7/30 | 1.0 | $0.003 |
| Luna reviews every week | 97–98 % | 83 % | 24.7/30 | 1.0 | $0.004 |
| Sol 6.1 / 6.2 review (1 run) | 93–96 % | 67–78 % | 22–24/30 | 0–5 | $0.04–0.06 |

Luna reviews as well as Sol for a tenth of the cost, so it's the default.
Reviewing every week takes out the single noisy entries (a PE lesson at the
beach, a filmed lesson); against the first answer key it sometimes dropped a
real one, but against the corrected key (below) it finds as much, so it's
the default since 3 December (`REVIEW_EVERY_WEEK`). What's left on the real term is mostly deadlines
the family didn't keep (four or five a term; in the app a step marked done
leaves), and entries the export can't show (a time booked in Wilma, the
holidays from the pinned bulletin, a homework deadline).

### Two real terms, and what the parent wants (3 December 2026)

A second term (the spring) was added to the real-world check: the app keeps a
message's text only for recent months, so the spring's messages were fetched
once with the CLI and kept with the private answer key. Only the older
child's entries count there (the younger one's school then isn't on this
login), and there are no bulletins in it.

The family's own calendar turned out to miss things: Home's entries it
didn't have were shown to the parent, who wanted all of them: deadlines of
every kind (forms back, sign-ups and surveys, school work handed in), sports
days at a field, a charity work day, term-end changes (an early finish, a
service at the cathedral), a school yard party, and public holidays. The
answer keys now have them, and the question counts a party or celebration at
school.

Scored again against the corrected keys (the last run before that wording):

| | Autumn: the family's | Autumn: found | Spring: the family's | Spring: found |
| --- | ---: | ---: | ---: | ---: |
| No review | 73 % | 30/38 | 100 % | 12/19 |
| Luna reviews the weeks to judge (the default) | 92 % | 30/38 | 100 % | 12/19 |
| Luna reviews every week | 97 % | 28/38 | 100 % | 11/19 |

So nine in ten or more of what Home writes is what the family wants; what's
left is the school's open concerts now and then, and one entry twice a term.
What Home misses is mostly what the replay can't see: bulletins (the spring
has none, the pinned ones have no text in the export), times booked in Wilma,
the exam list and the timetable. A few are judgement: the Christmas party
read as ordinary school (the party wording is for this), the TET week only a
suggestion, and a concert the child performs in (the text doesn't say she
does; a suggestion the parent adds).

The confirming run (3 runs of each term and of the cases, with the party
wording, against the corrected keys):

| | Cases | Autumn: the family's | Autumn: found | Spring: the family's | Spring: found | Review a term |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| No review | 92 % | 69 % | 31.3/38 | 92 % | 12.0/19 | – |
| Luna, the weeks to judge | 97 % | 94 % | 31.3/38 | 93 % | 11.3/19 | $0.003 |
| **Luna, every week (the default)** | **98 %** | **96 %** | 31.0/38 | **95 %** | 11.3/19 | $0.004 |

Left: about one entry twice a term (a concert trip read from two messages),
a fun sports day at a field read as an ordinary PE lesson (the question's
example "PE at a field" is too wide), and the TET week only a suggestion.

Next for the suite: the export should carry the bulletins (pinned ones too)
and Wilma's own data (exams, the timetable's changed days, booked times), so
the real-term check measures everything that reaches the family calendar.

### What the parent sets

A small part of Settings, the same as the Calendar view's card, "To the family
calendar":

- **Children:** each child on or off.
- **What goes there:** exams, days off and holidays, changed school days,
  trips, events, deadlines (off today; to be on, since the family keeps its
  own steps' dates), and a new one, "Things during the school day that need
  nothing from you" (off).
- **Dates read from messages:** "Add them by themselves" or "Ask me first". With
  "Ask me first", every read event is a suggestion until the parent adds it.
  Wilma's own data still goes by itself.

The Calendar view shows the family calendar as it will be (which events go
there, and which stay only in Home, with the reason) before Google is
connected. The parent sees the result before anything is written.

### Measuring it

- A new eval task, the week's calendar: made-up cases after the patterns above
  (a day's programme in one bulletin, a changed day in a bulletin and the
  timetable, an in-school reading hour, a staff meeting). Each checks how many
  entries a day gets and which are left out. Never the real wording.
- A replay of the family's real material through the new question and the
  review, for the numbers and the cost.
- Live: an event the parent deletes in Google or dismisses in Home counts as
  noise (on this computer only). During the run next to OpenClaw, that share
  says whether it's good enough.

## In the background (2 December 2026)

The calendar should stay up to date without the window open. Home is already
most of a background worker: it lives in the menu bar (the notification area on
Windows), and the native side wakes the page every ten minutes. A separate
process that runs after Quit isn't worth it. The engine and the reading are
TypeScript in the web view, so a second process would mean running them
somewhere else. Few people quit a menu bar app.

What's missing:

1. **Start at login.** Nothing runs after a restart until the parent opens the
   app. Add `tauri-plugin-autostart` (a LaunchAgent on macOS, the Run key on
   Windows), started with an argument that goes straight to the menu bar with no
   window. It's a setting in Settings. Connecting a calendar turns it on and says
   so in the card, where it can be turned off.
2. **Sync for the calendar too.** A hidden window syncs only while
   notifications are on (`App.tsx`, `inBackground`). A connected calendar should
   count too. With notifications off, the calendar alone syncs every hour, not
   every ten minutes: its events are days ahead, and fewer reads mean less AI
   reading.
3. **Push after the reading.** When `afterReading()` is done: `wantedEntries`
   for the window, `reconcile` against what's in Google, then the calls. Pass
   `complete` only when that Wilma sync read every login and list without an
   error. Otherwise skip deletions, as planned.
4. **After sleep.** A computer that wakes after hours can wait up to ten
   minutes for the next tick. The tick thread checks the wall clock every
   minute and wakes the page once ten minutes have passed, so a wake is seen at
   once.

What stays as it is:

- A computer that's off or asleep doesn't sync. OpenClaw runs on a machine
  that's always on; Home syncs when the laptop opens in the morning. That's
  enough for dates days ahead. A family that wants it all day runs Home on a
  computer that stays on.
- No new Wilma traffic: the calendar uses the same sync as everything else, so
  the one-session-per-account rules and the pauses when Wilma is in use
  elsewhere stay as they are.
- The card shows when the calendar last updated, and why not if it failed. A
  failed push is tried again on the next tick.

## How to reach Google (looked at 2 December 2026)

OAuth with the app's own calendar stays the way. What else was looked at:

- **A subscription link (.ics URL).** Google fetches it from its own servers,
  so it needs a public address. Home has none, so the family's school events
  would sit on a WilmAI server, which we don't run (the same reasons as the
  dropped relay). Google also refreshes such calendars only every 12–24 hours,
  with no way to make it sooner, and they're read-only, so deleting an event
  can't mean Dismiss.
- **CalDAV.** Google's CalDAV also needs OAuth, with the same kind of client.
  It saves nothing.
- **A service account that shares a calendar.** The key would ship in the app
  for anyone to take, and every family's events would live in one Google
  account WilmAI owns. Or each parent makes their own Cloud project, which no
  parent will do.
- **An Apps Script in the parent's own account.** It needs no WilmAI OAuth
  app, but the parent copies a script, deploys it, clicks through Google's
  "unverified app" page and pastes a URL that is itself a write key. That's
  fine for a developer, not for parents.
- **Invitations by email.** Gmail adds them to the calendar, but sending needs
  a mail account, and every change is another email.

The work in OAuth is mostly a one-time setup, and maybe smaller than planned:
developers report that the Cloud console lists `calendar.app.created` under
**non-sensitive** scopes. Google's documentation doesn't say either way. If it
is non-sensitive, there's no "unverified app" page, no 100-user cap, no demo
video and no 7-day tokens once the app is published. See below.

## How the sync works

One pure function decides, and a thin layer runs the result against Google:

```
reconcile(wanted: CalEvent[], inGoogle: GoogleEvent[], window) -> ops[]
```

- **Wanted:** `calendarEvents()` for every child, from 14 days back to 180 days
  ahead, filtered with `goesToCalendar()`.
- **In Google:** the app's calendar, listed with the private extended property
  `wilmai=1`. The key and a hash of the content travel in the event's private
  extended properties, so the app finds its own events even after a reinstall.
  It doesn't need a ledger of its own.
- **Event ids** come from the key (base32hex of a hash; Google accepts
  client-chosen ids). A retried insert therefore can't make a duplicate; it
  gets a 409, and the app patches instead.
- **Ops:**
  - insert what's new;
  - patch only when the hash changed, so an edit the user made in Google
    survives until the school's version changes;
  - delete what's no longer wanted, inside the window only. Older events stay
    as history.
- **An event the user deleted in Google** comes back from Google marked
  cancelled. Treat that as Dismiss (`decisions[key] = "no"`), so the app doesn't
  put it back.
- **Turning a kind off** deletes those events. Disconnecting asks whether to
  delete the whole calendar too.
- **Times:** timed events in `Europe/Helsinki`, the rest all-day; `endDate` is
  exclusive in Google. No reminders by default; the user can set them on the
  calendar in Google.
- **Description:** the event's short detail and "From Wilma, via WilmAI Home".
  Not the teacher's whole message.
- The sync runs after each Wilma sync and calls Google only when there's
  something to change.

## Rust side

The webview can't reach Google (CSP), and every network command is pinned to
one host. Two new commands:

- `google_connect`:
  1. Starts a one-shot listener on `127.0.0.1` at a random port.
  2. Opens Google's consent page with PKCE (S256) and a `state` value through
     the opener plugin.
  3. Takes the code and exchanges it at `https://oauth2.googleapis.com/token`.
  4. Shows a small "You can close this tab" page.
- `google_call`: calls only `https://www.googleapis.com/calendar/v3/…` and
  refreshes the access token itself.

The refresh token stays on the Rust side, in a file in the app's data folder
(owner-only, scrambled like the other secrets). The webview never sees it.
Disconnecting revokes it at Google.

Google's Desktop clients have a client secret that Google itself says isn't
secret for installed apps. The release build gets the client id and secret the
way it gets the updater key, from config at build time, so they aren't in git.
A build from source without them hides Google sync and says to bring your own
OAuth client.

## In the app

The "To the family calendar" card keeps its kind checkboxes and gains:

- **Connect Google Calendar.** After the browser step it shows the account and
  the calendar's name ("WilmAI: school").
- The last sync and the number of events, and any error, in the same pattern as
  the Updates card.
- **Share with the other parent**, which opens the calendar's settings page in
  Google Calendar. Sharing happens there, because the narrow scope can't share.
  If both parents connect, they get two calendars, so one connects and shares.
- **Disconnect.**

The rest stays as it is: suggestions are added or dismissed in the Calendar
view, as now.

## Google Cloud and verification (Antti's steps)

- **A project with the Calendar API.** Set up the OAuth consent screen
  (External):
  - name "WilmAI Home", logo and support email;
  - home page `https://wilm.ai/en/home`;
  - privacy policy on wilm.ai;
  - authorized domain `wilm.ai`.

  Then a **Desktop** OAuth client and the scope `calendar.app.created`.
- **First, see where the console lists the scope** (Data Access, after adding
  it). Developers report "non-sensitive"; Google's pages don't say.
- **If it's non-sensitive:** publish the app (In production) right away. Any
  Google account can connect, with no warning page, no user cap, and tokens that
  don't expire after 7 days. Only brand verification is left, for the name and
  logo on Google's consent page: the home page, the privacy policy and wilm.ai
  in Search Console. No video.
- **If it's sensitive:**
  - **Testing status:** only listed test users can connect, and their refresh
    tokens expire after 7 days. That's fine for building, not for the beta.
  - **Production, unverified:** a "Google hasn't verified this app" page, and
    at most 100 accounts can ever connect to the project.
  - **Verification**, which typically takes 3–5 business days, needs:
    - wilm.ai verified in Search Console (a DNS TXT record on Cloudflare);
    - a privacy policy on wilm.ai, linked from the home page;
    - an unlisted YouTube video of the consent flow and of how the scope is
      used;
    - a justification of why a narrower scope doesn't exist (it doesn't:
      `calendar.app.created` is the narrowest that can write).
- **The privacy page on wilm.ai** (`apps/site/lib/privacy.ts`, there since
  0.3.0) gets a Google Calendar section after WilmAI Home: school dates go from
  Wilma to the family's own Google calendar, nowhere else, and Google's Limited
  Use statement.

## Order

1. The groundwork: stable keys, the sync's plan, the tests (done).
2. Only what's worth it, with no Google: the new question, deadlines on (a
   done step leaving), titles that name the day, the review per child and
   day, the settings, and the Calendar view showing what goes to the family
   calendar. The eval cases first (made up, and the private cases with the
   family's real answer), then a replay of the real material. Built 2
   December (uncommitted): the question (`pFamily`, `CalEvent.duringSchool`),
   deadlines on with a done step leaving, the "Things during the school day"
   choice in the Calendar card, and an Add for such an event. On the evals
   (`checks-all`, 3 runs) the family calendar went from 81 % to 86–88 %: the
   in-school items stay out, the deadlines and the sports day go in. What's
   left is mostly the review's (two entries for one change, a day's
   programme), and the school's open concert invitation. Still to do: the
   review, titles, the Settings page's own section, the replay.
3. In the background, still with no Google: start at login, syncing for the
   calendar with notifications off, the push after the reading with
   `complete`, and the wake check. Until Google is there, the push only
   computes the plan and logs its counts.
4. Antti: the Cloud project and the scope's classification in the console,
   wilm.ai in Search Console, the privacy page's Google section.
5. The Rust commands and the connect flow, against a test calendar.
6. Reconcile and the card, with unit tests on `reconcile()` and a real run on
   the test calendar over a few days of real syncs, next to the OpenClaw job
   until they agree. Then OpenClaw's job stops.
7. Release when the brand (or, if the scope is sensitive, the app) is
   verified, or unverified for the beta.

Outlook later: Microsoft Graph has no "only calendars this app made" scope, so
it would need `Calendars.ReadWrite`, which is broader.
