import { type Injector, runInInjectionContext } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { CurrentSpace, LOCAL_DB } from '@lister/web/data-access-local-db';
import { filter, firstValueFrom } from 'rxjs';

/**
 * Where a start page set to run `runId` opens: that run while it is active in the current
 * space, else Runs. Kept apart from the guard so the local database loads only when needed.
 */
export async function startRunPath(
  injector: Injector,
  runId: string,
): Promise<string[]> {
  const space = injector.get(CurrentSpace);
  const db = injector.get(LOCAL_DB);
  const current = await firstValueFrom(
    runInInjectionContext(injector, () => toObservable(space.state)).pipe(
      filter((state) => state.status !== 'loading'),
    ),
  );
  const spaceId = current.status === 'ready' ? current.value?.id : undefined;
  const run = spaceId ? await db.runs.get(runId) : undefined;
  const usable =
    run !== undefined &&
    run.spaceId === spaceId &&
    run.deletedAt === null &&
    run.finishedAt === null;
  return usable ? ['/runs', runId] : ['/runs'];
}
