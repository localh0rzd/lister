import type { Page, WebSocketRoute } from '@playwright/test';
import { synced, syncStatus, unique } from './support/app';
import { expect, test } from './support/fixtures';

/**
 * Opens the app as the page that holds the sync lock and cuts its socket once it has synced: it
 * stays "Offline", so no poke from the other tests that share the e2e server (they write all the
 * time under the full suite's load) makes it write to IndexedDB. A page frozen with a transaction
 * open blocks every write of the other pages to the same database (their changes never show,
 * their sync never starts), so the specs freeze a page that sits idle.
 */
async function openQuietLeader(page: Page) {
  let cut = false;
  const sockets: WebSocketRoute[] = [];
  await page.routeWebSocket(/socket\.io/, (socket) => {
    // Once cut, a new connection is accepted and never answered: the handshake times out.
    if (cut) return;
    socket.connectToServer();
    sockets.push(socket);
  });
  await page.goto('/lists');
  await synced(page);
  cut = true;
  await Promise.all(sockets.map((socket) => socket.close()));
  await expect(syncStatus(page)).toContainText('Offline');
  // A write queued before the cut finishes before this one, which touches every store. The
  // diagnostic log is left out: reconnect attempts keep writing to it, and nothing in sync waits
  // for those writes.
  await page.evaluate(async () => {
    for (const { name } of await indexedDB.databases()) {
      if (!name || name === 'lister-diagnostics') continue;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction([...db.objectStoreNames], 'readwrite');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    }
  });
}

test('a page the user comes back to takes the sync lock from a frozen page', async ({
  page: first,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Page lifecycle needs Chromium CDP');
  await openQuietLeader(first);
  // The second page opens later, so the first one holds the sync lock and it waits.
  const second = await first.context().newPage();
  await second.goto('/lists');
  await expect(second.getByRole('main')).toBeVisible();

  await test.step('the leading page is frozen in the background (as Android does), still holding the lock', async () => {
    const cdp = await first.context().newCDPSession(first);
    // Headless Chromium can't hide a page, and Page.setWebLifecycleState freezes only hidden
    // pages, so Debugger.pause stands in for the freeze: the lock stays held, no JavaScript runs.
    await cdp.send('Debugger.enable');
    await cdp.send('Debugger.pause');
  });

  const title = unique('Written beside a frozen page');
  await second.getByRole('button', { name: 'New list' }).click();
  const dialog = second.getByRole('dialog', { name: 'New list' });
  await dialog.getByLabel('Title').fill(title);
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(second.getByRole('link', { name: title })).toBeVisible();
  // The frozen page holds the lock, so nothing is sent yet.
  await expect(syncStatus(second)).toContainText('not synced');

  await test.step('the page the user looks at takes the lock and syncs the change', async () => {
    await second.bringToFront();
    // Headless pages report themselves visible all along, so signal the transition itself.
    await second.evaluate(() =>
      document.dispatchEvent(new Event('visibilitychange')),
    );
    await synced(second);
  });
});

test('a page that loads visible while the leader is frozen takes the sync lock', async ({
  page: first,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Page lifecycle needs Chromium CDP');
  await openQuietLeader(first);

  const cdp = await first.context().newCDPSession(first);
  await cdp.send('Debugger.enable');
  await cdp.send('Debugger.pause');

  // Loaded (or reloaded) while visible: no visibility change follows. The frozen leader can't
  // answer the ping, so the new page takes the lock by itself.
  const second = await first.context().newPage();
  await second.goto('/lists');
  await expect(second.getByRole('main')).toBeVisible();
  await synced(second);
});
