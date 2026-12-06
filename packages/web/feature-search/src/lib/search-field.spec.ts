import { TestBed } from '@angular/core/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatAutocompleteHarness } from '@angular/material/autocomplete/testing';
import { Router, provideRouter } from '@angular/router';
import { type Item, type List, type Run, newId } from '@lister/shared/domain';
import {
  makeItem,
  makeList,
  makeLocalSpace,
  makeRun,
} from '@lister/shared/testing';
import { LOCAL_DB, LocalDb } from '@lister/web/data-access-local-db';
import { SearchField } from './search-field';

const SPACE = newId();
const list = (title: string, extra: Partial<List> = {}): List =>
  makeList({ spaceId: SPACE, title, ...extra });
const item = (listId: string, title: string, note = ''): Item =>
  makeItem({ spaceId: SPACE, listId, title, note });
const run = (title: string, extra: Partial<Run> = {}): Run =>
  makeRun({ spaceId: SPACE, title, ...extra });

let db: LocalDb;

async function show(compact = false) {
  db = new LocalDb(`test-${newId()}`);
  await db.spaces.put(makeLocalSpace({ id: SPACE, name: 'Home' }));
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: LOCAL_DB, useValue: db }],
  });
  const fixture = TestBed.createComponent(SearchField);
  fixture.componentRef.setInput('compact', compact);
  fixture.detectChanges();
  const harness = await TestbedHarnessEnvironment.loader(fixture).getHarness(
    MatAutocompleteHarness,
  );
  return { fixture, harness };
}

/**
 * What the open panel shows: group labels and option texts, in order. The harness's option
 * lookup trips jsdom's selector engine, so the overlay is read directly.
 */
const panel = (): string[] =>
  [...document.querySelectorAll('.mat-mdc-optgroup-label, mat-option')].map(
    (element) => (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
  );

/** Retries `check` until it passes, rendering what the live queries delivered in between. */
const until = (check: () => void) =>
  vi.waitFor(() => {
    TestBed.tick();
    check();
  });

const inputOf = (host: HTMLElement) => {
  const input = host.querySelector('input');
  if (!input) throw new Error('no <input>');
  return input;
};

const options = () => [...document.querySelectorAll<HTMLElement>('mat-option')];

afterEach(async () => {
  TestBed.resetTestingModule();
  await db.delete();
});

describe('SearchField (D25)', () => {
  it('finds lists, items with their list and active runs, grouped, ignoring case and accents', async () => {
    const { harness } = await show();
    const camping = list('Camping');
    await db.lists.bulkPut([camping, list('Beach')]);
    await db.items.bulkPut([
      item(camping.id, 'Café stove'),
      item(camping.id, 'Tent', 'next to the camping stove'),
    ]);
    await db.runs.bulkPut([
      run('Camping weekend'),
      run('Camping done', { finishedAt: 5 }),
    ]);

    await harness.enterText('CAMP');
    await until(() =>
      expect(panel()).toEqual([
        'Lists',
        'Camping',
        'Items',
        'Tent in Camping',
        'Runs',
        'Camping weekend',
      ]),
    );

    await harness.clear();
    await harness.enterText('cafe');
    await until(() =>
      expect(panel()).toEqual(['Items', 'Café stove in Camping']),
    );
  });

  it('says when nothing matches', async () => {
    const { harness } = await show();
    await db.lists.put(list('Camping'));
    await harness.enterText('zzz');
    await until(() => {
      expect(panel()).toEqual(['No matches']);
    });
  });

  it('does not search the trash', async () => {
    const { harness } = await show();
    const gone = list('Camping gone', { deletedAt: 3 });
    await db.lists.put(gone);
    await db.items.put(item(gone.id, 'Camping stove'));
    await harness.enterText('camping');
    await until(() => expect(panel()).toEqual(['No matches']));
  });

  it('opens the page of the chosen result, clears the field and lets go of the focus', async () => {
    const { fixture, harness } = await show();
    const navigate = vi
      .spyOn(TestBed.inject(Router), 'navigate')
      .mockResolvedValue(true);
    const camping = list('Camping');
    await db.lists.put(camping);
    await db.items.put(item(camping.id, 'Stove'));
    const weekend = run('Weekend trip');
    await db.runs.put(weekend);

    await harness.enterText('stove');
    await until(() => expect(options()).toHaveLength(1));
    expect(document.activeElement).toBe(inputOf(fixture.nativeElement));
    options()[0].click();
    await fixture.whenStable();
    expect(navigate).toHaveBeenLastCalledWith(['/lists', camping.id]);
    expect(await harness.getValue()).toBe('');
    expect(document.activeElement).not.toBe(inputOf(fixture.nativeElement));

    await harness.enterText('weekend');
    await until(() => expect(options()).toHaveLength(1));
    options()[0].click();
    expect(navigate).toHaveBeenLastCalledWith(['/runs', weekend.id]);
  });

  it('follows changes while results are shown', async () => {
    const { harness } = await show();
    await harness.enterText('tent');
    await until(() => expect(panel()).toEqual(['No matches']));
    await db.lists.put(list('Tent trip'));
    await until(() => expect(panel()).toEqual(['Lists', 'Tent trip']));
  });

  it('keeps one live query while more is typed', async () => {
    const { harness } = await show();
    await db.lists.put(list('Camping'));
    const where = vi.spyOn(db.lists, 'where');
    await harness.enterText('c');
    await until(() => expect(panel()).toEqual(['Lists', 'Camping']));
    const queries = where.mock.calls.length;
    expect(queries).toBeGreaterThan(0);

    await harness.enterText('amp');
    await until(() => expect(panel()).toEqual(['Lists', 'Camping']));
    await harness.enterText('x');
    await until(() => expect(panel()).toEqual(['No matches']));
    expect(where).toHaveBeenCalledTimes(queries);
  });

  it('searches only the current space', async () => {
    const { harness } = await show();
    const other = newId();
    // "Home" comes before "Work" by name, so it is the current space.
    await db.spaces.put(makeLocalSpace({ id: other, name: 'Work' }));
    await db.lists.put(list('Home stuff'));
    await db.lists.put(list('Work stuff', { spaceId: other }));
    await harness.enterText('stuff');
    await until(() => expect(panel()).toEqual(['Lists', 'Home stuff']));
  });

  it('is a search landmark', async () => {
    const { fixture } = await show();
    expect((fixture.nativeElement as HTMLElement).getAttribute('role')).toBe(
      'search',
    );
  });

  it('focuses the field on "/" except while typing in another field', async () => {
    const { fixture } = await show();
    const input = inputOf(fixture.nativeElement);
    const other = document.createElement('input');
    document.body.append(other);
    other.focus();
    other.dispatchEvent(
      new KeyboardEvent('keydown', { key: '/', bubbles: true }),
    );
    expect(document.activeElement).toBe(other);

    other.blur();
    other.remove();
    const event = new KeyboardEvent('keydown', {
      key: '/',
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(event);
    expect(document.activeElement).toBe(input);
    expect(event.defaultPrevented).toBe(true);
  });

  it('clears the field on Escape', async () => {
    const { fixture, harness } = await show();
    await harness.enterText('abc');
    inputOf(fixture.nativeElement).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await fixture.whenStable();
    expect(await harness.getValue()).toBe('');
  });

  describe('compact (phones)', () => {
    const host = (fixture: { nativeElement: HTMLElement }) =>
      fixture.nativeElement;
    const opener = (fixture: { nativeElement: HTMLElement }) =>
      host(fixture).querySelector<HTMLButtonElement>('button.opener');
    const back = (fixture: { nativeElement: HTMLElement }) =>
      host(fixture).querySelector<HTMLButtonElement>(
        'button[aria-label="Close search"]',
      );
    const isShown = (fixture: { nativeElement: HTMLElement }) =>
      !host(fixture).querySelector('.view')?.classList.contains('closed');

    it('shows a search button; it opens the field, focused, and the back arrow closes it', async () => {
      const { fixture, harness } = await show(true);
      expect(isShown(fixture)).toBe(false);
      expect(opener(fixture)?.getAttribute('aria-label')).toBe('Search');
      opener(fixture)?.click();
      await fixture.whenStable();
      expect(isShown(fixture)).toBe(true);
      expect(opener(fixture)).toBeNull();
      expect(document.activeElement).toBe(inputOf(host(fixture)));
      await harness.enterText('abc');
      back(fixture)?.click();
      await fixture.whenStable();
      expect(isShown(fixture)).toBe(false);
      expect(document.activeElement).toBe(opener(fixture));
      opener(fixture)?.click();
      await fixture.whenStable();
      expect(await harness.getValue()).toBe('');
    });

    it('closes on Escape and returns the focus to the button', async () => {
      const { fixture } = await show(true);
      opener(fixture)?.click();
      await fixture.whenStable();
      inputOf(host(fixture)).dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
      await fixture.whenStable();
      expect(isShown(fixture)).toBe(false);
      expect(document.activeElement).toBe(opener(fixture));
    });

    it('closes when a result is chosen, and "/" opens it', async () => {
      const { fixture, harness } = await show(true);
      vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      const camping = list('Camping');
      await db.lists.put(camping);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '/' }));
      await fixture.whenStable();
      expect(isShown(fixture)).toBe(true);
      await harness.enterText('camp');
      await until(() => expect(options()).toHaveLength(1));
      options()[0].click();
      await fixture.whenStable();
      expect(isShown(fixture)).toBe(false);
      expect(document.activeElement).toBe(opener(fixture));
    });

    it('closes on any other navigation (Back, the navigation bar), leaving the focus alone', async () => {
      const { fixture, harness } = await show(true);
      opener(fixture)?.click();
      await fixture.whenStable();
      await harness.enterText('zzz');
      const elsewhere = document.body.appendChild(
        document.createElement('button'),
      );
      elsewhere.focus();

      await TestBed.inject(Router).navigateByUrl('/?page=2');
      await fixture.whenStable();

      expect(isShown(fixture)).toBe(false);
      expect(document.activeElement).toBe(elsewhere);
      opener(fixture)?.click();
      await fixture.whenStable();
      expect(await harness.getValue()).toBe('');
      elsewhere.remove();
    });
  });
});
