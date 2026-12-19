# Spaces: the third interface

Classic is a sidebar and one session. Map is a canvas. **Spaces** is a few workspaces per project,
one per piece of work, each a row of screens holding windows you placed yourself. The chat is one window among many; the
workspace's board and live artifacts carry its state, so a long conversation is not where anything
is remembered.

## Model

```
Project
 └─ Workspace (one piece of work, like a Claude Code session: "Fix the flaky upload test")
     ├─ main session      (role `manager`; Claude, made with the workspace and named as it; keeps its board and layout, splits orders
     │                     into cards, starts sub-sessions, makes artifacts)
     ├─ cards             (kanban: to do / doing / review / done; each may belong to a session)
     ├─ artifacts         (live panels: a shell command the server re-runs, or content an agent writes)
     └─ screens[]         (ordered; each holds windows)
          └─ window       (session | board | artifact | terminal | review | files | document | browser | prs | usage |
                           tasks, and the lists to pick from: sessions | worktrees | artifacts)
                           placed in % of the screen; array order is stacking order
```

Sessions carry `workspaceID` and `role` (`manager`, `worker`, `watcher`). A workspace session gets a
short appended system prompt naming its workspace and pointing it at the board tools.

One **global manager** belongs to the whole app: a session in a folder of the app's own (a project
marked `isHome`, left out of every project list) that makes projects and sets up their workspaces.
"Global manager" opens it: ⌘K in Spaces (the top bar holds no manager controls), a button in
Classic and Map; the first use makes it.

## Rules

- A workspace is made like a session: "+" makes one with no name and puts the keys in its master's
  composer; the master's first messages name it, as Claude Code names a session, until the person
  renames it. No workspace is made ahead of time as a topic. Its sub-sessions fold under the master
  in every list (a count and how each is doing); the workspace, not the session, is what you move between.
- The top bar shows only where you are: project › workspace › screen, each with its status dot. A click on
  a part opens the switcher at that level, growing out of the part; a right-click on the workspace gives
  Rename, colour, Fresh main session, All workspaces…, Archive and Delete.
- The switcher (⌥↑) holds every project, a heading and then its open workspaces in the person's order, never
  interleaved. Each row is the workspace's screens as thumbnails in one line; the one in view is live and keeps
  the old all-screens actions (drag a window onto a screen, reorder, rename, add, remove). A right-click on a row
  gives Rename, Fresh main session, Archive and Delete.
- "All workspaces…" lists a project's workspaces newest first, with how each is doing and its master's last line.
  Archive keeps everything and the list brings it back; the last open workspace cannot be archived.

- A workspace never lacks a manager: one is made with it, and again if that session is archived or
  moved away. Being made starts no turn. Managers start at Auto edits whatever came before them.
- A dropped window stays where it was let go until the saved place arrives, or goes back if saving failed.
- Conversations from Claude Code come in as sessions with their history; nothing runs until one is
  written to, and the original is left as it was.
- Nothing is placed or reordered automatically. A new window lands where it covers least of what is
  there; it stays wherever it is dropped. The only rearranging is what the person does in the overviews.
- Artifacts refresh lazily: a command artifact is re-run only when a client is looking at it and
  its last run is older than its interval. Nobody looking means nothing runs.
- GitHub's limit (5,000 requests an hour over REST, 5,000 points over GraphQL) is shared by everything on the
  account, agents' scripts included, so the app asks little: one listing per project every 3 minutes (2 points),
  details only of pull requests that changed (half a point each) and of the open ones every half hour, comments
  only after one of yours moved, notifications with the mark of the last answer (free when nothing is new).
  Once a quota is used up nothing more of it is asked until GitHub gives it back (`server/githubLimit.ts`), and
  people see "GitHub limit reached, back at 03:45" while a panel goes on showing its last answer. A panel's
  command finds the listing the app keeps at `$SLOPERATOR_PULLS_URL`: reading it adds next to nothing.
- An agent artifact with a watcher session is refreshed by a message to the watcher: on Refresh by
  default, at most every 15 minutes otherwise (each is a paid turn), never while the watcher is
  busy. The message names only the artifact; its description reaches the watcher as data.
- An artifact with a command is code: an agent setting one asks the person unless the session has
  full access. So does an agent setting a title or description, or another session as watcher,
  since those become what a watcher is told. Board, screen and content changes are free.
- The board is the memory. "Fresh main session" starts a new one that reads the board,
  leaving the old one in the sessions list.

## What a reload keeps

Everything on screen is where it was: project, workspace, screen, overview, a half-typed question, each
window's and each chat's scroll, the review's file and top line, a half-written comment and the ones
waiting to be sent, the terminal tab, the pull-request filter. `useStoredValue` is for what is kept for
good; `useKeptValue` for what only a reload should bring back. After a server restart terminals reconnect
(a new shell, if theirs is gone) and a cut-off turn says so, with Continue.

## Keys

| Key | Does |
|---|---|
| ⌥← / ⌥→ | previous / next screen; past the first or last one, a new screen there (not while the key is held down) |
| ⌥⌫ | remove this screen: its windows go to the one on its left, or on its right if it was the first |
| ⌥1..9 | screen N |
| ⌥↑ | the switcher, again or Esc to close: ↑↓ workspaces (on into the next project), ⇧↑↓ the next project's first, ←→ screens, Enter goes there with the keys in the main session, 1–9 a workspace, Tab names only, typing finds a project, workspace, session or window |
| ⌥\` | back to the workspace before, in any project; held ⌥ with \` again walks further back |
| ⌥I | the workspace's brief and what happened since you looked, again to put it away |
| ⌥A, or double-click the screen | ask: a box where you are; Enter turns it into an answer window |
| [ ] | in an answer window, an older and a newer version; Esc puts the window in the archive |
| ? | every key |
| ⌥↓ | this screen's windows side by side, again to put them back |
| ⌥D | the dock, with the keys in it: Tab walks, Enter opens, Esc puts it away |
| ⌘⇧A | to the latest thing that happened and was not looked at, else the latest one; in Classic and the map too |
| ⌘⇧L | everything that happened lately, with where; ↑↓ and Enter go there |
| Esc | close an overview, or a list to pick from (sessions, worktrees, artifacts) that is in front |

The ⌥ keys work everywhere, in the switcher's search box, a session's composer, a terminal or an editor too: they are taken before what is focused sees them, so macOS's ⌥ word and paragraph jumps do not work in Sloperator's text fields. ⌥⌫ in a text field still deletes a word. What you typed stays. The `+` at the left and right edge of a screen adds one there.

A window can be dragged on (`carry.ts`): held at the left or right edge for 0.6 s it goes to the screen beside this
one in the person's hand, and on while it is held there, past the last one to a new one. Held above the top, all
screens come up: let go over one, it goes there as it is. Esc puts it back, and takes a screen made for it away. Its
own screen stays mounted until it is let go, so what is in it goes on; on the new screen it is loaded anew.

Two fingers sideways on the trackpad switch screens (`swipe.ts`): the row follows the fingers with the screen beside
pulled in, and after `swipePx` (24 by default, 8 to 160, in the dock settings) it slides on. One gesture switches once,
its momentum included; a gesture ends after 140 ms without wheel events, or when a rising push follows a tail (five
falls in a row) that has died down to a quarter. A sideways scroll that something under the pointer can use (a table,
code, an editor) is that thing's for the whole gesture; only a fresh gesture at its edge moves screens. Sideways means
clearly so (twice the vertical); vertical never switches. `overscroll-behavior-x: none` on the page keeps Chrome's
swipe-back from firing.

Past the first or last screen, by swipe, ⌥←/→ or a window held at the edge, a new screen is made only when the screen
being left has something on it (a window in hand does not count, `growsPast`). From an empty one the row gives (up to
56 px under the fingers, a short bounce for a key) and nothing is made, so no gesture or key piles up empty screens.

Screens slide, however they are switched: to a higher one the row moves left, to a lower one right, in
280 ms (`ScreenSlide.tsx`, one transform on one row). The screen left behind stays mounted until the slide
ends. Nothing slides under an overview, from a removed screen, or with the system's reduced motion on.
An overview zooms out of the screen and back into the one chosen (`OverviewFrame.tsx`, one transform and
one opacity, 240 ms); its thumbnails have the screen's own shape so the zoom ends exactly on it.

## The dock

It waits behind the bottom edge (or the left or right one: Settings) and slides in when the mouse touches it; not
while something is dragged or typed, and it never takes the keyboard. Left: apps, each opened as a window. Middle:
new session, terminal, browser window, artifact. Right: the open windows of the workspace by kind, with how many
and the most pressing status. A click on a kind goes to the one used last, on whatever screen it is; again within
four seconds, the one before. Resting on it, holding ⌥, or a right click lists them.

A browser window shows web pages: an `<iframe>` in the browser, where a site may refuse to be framed, a `<webview>`
of its own partition in the desktop app. A page of the app's own origin gets no access to it.

A session's window says on its bar what it runs on, and changes it there: engine, model, reasoning effort, access.
It is the same `SessionControls` as in the full view, in effect from the next turn.

## Windows drawn small

⌥↓ draws nothing: `useExpose` moves and scales the windows themselves, so they stay live. Windows of other
screens are not mounted; the dock's list and the all-screens view draw them with `WindowThumb`, fed lightly: the
end of a chat (`/api/transcript/:id?tail=`), the end of a terminal (`/terminal?tail=1`, which never sizes the
shell), the real board and artifact. Reviews, pull requests, usage, tasks and files are an icon there: each of
those live would be an editor or a round of requests.

## Windows

A window is moved by its title bar and sized from any edge or corner (`resizeRect` in `shared/spaces.ts`:
the side across stays). A double click on the title bar, or its button, fills the screen; again, and it
is back at exactly its own place and size, which were never changed underneath (`full` on the window, in
state, so a reload keeps it). A full window is not dragged or sized, and Esc is not its key. One menu of
the bar is open at a time: a click on another opens that one at once.

What each kind of window is stands in one place, `WINDOWS` in `shared/spaces.ts`: its name, size, what it shows
(`ref`), what an agent reads of it and may do with it. The dock, the titles, the agent tools and the pruning of
windows whose thing is gone all read that. `windowStatus` says what a window is up to:
waiting for you, failed, long job done, answer ready, a note, working. Its colour is one CSS variable (`--status`).

A document window shows one markdown file of a checkout as a page (`ref` is `<worktree>:<path>`). It asks for the
file every second and a half while it is on screen, and gets the text only when the file changed. Its links open
from its own folder: another document in a window, anything else in the review. The same page is the Preview of a
markdown file in a review and in Files.

## What happened

`server/notices.ts` keeps the last 200 notices in the state (what, when, where in the app, read or not) and hands each
new one to its channels: the open pages, the desktop app. Telegram or a phone is one more `addChannel`. A notice is
raised by the end of a turn (called long from five minutes on), a failure, a question, a comment on a pull request, or
a session's own `notify`. It stays unread until its session is in front of the person, it is opened or marked; until
then its colour is on the window, its screen, its workspace and its project, in the top bar and the switcher. Looked at while it happens it
is only kept in the list. With the app in front the rest is a toast (none for the screen in view, whose window shows
it); with the app behind, a system notification as well.

## Answer windows

Windows, not sessions. Double-click an empty spot of a screen (or ⌥A, at the pointer) and a box opens there: Enter
sends, ⇧Enter is a new line, Esc lets it go. The ask becomes an answer window at that point: an artifact with `asks`,
`versions` and a `route` (`shared/answers.ts`, `POST /api/workspace/:id/answer`). The workspace's main session gets the
ask, naming the window, and is told it is the router: it writes the answer into that artifact with `update_artifact` as
one HTML page with collapsible `<details>` chapters, tables and inline SVG, hands work over a minute to a sub-session and
quick lookups to a throwaway subagent, and sets the route ("edited in place", "new window", "sent to …"). Made for an
ask, the main session gets no window of its own.

An ask in the window's own field rewrites it in place. Every page written is a version; the window shows the latest
with what changed since you last saw it (`src/lib/answerDiff.ts`): new blocks green, removed ones folded in red where
they were, pictures swapped whole. [ and ] step through the versions, each against the one before. Esc or Archive takes
the window off the screen; the answer stays among the artifacts.

Select words in an answer and a quote box opens under them (the page is sandboxed, so a small script in it says what
is selected and hands [, ] and Esc up to the window): Enter asks about the quote in this window, ⌘Enter queues the ask
until the one before is answered, ⇧Enter is a new line. Drag the quote, or any selected text, out onto the screen and
a box opens where it lands, the quote on top: Enter makes a window of its own for it. Elsewhere in Spaces the bar over
selected text has Window, which does the same under the selection. Asks, in the window's bar, lists every ask to it
with its quote and time; picking one shows the version that answered it and what that changed.

The main session works out of sight: a workspace's main session has no window unless you put one on screen, and
workspaces from before lose theirs once. "+" and a pick in the switcher open the ask box instead of its composer.
If its turn fails (sign-in expired, a crash), every answer window it was writing says why, in red, with Retry, which
asks the last ask again; asks queued in that window wait until it is answered.

A new window is as small as the ask, with what was asked and a running line, until its first answer comes; then it
grows to fit the page, kept on the screen. A window waiting for an answer also looks for it every 2 seconds, so a
socket that went quiet does not leave it thinking. The page wears the app's colour theme as CSS variables (--ink-950
to --ink-100, --accent, --ok, --warn, --bad) and takes a new theme without reloading; the main session is told to
colour pages only with them.

What changed since the window last asked is diffed by words, not markup (`diffAnswer` in `src/lib/answerDiff.ts`): a
block is new only if its words were nowhere on the old page, so a page rewrapped, retagged or regrouped around one
changed sentence shows one green block. Everything removed folds into one closed block on top, "N lines removed",
each piece struck through under the heading it was near. The main session routes a later ask (`ANSWER_RULES` in
`shared/answers.ts`): a refinement is edited in place; an unrelated ask becomes a new open chapter, the earlier ones
closed word for word, so they carry no mark; a detour goes to a new window, the two linked by `#window:<artifact id>`
links that bring the other window to the front, or onto this screen. Every workspace session is first told that the
person sees only windows, that its transcript is a terse audit log, and the main session that it only routes.

An older version ([ and ]) is shown against the one before it; the latest against what was seen when the window last
asked, or against the one before it when everything was seen, so there is a diff whenever there is a previous version.
"Diff" in the window bar turns the marks off and on, remembered per window.

A window with a version the person has not clicked into is outlined in the accent colour (`data-unseen`); a click in
it, its page included, clears it and the outline fades over a second (`orchestrator.answerLooked`). Down the page's
right edge a map stands in for the scrollbar: a bar per block, headings brighter, folded chapters thin, a green or red
tick per change, the part on screen as a box; a press or drag on it scrolls there, a tick jumps to its change. When a
change is off screen a pointer says how many are below (or above) and goes to the nearest; n and Shift+n step through
them. A right-click in the page opens our own menu (copy, ask about it, versions, the diff, archive), never the
browser's. A page a session wrote, not a command's output, is an answer window too, its page the first version; a
document window has an ask box whose answer comes in a new window beside it. After writing a window the main session
checks the others for anything the change made stale and updates them, routed "updated from <window>".

The server sends every page a beat (`{ type: 'beat', every }`, 15 s) and pings it; a page that hears no beat for three
intervals takes its socket for dead (a proxy's broken pipe leaves it open but silent), opens a new one and fetches
again, and the server drops a page that answered no ping. A waiting answer window's own poll is only the fallback.

## Briefs

A workspace's main session keeps its brief with `set_brief` at the end of every turn: goal, now, running, needs you,
next, one line each (`shared/brief.ts`). "Since you looked" is built by the app, never by a model
(`GET /api/workspace/:id/since?t=`, `server/brief.ts`): turns finished (the main session's, and its sub-sessions' as
finished), failures, questions, notes, artifacts changed, commits in its sessions' checkouts and the pull requests of
their branches, newest first, 30 at most. The page remembers when each workspace was last on screen
(`orchestrator.seen`, written on leaving it, when the page goes, and when the app loses focus or is hidden). Back in one after 10 minutes or more, both sit on
its main session's window until the first key; ⌥I brings them back. In the switcher the row the keys are on shows
them beside its screens.

## Sessions are status windows

The person never reads a transcript on a screen. A session's window, the ones the main session places with
`start_subsession` included, is a small status window (`WorkerWindow`): its title, working / waiting for you / done,
its plan as its last `TodoWrite` left it (else its last line), and an ask box that sends to that session. A workspace
from before had its session windows shrunk to that size once (`toStatusWindows`, flag `statusWindows`), where they were;
no session was stopped. Transcripts open only in the **Sessions** panel, from the tab at the bottom edge or a status
window's **Transcript**: every session of the project, folded by checkout, each main session's workers nested under
it and each session's running subagents under that (`/api/project/:id/live`, every 3 s while open), the picked one read
beside the list.

A worker's plan is its ticket list. What it waits on shows in its window as a card with its buttons: a decision it
asked with `AskUserQuestion` (options, Answer, Decline) or a tool it wants to run (Allow, Always, Deny). The **Tickets**
app in the dock lists every session's plan in the project, by workspace, with how many are done; a title opens its
transcript. Workers read `read_asks` for every window and every ask the person made in the workspace.

In an answer window R (not while typing) offers the other routes; one picked sends the last ask again, told how the
person wants it routed (`reroute` on `POST /api/workspace/:id/answer`). A detour window the main session makes with
`add_artifact` `beside` lands beside the window asked in, on its screen (`besideRect`).

⌥R marks a region: drag over any part of the screen, windows and their pages included, and the ask box
opens under it with a picture of the region (`src/lib/shot.ts`: the DOM drawn into an SVG, answer pages
inlined, then a PNG). The picture goes with the ask (`shot` on `POST /api/workspace/:id/answer`), is kept
in the state directory's `shots/`, and the main session is told to read that file first.

## Quotes

Selecting words anywhere that says what it is (`data-quote-label`: a message, a document, an artifact; editors report
their own selection through `selectionSource`) shows a bar over them. **Quote** puts a chip above the composer of the
session the words belong to (`data-quote-target`); chips wait in the browser until the next message and go before its
words, with all of what they are from when asked. An artifact window quotes what it shows to the manager, the global
manager or a session of the workspace. In Spaces, **Window** asks about the words in an answer window of its own.
There is no side chat any more; one left from before (`sideOf`) stays out of the lists.

## Screens and agents

A new window an agent makes lands on the screen its own window is on, else the one the person is looking at (the
client reports it to `/api/workspace/:id/looking`; kept in memory), else the first. `"here"` is the person's screen:
"put it on this screen" is `send_window` there. Nothing an agent does moves the person to another screen.

## Reviews without a worktree

A review window's `ref` is a worktree's id, `pr:12`, or `branch:[base...]name`. The last two are read from git by
`server/branchReview.ts`: the routes a review uses take `at=<ref>` and answer from the commit (since the branch left
its base), so nothing is checked out and nothing is written but fetched refs (`refs/orch/pr/N` for a pull request).
Read-only. A language server gets the branch's text for the open file and is put back after each question; a line it
finds in another file is carried over to where the branch has it. Agents open and turn these with `open_review`.

## Build order

1. `shared/spaces.ts` (types, pure operations) and `shared/artifactView.ts` (output to table,
   chart, key/values or text), unit-tested.
2. Server: state, routes, lazy artifact runner, workspace prompt, agent tools.
3. UI: `components/spaces/*`, the Interface switch in Settings (Classic / Map / Spaces).
4. Playwright specs clicking every control.
5. Live run in the test copy with a real Claude manager making an artifact.
6. Skill and README; dual review until clean.
