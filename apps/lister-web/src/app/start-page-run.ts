import { type Injector, runInInjectionContext } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { CurrentSpace, LOCAL_DB } from '@lister/web/data-access-local-db';
import { liveQuery } from 'dexie';
import { filter, firstValueFrom, from, of, switchMap, timeout } from 'rxjs';

/**
 * How long `/` waits for the first sync of an empty device (right after signing in, which wipes
 * the local database) before it gives up on the chosen run and opens Runs.
 */
export const FIRST_SYNC_WAIT_MS = 5000;

/**
 * Where a start page set to run `runId` opens: that run while it is active in the current
 * space, else Runs. Kept apart from the guard so the local database loads only when needed.
 *
 * A device whose current space hasn't been synced yet (signing in starts with an empty database)
 * may simply not have the run yet: it waits for that first sync, for a few seconds at most.
 */
export async function startRunPath(
  injector: Injector,
  runId: string,
  firstSyncWaitMs = FIRST_SYNC_WAIT_MS,
): Promise<string[]> {
  const space = injector.get(CurrentSpace);
  const db = injector.get(LOCAL_DB);
  const opensRun = await firstValueFrom(
    runInInjectionContext(injector, () => toObservable(space.state)).pipe(
      filter((state) => state.status !== 'loading'),
      switchMap((state) => {
        if (state.status !== 'ready') return of(false); // the local database failed
        const spaceId = state.value?.id;
        return from(
          liveQuery(async () => {
            if (spaceId === undefined) return undefined; // no space yet: the welcome is on its way
            const run = await db.runs.get(runId);
            if (run?.spaceId === spaceId) {
              return run.deletedAt === null && run.finishedAt === null;
            }
            const synced = (await db.syncState.get(spaceId))?.lastSyncedAt;
            return synced === null || synced === undefined ? undefined : false;
          }),
        );
      }),
      filter((decided) => decided !== undefined),
      timeout({ first: firstSyncWaitMs, with: () => of(false) }),
    ),
  );
  return opensRun ? ['/runs', runId] : ['/runs'];
}
