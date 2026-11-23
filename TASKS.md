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

## Backlog

### T-073 — Make the frozen-leader and trash e2e specs reliable under full-suite load

- Milestone: none (found in the T-072 review, 2026-11-23)
- Area: web
- Priority: normal
- Depends on: —
- Decisions: —
- Done when:
  - `apps/lister-web-e2e/src/frozen-leader.spec.ts` passes reliably in the full e2e run. It failed
    in 2 of 3 full runs during T-072, in a different test each time ("…loads visible while the
    leader is frozen…", "a page the user comes back to takes the sync lock from a frozen page"),
    once with an "Offline" status and once on a missing list link, and passed when run alone.
  - `apps/lister-web-e2e/src/trash.spec.ts` "finished runs in the trash" (phone and desktop) passes
    reliably in the full run; it timed out on `locator.check` now and then but passed 12/12 alone.
  - The cause of each is found and fixed (a race in the test, or a real bug in the app, which then
    gets a fix and a test of its own), not hidden with retries or longer timeouts.
  - Three full `npx nx e2e lister-web-e2e` runs in a row pass with no failures in these specs.
- Notes: Full-run and single-run results are in `tmp/reviews/T-072.md` ("Outside this task"). The
  frozen-leader spec covers T-071's sync-lock probe (`SyncEngine` in `web-data-access-sync`).

### T-074 — Fix the app bar layout: full search results on phones, space button out of the search field's way

- Milestone: none (user report, 2026-11-23)
- Area: web
- Priority: normal
- Depends on: —
- Decisions: D25, D29 (this task amends D29's placement; update the Decisions table and §2.7 first)
- Done when:
  - **Search results are readable at any width.** At 360 px, searching a long item title (e.g. 80
    characters) shows the whole title and its "in <list>" line, wrapped onto as many lines as it needs,
    not cut off with an ellipsis. Today the results panel is only as wide as the field (squeezed
    between the title, the space button and the sync badge) and `.title`/`.context` force one line.
  - **Phones (< 600 px) follow the M3 search pattern:** the app bar shows a search icon button; tapping it
    opens a full-width search view (the bar turns into a field with a back arrow, focused, keyboard up)
    and the results use the full screen width. Back, Escape or opening a result closes it and returns
    focus to the search button. Lists and Runs only, as in D25.
  - **The space button is the app bar's title on phones**, M3 style (like an account/workspace switcher):
    the space name with a dropdown icon replaces the separate "Lister" brand, so the bar holds
    title-as-switcher, search icon and sync badge, and nothing is squeezed to a sliver.
  - **From 600 px the space button no longer pushes the search field sideways:** it moves to the top of
    the navigation rail (the rail's header slot) or, if that proves too narrow, to the trailing end of the
    top bar; the search field is centred or leading in the top bar at up to 28 rem (M3 search bar),
    with the same position on every page whether or not search is shown. No fixed 16 rem placeholder slot.
  - Nothing in the bar jumps while the deferred parts load (placeholders keep their final size), at 360,
    600, 840 and 1280 px, in light and dark.
  - Keyboard and screen readers: search button and space button have accessible names, the search view
    is announced and traps nothing it shouldn't, long space names still get the truncation tooltip.
  - Playwright: at 375 px a long item title is found and fully visible in the results (bounding box within
    the viewport, no ellipsis), and the space menu opens from the title; at 1280 px the search field's
    left edge is the same with and without the space button loaded. `space-button.spec.ts` and
    `search.spec.ts` updated.
- Notes: Current code: `apps/lister-web/src/app/app.html` + `app.scss` (the `.space` slot, 8/16 rem),
  `apps/lister-web/src/app/space-button/`, `packages/web/feature-search/src/lib/search-field.*`
  (`mat-autocomplete` has `panelWidth`; `mat-option` content can wrap if the ellipsis rules go).
  The rail is `web-ui`'s navigation rail. Run the `ui-review` skill on the result.

## Done

Finished tasks live in [TASKS-done.md](TASKS-done.md), newest first.
