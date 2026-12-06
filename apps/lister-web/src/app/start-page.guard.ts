import { Injector, inject } from '@angular/core';
import { type CanActivateFn, Router, type UrlTree } from '@angular/router';
import { StartPage } from '@lister/web/util-start-page';

/**
 * Opening the app at `/` goes to the device's start page (D31). A chosen run that is gone,
 * finished, deleted or in another space falls back to Runs. It decides before anything is
 * shown, so Lists never flashes first.
 */
export const startPageGuard: CanActivateFn = async (): Promise<UrlTree> => {
  const router = inject(Router);
  const choice = inject(StartPage).choice();
  if (choice === 'lists') return router.createUrlTree(['/lists']);
  if (choice === 'runs') return router.createUrlTree(['/runs']);
  const injector = inject(Injector);
  try {
    const { startRunPath } = await import('./start-page-run');
    return router.createUrlTree(await startRunPath(injector, choice.run));
  } catch {
    // The local database (or the lazy chunk) failed: open Runs rather than nothing (D31: no error).
    return router.createUrlTree(['/runs']);
  }
};
