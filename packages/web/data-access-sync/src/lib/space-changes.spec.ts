import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CurrentSpace } from '@lister/web/data-access-local-db';
import { Notifier } from '@lister/web/util-notify';
import { SpaceChanges } from './space-changes';
import { SyncEngine } from './sync-engine';

function setup(spaceId: string | undefined) {
  const mutate = vi.fn(
    async (): Promise<
      { ok: true; mutationId: string } | { ok: false; reason: string }
    > => ({ ok: true, mutationId: 'm-1' }),
  );
  const notify = vi.fn(async () => 'dismissed' as const);
  TestBed.configureTestingModule({
    providers: [
      { provide: SyncEngine, useValue: { mutate } },
      { provide: Notifier, useValue: { notify } },
      { provide: CurrentSpace, useValue: { id: signal(spaceId) } },
    ],
  });
  return { changes: TestBed.inject(SpaceChanges), mutate, notify };
}

describe('SpaceChanges', () => {
  it('adds the current space to a change', async () => {
    const { changes, mutate } = setup('space-1');
    expect(
      await changes.apply({ name: 'list.restore', args: { id: 'l1' } }),
    ).toBe(true);
    expect(mutate).toHaveBeenCalledWith({
      spaceId: 'space-1',
      name: 'list.restore',
      args: { id: 'l1' },
    });
  });

  it('says why a change was refused', async () => {
    const { changes, mutate, notify } = setup('space-1');
    mutate.mockResolvedValueOnce({ ok: false, reason: 'Nope' });
    expect(
      await changes.apply({ name: 'list.restore', args: { id: 'l1' } }),
    ).toBe(false);
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Nope' }),
    );
  });

  it('refuses while there is no space yet', async () => {
    const { changes, mutate, notify } = setup(undefined);
    expect(
      await changes.apply({ name: 'list.restore', args: { id: 'l1' } }),
    ).toBe(false);
    expect(mutate).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Not connected yet: try again in a moment',
      }),
    );
  });

  it('says whether the change with Undo was applied', async () => {
    const { changes, mutate, notify } = setup('space-1');
    mutate.mockResolvedValueOnce({ ok: false, reason: 'Nope' });
    expect(
      await changes.withUndo(
        { name: 'item.delete', args: { id: 'i1' } },
        'Deleted “Tent”',
        { name: 'item.restore', args: { id: 'i1' } },
      ),
    ).toBe(false);
    expect(notify).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: 'Undo' }),
    );
    expect(
      await changes.withUndo(
        { name: 'item.delete', args: { id: 'i1' } },
        'Deleted “Tent”',
        { name: 'item.restore', args: { id: 'i1' } },
      ),
    ).toBe(true);
  });

  it('applies the undo change when Undo is tapped', async () => {
    const { changes, mutate, notify } = setup('space-1');
    notify.mockResolvedValueOnce('action' as never);
    await changes.withUndo(
      { name: 'item.delete', args: { id: 'i1' } },
      'Deleted “Tent”',
      { name: 'item.restore', args: { id: 'i1' } },
    );
    expect(mutate.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
      expect.objectContaining({ name: 'item.delete' }),
      expect.objectContaining({ name: 'item.restore' }),
    ]);
  });

  it('works out the undo changes when Undo is tapped, if given a function', async () => {
    const { changes, mutate, notify } = setup('space-1');
    notify.mockResolvedValueOnce('action' as never);
    await changes.withUndo(
      { name: 'item.delete', args: { id: 'i1' } },
      'Deleted “Tent”',
      async () => [
        { name: 'item.restore', args: { id: 'i1' } },
        { name: 'item.restore', args: { id: 'i2' } },
      ],
    );
    expect(mutate).toHaveBeenCalledTimes(3);
  });

  it("gives the undo function the change's own mutation id", async () => {
    const { changes, mutate, notify } = setup('space-1');
    mutate.mockResolvedValueOnce({ ok: true, mutationId: 'clear-7' });
    notify.mockResolvedValueOnce('action' as never);
    const undo = vi.fn(() => []);
    await changes.withUndo(
      { name: 'runItem.setState', args: { id: 'i1', state: 'checked' } },
      'Cleared',
      undo,
    );
    expect(undo).toHaveBeenCalledWith('clear-7');
  });

  it('does not work out the undo changes when Undo is not tapped', async () => {
    const { changes, mutate } = setup('space-1');
    const undo = vi.fn(async () => []);
    await changes.withUndo(
      { name: 'item.delete', args: { id: 'i1' } },
      'Deleted “Tent”',
      undo,
    );
    expect(undo).not.toHaveBeenCalled();
    expect(mutate).toHaveBeenCalledTimes(1);
  });
});
