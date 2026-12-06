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

### T-079 — Find the causes of the e2e specs that still fail now and then under load

- Milestone: none (found in the T-077 review, 2026-12-06)
- Area: web
- Priority: normal
- Depends on: —
- Decisions: —
- Done when:
  - sync.spec.ts "a run item removed while edited says so, and is restored from there": the cause
    of device B not showing the note is found. B applied the poke with A's `runItem.update`
    (v344), but the page did not show the note for more than 10 s. If it is an app bug, it gets a
    fix and a test of its own.
  - The same for diagnostic-log.spec.ts "exports connect, disconnect and reconnect entries, then clears them", search.spec.ts "the page does not
    jump when the search field arrives" and lists.spec.ts "a long-press shows the full title, and
    swiping on it still scrolls", or each is shown to be reliable under `--repeat-each` load.
  - No retries and no longer timeouts.
- Notes:
  - Evidence and a probe that dumps both devices' IndexedDB rows, outbox and diagnostics log on
    failure: `tmp/reviews/T-077.md` (findings 3–4) and `tmp/reviews/T-077-probe/`.
  - The sync failure showed in 2 of 3 stress runs (all suites `--repeat-each`), never alone.
  - Still open: whether B's row lacks the note (for example the dialog's patch lost it on Restore)
    or has it while the run page's `liveQuerySignal` stays stale.
  - Findings (worker, 2026-12-06; load = `--workers=12` with `--repeat-each`, a targeted `-g`):
    - "a run item removed while edited…": a test race, not an app bug. The item dialog moves focus
      to Title once it has opened; filling Note first let that move land mid-fill, so the title
      became "Lampspare batteries" and the note stayed empty (2 of 40 failed). The test now waits
      for Title to be focused first: 60 of 60 passed.
    - "exports connect, disconnect and reconnect entries…": 80 of 80 passed (40 × 2 projects). No
      failure reproduced here or in the T-077 runs; recorded as reliable.
    - "the page does not jump when the search field arrives": an app bug. The field's first
      render is unstyled and 76 px tall (48 px once Material's second pass has run), so for one
      frame the page was 28 px taller (64 → 84 → 64). `search-field.scss` now gives the host the
      placeholder's 48 px. 1 of 40 failed before, 40 of 40 passed after. No unit test: component
      styles aren't applied in the unit environment, so a `getComputedStyle` check is red with
      and without the fix; the e2e spec is its test.
    - "a long-press shows the full title…": still failing, 8 of 60 (URL became `/lists/<id>`).
      Not an app bug as far as found: event logs show the press and the click suppression work
      (the click arrives after `pressShown`, the URL stays). Two test-side mechanisms were seen
      in failing runs. (1) All tests share one space, so another test's list shifts the row by
      60 px between aiming and touching, and the touch (and its tooltip) lands on another row.
      Hiding the other rows removed this mode. (2) The mouse rests where the last click was and,
      with the row under it, shows the tooltip by hover before the press: the test then ends the
      touch before the press fired and the click opens the list. Moving the mouse away with
      `page.mouse.move` made the press tooltip not appear at all (12 of 12, cause unknown), and
      waiting for the layout to stay still did not help (7 of 60). Nothing changed in the spec.
      Next: aim from a fresh space or user per test, and find why a mouse move stops the press.

## Done

Finished tasks live in [TASKS-done.md](TASKS-done.md), newest first.
