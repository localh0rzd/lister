# Lister — Tasks

Backlog for Lister. Claude picks tasks up with the `tasks` skill ("work on the next task", "do T-007").
The design behind them is [docs/design.md](docs/design.md). Ideas deliberately left out of v1 are in
its §8; decisions still open are under its **Open decisions**.

How to write a task:

- Give it the next free ID (highest existing ID + 1) and a short title.
- Say what should be true when it's done, from the user's point of view. Bullets are fine.
- Fields: `Milestone:`, `Area:` (web / api / shared / infra), `Priority:` (high / normal / low),
  `Depends on:` T-xxx, `Decisions:` open decisions from `docs/design.md` it needs, `Notes:`.
- Order the backlog by priority — the top unblocked task is "next".

Statuses: tasks move **Backlog → In progress → Done** (`TASKS-done.md`). Claude moves them, commits each task on
`work/v1`, has a separate session review it, and closes it with a one-line summary once the
review is resolved. Anything blocked or needing a decision goes back with a `Blocked:` note.

Milestones: **M1** Foundations · **M2** Sync walking skeleton · **M3** Composition · **M4** Runs ·
**M5** Accounts and spaces · **M6** Collaboration polish · **M7** Deployment · **M8** Editing conveniences · **M9** Data and finding things · **M10** Leaving out

---

## In progress

### T-076 — Start page: choose whether the app opens on Lists, Runs or a specific run

- Milestone: none (user request, 2026-12-05)
- Area: web
- Priority: normal
- Depends on: T-075 (so "Groceries" can be a persistent start run; the setting itself works without it)
- Decisions: D31
- Done when:
  - Settings › Appearance has "Start page" with Lists (default), Runs, and a run picker listing the current
    space's active runs. The choice is remembered on this device only (like the theme) and survives reloads.
  - Opening the app at `/` (also the installed PWA) goes to the chosen page; a link to any other page
    still opens that page.
  - If the chosen run is deleted, finished or not in the current space, the app opens Runs (no error, no
    flash of Lists first).
  - Signing out keeps the setting, like other device preferences (§2.3).
  - Tests: unit tests for the start-page resolver (each option, missing run, other space); Playwright: pick
    Runs → reload `/` → Runs page; pick a run → reload `/` → that run; finish it → `/` opens Runs (T-078 adds deleting).
- Notes: Today `''` redirects to `lists` in `apps/lister-web/src/app/app.routes.ts`; replace with a
  `redirectTo` function or guard backed by a small device-preference service (next to `util-theme`, or a new
  `util-` lib — `module-boundaries`). Check the PWA manifest `start_url` is `/`.

## Backlog

### T-078 — Delete a run from its menu

- Milestone: none (found in the T-075 review, 2026-12-06)
- Area: web, api, shared
- Priority: normal
- Depends on: —
- Decisions: open — does a deleted run show in Space › Trash with Restore, or only an Undo
  snackbar? (question in `tmp/reviews/T-075.md`; proposed default: Undo only, not in the trash)
- Done when:
  - Every run's menu (kept or not) has "Delete run"; the run leaves the Runs page at once, on every
    device, and the snackbar "Deleted “<run>”" offers Undo, which brings it back as it was.
  - The server deletes it in one transaction (`run.delete`, a tombstone); a deleted run is purged
    with the other tombstones after 30 days.
  - Tests: `applyMutation` cases (delete, Undo, retry), an integration test of the mutation, and a
    Playwright happy path (delete → gone on a second device → Undo → back).
- Notes: D30 and T-075's Done when assume runs can be deleted; T-076 too ("if the chosen run is
  deleted").

### T-077 — Make the remaining intermittently failing e2e specs reliable

- Milestone: none (found in the T-073 work and review, 2026-12-06)
- Area: web
- Priority: normal
- Depends on: —
- Decisions: —
- Done when:
  - These specs pass reliably in the full `npx nx e2e lister-web-e2e` run; each failed now and then
    in T-073's full runs and passed in others: `diagnostic-log.spec.ts:30`, `search.spec.ts:101`
    ("the page does not jump when the search field arrives"), `print.firefox.spec.ts`, and the
    `sync.spec.ts` test about an item deleted while … restored.
  - The cause of each is found and fixed (a race in the test, or a real bug in the app, which then
    gets a fix and a test of its own), not hidden with retries or longer timeouts.
  - Three full runs in a row pass with no failures in these specs.
- Notes: Known race pattern (T-073): `addItem` waits only for the field to clear, while Start run
  copies the editor's list view, which catches up a moment later; specs that start a run right
  after `addItem` should wait for `itemTitles(...)` first (or `addItem` itself should wait for the
  row). Under full-suite load every test shares one e2e server, so a page receives other tests'
  pokes. Review notes: `tmp/reviews/T-073.md`.

## Done

Finished tasks live in [TASKS-done.md](TASKS-done.md), newest first.
