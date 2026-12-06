import { signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { CurrentSpace, Repositories } from '@lister/web/data-access-local-db';
import { START_PAGE_STORAGE_KEY } from '@lister/web/util-start-page';
import { StartPageSection } from './start-page-section';

interface RunRow {
  run: { id: string; title: string };
  done: number;
  total: number;
}
type RunsQuery = { status: 'loading' } | { status: 'ready'; value: RunRow[] };
const twoRuns: RunsQuery = {
  status: 'ready',
  value: [
    { run: { id: 'r1', title: 'Groceries' }, done: 0, total: 0 },
    { run: { id: 'r2', title: 'Camping' }, done: 1, total: 3 },
  ],
};
const runs = signal<RunsQuery>(twoRuns);

/** The select's trigger and options, found in the DOM (the select harness can't list options under jsdom). */
class Select {
  constructor(
    private readonly host: HTMLElement,
    private readonly fixture: ComponentFixture<unknown>,
  ) {}
  async text(): Promise<string> {
    await this.fixture.whenStable();
    return (
      this.host.querySelector('.mat-mdc-select-value')?.textContent?.trim() ??
      ''
    );
  }
  async options(): Promise<string[]> {
    this.host.querySelector<HTMLElement>('.mat-mdc-select-trigger')?.click();
    await this.fixture.whenStable();
    return this.optionElements().map((o) => o.textContent?.trim() ?? '');
  }
  async pick(label: string): Promise<void> {
    await this.options();
    this.optionElements()
      .find((o) => o.textContent?.trim() === label)
      ?.click();
    await this.fixture.whenStable();
  }
  private optionElements(): HTMLElement[] {
    return [...document.querySelectorAll<HTMLElement>('mat-option')];
  }
}

describe('StartPageSection', () => {
  beforeEach(() => {
    localStorage.clear();
    runs.set(twoRuns);
    TestBed.configureTestingModule({
      providers: [
        { provide: CurrentSpace, useValue: { id: signal('s1') } },
        { provide: Repositories, useValue: { activeRunsOfSpace: () => runs } },
      ],
    });
  });
  afterEach(() => TestBed.resetTestingModule());

  async function select() {
    const fixture = TestBed.createComponent(StartPageSection);
    fixture.detectChanges();
    await fixture.whenStable();
    return new Select(fixture.nativeElement as HTMLElement, fixture);
  }

  it('offers Lists, Runs and the active runs, Lists being the default', async () => {
    const start = await select();
    expect(await start.text()).toBe('Lists');
    expect(await start.options()).toEqual([
      'Lists',
      'Runs',
      'Run: Groceries',
      'Run: Camping',
    ]);
  });

  it('ties the explanation to the field, so screen readers announce it', async () => {
    await select();
    const hint = document.querySelector('mat-hint');
    expect(hint?.textContent).toContain('Where the app opens on this device');
    expect(
      document
        .querySelector('mat-select')
        ?.getAttribute('aria-describedby')
        ?.split(' '),
    ).toContain(hint?.id);
  });

  it('remembers Runs on this device', async () => {
    const start = await select();
    await start.pick('Runs');
    expect(localStorage.getItem(START_PAGE_STORAGE_KEY)).toBe('runs');
  });

  it('remembers a run, and shows Runs when the remembered run is gone', async () => {
    const start = await select();
    await start.pick('Run: Camping');
    expect(localStorage.getItem(START_PAGE_STORAGE_KEY)).toBe('run:r2');
    expect(await start.text()).toBe('Run: Camping');

    runs.set({ status: 'ready', value: [] });
    expect(await start.text()).toBe('Runs');
  });

  it('does not show Runs for a remembered run while the runs are loading', async () => {
    localStorage.setItem(START_PAGE_STORAGE_KEY, 'run:r2');
    runs.set({ status: 'loading' });
    const start = await select();
    expect(await start.text()).toBe('');

    runs.set(twoRuns);
    expect(await start.text()).toBe('Run: Camping');
  });
});
