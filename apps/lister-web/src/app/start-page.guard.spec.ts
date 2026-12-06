import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, type UrlTree } from '@angular/router';
import {
  CurrentSpace,
  LOCAL_DB,
  type QueryState,
} from '@lister/web/data-access-local-db';
import { StartPage, type StartPageChoice } from '@lister/web/util-start-page';
import { startPageGuard } from './start-page.guard';

interface FakeRun {
  spaceId: string;
  deletedAt: number | null;
  finishedAt: number | null;
}
const active: FakeRun = { spaceId: 's1', deletedAt: null, finishedAt: null };

function setup(
  choice: StartPageChoice,
  runs: Record<string, FakeRun>,
  state: QueryState<{ id: string } | undefined> = {
    status: 'ready',
    value: { id: 's1' },
  },
) {
  const space = signal(state);
  TestBed.configureTestingModule({
    providers: [
      { provide: CurrentSpace, useValue: { state: space } },
      {
        provide: LOCAL_DB,
        useValue: { runs: { get: async (id: string) => runs[id] } },
      },
    ],
  });
  TestBed.inject(StartPage).setChoice(choice);
  return {
    space,
    go: async () =>
      TestBed.inject(Router).serializeUrl(
        (await TestBed.runInInjectionContext(() =>
          startPageGuard({} as never, {} as never),
        )) as UrlTree,
      ),
  };
}

describe('startPageGuard', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  it('opens Lists by default', async () => {
    expect(await setup('lists', {}).go()).toBe('/lists');
  });

  it('opens Runs when chosen', async () => {
    expect(await setup('runs', {}).go()).toBe('/runs');
  });

  it('opens the chosen run', async () => {
    expect(await setup({ run: 'r1' }, { r1: active }).go()).toBe('/runs/r1');
  });

  it.each([
    ['missing', {}],
    ['deleted', { r1: { ...active, deletedAt: 5 } }],
    ['finished', { r1: { ...active, finishedAt: 5 } }],
    ['in another space', { r1: { ...active, spaceId: 's2' } }],
  ])('opens Runs when the chosen run is %s', async (_name, runs) => {
    expect(await setup({ run: 'r1' }, runs).go()).toBe('/runs');
  });

  it('opens Runs when there is no space yet', async () => {
    const state = { status: 'ready', value: undefined } as const;
    expect(await setup({ run: 'r1' }, { r1: active }, state).go()).toBe(
      '/runs',
    );
  });

  it('waits for the spaces to load', async () => {
    const { space, go } = setup(
      { run: 'r1' },
      { r1: active },
      {
        status: 'loading',
      },
    );
    const result = go();
    space.set({ status: 'ready', value: { id: 's1' } });
    expect(await result).toBe('/runs/r1');
  });
});
