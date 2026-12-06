import {
  MUTATION_NAMES,
  type MutationInput,
} from '@lister/shared/sync-protocol';
import {
  DESCRIBED_TITLE_MAX,
  type TitleLookup,
  describeMutation,
  rejectionText,
} from './describe-mutation';

const titles: TitleLookup = {
  list: async (id) => ({ L1: 'Camping', L2: 'Trip' })[id],
  item: async (id) => ({ I1: 'Stove' })[id],
  run: async (id) => ({ R1: 'Weekend' })[id],
  runItem: async (id) => ({ RI1: 'Fuel' })[id],
  include: async (id) =>
    ({ C1: { parentListId: 'L2', childListId: 'L1' } })[id],
};

const m = (name: string, args: object) =>
  ({ name, args, spaceId: 's', mutationId: 'm' }) as unknown as MutationInput;

describe('describeMutation', () => {
  it.each([
    [
      m('item.create', { id: 'x', listId: 'L1', title: 'Stove' }),
      'Add item “Stove” to “Camping”',
    ],
    [m('list.create', { id: 'x', title: 'Trip' }), 'Create list “Trip”'],
    [
      m('list.update', { id: 'L1', patch: { title: 'A', note: 'b' } }),
      'Edit list “Camping” (title, note)',
    ],
    [m('list.delete', { id: 'L1' }), 'Delete list “Camping”'],
    [m('item.delete', { id: 'I1' }), 'Delete item “Stove”'],
    [m('item.move', { id: 'I1', position: 'a' }), 'Move item “Stove”'],
    [
      m('include.create', { id: 'x', parentListId: 'L2', childListId: 'L1' }),
      'Include “Camping” in “Trip”',
    ],
    [
      m('runItem.setState', { id: 'RI1', state: 'checked' }),
      'Mark run item “Fuel” as checked',
    ],
    [
      m('run.addItems', { runId: 'R1', items: [] }),
      'Add items to run “Weekend”',
    ],
    [
      m('list.sortItems', { listId: 'L1', items: [] }),
      'Sort list “Camping” A–Z',
    ],
    [m('list.import', { lists: [{}, {}] }), 'Import 2 lists'],
    [m('list.import', { lists: [{}] }), 'Import 1 list'],
    [m('run.sortItems', { runId: 'R1', items: [] }), 'Sort run “Weekend” A–Z'],
    [m('run.restore', { id: 'R1' }), 'Restore run “Weekend”'],
    [
      m('run.update', { id: 'R1', patch: { title: 'Week' } }),
      'Rename run “Weekend”',
    ],
    [
      m('run.update', { id: 'R1', patch: { persistent: true } }),
      'Keep run “Weekend”',
    ],
    [
      m('run.update', { id: 'R1', patch: { persistent: false } }),
      'Stop keeping run “Weekend”',
    ],
    [
      m('include.move', { id: 'C1', position: 'a' }),
      'Move “Camping” in “Trip”',
    ],
    [m('include.delete', { id: 'C1' }), 'Remove “Camping” from “Trip”'],
    [m('include.restore', { id: 'C1' }), 'Restore “Camping” in “Trip”'],
    [m('include.delete', { id: 'gone' }), 'Remove (unknown) from (unknown)'],
    [m('item.delete', { id: 'gone' }), 'Delete item (unknown)'],
  ])('describes %j', async (mutation, expected) => {
    expect(await describeMutation(mutation, titles)).toBe(expected);
  });

  it('cuts long titles short, keeping whole characters', async () => {
    const title = `${'a'.repeat(38)}🏕️ and more`;
    expect(await describeMutation(m('list.create', { title }), titles)).toBe(
      `Create list “${'a'.repeat(38)}🏕…”`,
    );
    const exact = 'b'.repeat(DESCRIBED_TITLE_MAX);
    expect(
      await describeMutation(m('list.create', { title: exact }), titles),
    ).toBe(`Create list “${exact}”`);
  });

  it('describes every mutation name', async () => {
    for (const name of MUTATION_NAMES)
      expect(await describeMutation(m(name, {}), titles)).not.toBe('');
  });
});

describe('rejectionText', () => {
  it('joins the change and the reason', () => {
    expect(
      rejectionText({ description: 'Delete list “A”', reason: 'Not found' }),
    ).toBe('Delete list “A” — Not found');
  });

  it('shows only the reason for entries recorded before descriptions existed', () => {
    expect(rejectionText({ reason: 'Not found' })).toBe('Not found');
  });
});
