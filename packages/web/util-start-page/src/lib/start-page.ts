import { DOCUMENT } from '@angular/common';
import { DestroyRef, Service, inject, signal } from '@angular/core';

/** The page the app opens on at `/` (D31): Lists, Runs, or one specific run. */
export type StartPageChoice = 'lists' | 'runs' | { readonly run: string };

/** localStorage key of the remembered choice: a device preference like the theme; sign-out keeps it. */
export const START_PAGE_STORAGE_KEY = 'lister.start-page';

const RUN_PREFIX = 'run:';

function serialize(choice: StartPageChoice): string {
  return typeof choice === 'string' ? choice : `${RUN_PREFIX}${choice.run}`;
}

function parse(stored: string | null | undefined): StartPageChoice {
  if (stored === 'runs') return 'runs';
  if (stored?.startsWith(RUN_PREFIX) && stored.length > RUN_PREFIX.length) {
    return { run: stored.slice(RUN_PREFIX.length) };
  }
  return 'lists';
}

/** Whether two choices are the same page. */
export function sameStartPage(a: StartPageChoice, b: StartPageChoice): boolean {
  return serialize(a) === serialize(b);
}

/** The remembered start page of this device. */
@Service()
export class StartPage {
  private readonly window = inject(DOCUMENT).defaultView;
  private readonly choiceState = signal<StartPageChoice>(this.readStored());
  readonly choice = this.choiceState.asReadonly();

  constructor() {
    // A choice made in another tab or window of the app applies here too.
    const onStorage = (event: StorageEvent) => {
      if (event.key !== START_PAGE_STORAGE_KEY && event.key !== null) return;
      this.choiceState.set(parse(event.newValue));
    };
    this.window?.addEventListener('storage', onStorage);
    inject(DestroyRef).onDestroy(() =>
      this.window?.removeEventListener('storage', onStorage),
    );
  }

  setChoice(choice: StartPageChoice): void {
    this.choiceState.set(choice);
    try {
      const storage = this.window?.localStorage;
      if (choice === 'lists') storage?.removeItem(START_PAGE_STORAGE_KEY);
      else storage?.setItem(START_PAGE_STORAGE_KEY, serialize(choice));
    } catch {
      // Storage can be blocked (private mode); the choice then lasts for this visit only.
    }
  }

  private readStored(): StartPageChoice {
    try {
      return parse(this.window?.localStorage.getItem(START_PAGE_STORAGE_KEY));
    } catch {
      return 'lists';
    }
  }
}
