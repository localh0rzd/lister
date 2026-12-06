import { Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, type UrlTree } from '@angular/router';
import { type Run, newId } from '@lister/shared/domain';
import { makeLocalSpace, makeRun } from '@lister/shared/testing';
import {
  CURRENT_SPACE_KEY,
  CurrentSpace,
  LOCAL_DB,
  LocalDb,
} from '@lister/web/data-access-local-db';
import { StartPage, type StartPageChoice } from '@lister/web/util-start-page';
import { startRunPath } from './start-page-run';
import { startPageGuard } from './start-page.guard';

const SPACE = newId();
const RUN = newId();
let db: LocalDb;

const run = (extra: Partial<Run> = {}): Run =>
  makeRun({ id: RUN, spaceId: SPACE, ...extra });

/** The space exists and its first pull is done, as on any device that has synced before. */
async function synced(spaceId = SPACE) {
  await db.spaces.put(makeLocalSpace({ id: spaceId, name: spaceId }));
  await db.syncState.put({
    spaceId,
    version: 1,
    timeline: 't',
    lastSyncedAt: 1,
  });
}

function setup(choice: StartPageChoice) {
  TestBed.configureTestingModule({
    providers: [{ provide: LOCAL_DB, useValue: db }],
  });
  TestBed.inject(StartPage).setChoice(choice);
  return async () =>
    TestBed.inject(Router).serializeUrl(
      (await TestBed.runInInjectionContext(() =>
        startPageGuard({} as never, {} as never),
      )) as UrlTree,
    );
}

describe('startPageGuard', () => {
  beforeEach(() => {
    localStorage.clear();
    db = new LocalDb(`test-${newId()}`);
  });
  afterEach(async () => {
    TestBed.resetTestingModule();
    await db.delete();
  });

  it('opens Lists by default', async () => {
    expect(await setup('lists')()).toBe('/lists');
  });

  it('opens Runs when chosen', async () => {
    expect(await setup('runs')()).toBe('/runs');
  });

  it('opens the chosen run', async () => {
    await synced();
    await db.runs.put(run());
    expect(await setup({ run: RUN })()).toBe(`/runs/${RUN}`);
  });

  it.each([
    ['missing', undefined],
    ['deleted', { deletedAt: 5 }],
    ['finished', { finishedAt: 5 }],
  ])('opens Runs when the chosen run is %s', async (_name, extra) => {
    await synced();
    if (extra) await db.runs.put(run(extra));
    expect(await setup({ run: RUN })()).toBe('/runs');
  });

  it('opens Runs when the chosen run is in another space', async () => {
    await synced(); // first by name, so the current space
    await db.runs.put(run({ spaceId: 'z-other' }));
    expect(await setup({ run: RUN })()).toBe('/runs');
  });

  it('waits for the first sync of an empty device, as right after signing in', async () => {
    const go = setup({ run: RUN })();
    // The welcome stores the space; the run comes only with the space's first pull.
    await db.spaces.put(makeLocalSpace({ id: SPACE }));
    await expect.poll(() => TestBed.inject(CurrentSpace).id()).toBe(SPACE);
    await db.transaction('rw', db.runs, db.syncState, async () => {
      await db.runs.put(run());
      await db.syncState.put({
        spaceId: SPACE,
        version: 1,
        timeline: 't',
        lastSyncedAt: 1,
      });
    });
    expect(await go).toBe(`/runs/${RUN}`);
  });

  it('opens Runs when the local database fails', async () => {
    await synced();
    vi.spyOn(db.runs, 'get').mockRejectedValue(new Error('IndexedDB failed'));
    expect(await setup({ run: RUN })()).toBe('/runs');
  });

  it('opens Runs once the first sync is done without the run', async () => {
    const go = setup({ run: RUN })();
    await synced();
    expect(await go).toBe('/runs');
  });

  it('opens Runs when the first sync does not come (offline or refused)', async () => {
    localStorage.setItem(CURRENT_SPACE_KEY, SPACE);
    TestBed.configureTestingModule({
      providers: [{ provide: LOCAL_DB, useValue: db }],
    });
    expect(await startRunPath(TestBed.inject(Injector), RUN, 50)).toEqual([
      '/runs',
    ]);
  });
});
