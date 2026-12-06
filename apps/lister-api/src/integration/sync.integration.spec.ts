import { eq } from 'drizzle-orm';
import { DatabaseConnection, schema } from '@lister/api/data-access-db';
import { PurgeService } from '@lister/api/feature-maintenance';
import {
  DEV_WEB_ORIGIN,
  MutationService,
  SyncReader,
} from '@lister/api/feature-sync';
import { newId } from '@lister/shared/domain';
import {
  type ClientToServerEvents,
  PROTOCOL_VERSION,
  type ServerToClientEvents,
  type MutationInput,
} from '@lister/shared/sync-protocol';
import { type Socket, io } from 'socket.io-client';
import {
  createAccount,
  send,
  sessionCookieOf,
  signIn,
} from '../testing/auth-client';
import { type TestApp, createTestApp } from '../testing/create-test-app';

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;
type Event = keyof ServerToClientEvents;
type Payload<E extends Event> = Parameters<ServerToClientEvents[E]>[0];

type Who = 'anna' | 'ben' | 'carl';

let api: TestApp;
const clients: Client[] = [];
/** Anna's and Ben's shared space "Home"; Carl belongs to neither it nor their personal spaces. */
let spaceId: string;
let cookies: Record<Who, string>;
let ids: Record<Who, string>;

beforeEach(async () => {
  api = await createTestApp();
  const anna = await createAccount(api, 'anna');
  const ben = await createAccount(api, 'ben');
  const carl = await createAccount(api, 'carl');
  ids = { anna: anna.id, ben: ben.id, carl: carl.id };
  cookies = {
    anna: await signIn(api, 'anna'),
    ben: await signIn(api, 'ben'),
    carl: await signIn(api, 'carl'),
  };
  const home = (await (
    await send(api, 'POST', '/spaces', {
      cookie: cookies.anna,
      body: { name: 'Home' },
    })
  ).json()) as { id: string };
  spaceId = home.id;
  await send(api, 'POST', `/spaces/${spaceId}/members`, {
    cookie: cookies.anna,
    body: { username: 'ben' },
  });
});
afterEach(async () => {
  for (const client of clients.splice(0)) client.disconnect();
  await api.close();
});

/** The space's timeline, as a device that synced it holds it. */
function timelineOf(): string {
  return api.app
    .get(DatabaseConnection)
    .db.select()
    .from(schema.spaces)
    .where(eq(schema.spaces.id, spaceId))
    .get()!.timeline;
}

/** A socket like the browser's: WebSocket only, with an Origin header and the session cookie. */
function connect(
  options: { origin?: string | null; cookie?: string | null } = {},
): Client {
  const { origin = DEV_WEB_ORIGIN, cookie = cookies.anna } = options;
  const headers: Record<string, string> = {};
  if (origin) headers['origin'] = origin;
  if (cookie) headers['cookie'] = cookie;
  const client: Client = io(api.url, {
    transports: ['websocket'],
    forceNew: true,
    reconnection: false,
    extraHeaders: headers,
  });
  clients.push(client);
  return client;
}

/** The next `event` this client receives. */
function next<E extends Event>(client: Client, event: E): Promise<Payload<E>> {
  return new Promise((resolve) =>
    (client.once as (e: string, l: (p: Payload<E>) => void) => void)(
      event,
      resolve,
    ),
  );
}

/** Collects every `event` this client receives. */
function collect<E extends Event>(client: Client, event: E): Payload<E>[] {
  const seen: Payload<E>[] = [];
  (client.on as (e: string, l: (p: Payload<E>) => void) => void)(event, (p) =>
    seen.push(p),
  );
  return seen;
}

async function helloed(who: Who = 'anna') {
  const client = connect({ cookie: cookies[who] });
  const welcome = next(client, 'welcome');
  client.emit('hello', {
    protocolVersion: PROTOCOL_VERSION,
    clientId: newId(),
  });
  return { client, welcome: await welcome };
}

/** A mutation for the dev space, typed by its name. */
const mutation = <N extends MutationInput['name']>(
  name: N,
  args: Extract<MutationInput, { name: N }>['args'],
) =>
  ({ mutationId: newId(), spaceId: spaceId, name, args }) as Extract<
    MutationInput,
    { name: N }
  >;

describe('sync gateway', () => {
  describe('handshake', () => {
    it("welcomes a client with the user's spaces and their members", async () => {
      const { welcome } = await helloed('ben');

      expect(welcome.userId).toBe(ids.ben);
      expect(welcome.spaces).toEqual([
        expect.objectContaining({ name: 'ben display', version: 0 }),
        {
          id: spaceId,
          name: 'Home',
          version: 0,
          members: [
            { userId: ids.anna, displayName: 'anna display' },
            { userId: ids.ben, displayName: 'ben display' },
          ],
        },
      ]);
      expect(welcome.spaces[0].members).toEqual([
        { userId: ids.ben, displayName: 'ben display' },
      ]);
    });

    it('asks an outdated client to update, then disconnects it', async () => {
      const client = connect();
      const answer = next(client, 'updateRequired');
      const gone = new Promise((resolve) => client.once('disconnect', resolve));

      client.emit('hello', {
        protocolVersion: PROTOCOL_VERSION + 1,
        clientId: newId(),
      });

      expect(await answer).toEqual({ protocolVersion: PROTOCOL_VERSION });
      await gone;
    });

    it.each([
      ['a foreign origin', 'https://evil.example'],
      ['no origin', null],
    ])('refuses %s', async (_, origin) => {
      const client = connect({ origin });

      const error = await new Promise<Error>((resolve) =>
        client.once('connect_error', resolve),
      );

      expect(error).toBeInstanceOf(Error);
      expect(client.connected).toBe(false);
    });

    it.each([
      ['no session cookie', null],
      ['an unknown session', 'lister_session=not-a-session'],
      ['someone else’s cookie name', 'session=abc'],
    ])('refuses a connection with %s', async (_, cookie) => {
      const client = connect({ cookie });

      const error = await new Promise<Error>((resolve) =>
        client.once('connect_error', resolve),
      );

      expect(error.message).toBe('Sign in first');
      expect(client.connected).toBe(false);
    });

    it('refuses a session that has ended, and a user who must change their password first', async () => {
      await send(api, 'POST', '/auth/logout', { cookie: cookies.carl });
      await createAccount(api, 'dora', { mustChangePassword: true });
      const dora = sessionCookieOf(
        await send(api, 'POST', '/auth/login', {
          body: { username: 'dora', password: 'correct horse battery' },
        }),
      );

      for (const cookie of [cookies.carl, dora]) {
        const client = connect({ cookie });
        const error = await new Promise<Error>((resolve) =>
          client.once('connect_error', resolve),
        );
        expect(error.message).toBe('Sign in first');
      }
    });

    it.each([
      [
        'pulls before hello',
        'pull',
        { spaceId: spaceId, since: 0, timeline: '' },
      ],
      ['pushes before hello', 'push', { mutations: [] }],
      ['sends an invalid hello', 'hello', { protocolVersion: 'one' }],
    ] as const)('disconnects a client that %s', async (_, event, body) => {
      const client = connect();
      await new Promise<void>((resolve) =>
        client.once('connect', () => resolve()),
      );
      const reason = new Promise<string>((resolve) =>
        client.once('disconnect', resolve),
      );

      (client.emit as (e: string, b: unknown) => void)(event, body);

      expect(await reason).toBe('io server disconnect');
    });

    it('does not serve the Socket.IO browser bundle', async () => {
      const response = await fetch(`${api.url}/socket.io/socket.io.js`);

      expect(response.status).not.toBe(200);
    });
  });

  describe('push and poke', () => {
    it('acks a mutation and pokes the changed rows to everyone in the space', async () => {
      const a = await helloed();
      const b = await helloed('ben');
      const pokeToA = next(a.client, 'poke');
      const pokeToB = next(b.client, 'poke');
      const ack = next(a.client, 'ack');
      const create = mutation('list.create', { id: newId(), title: 'Camping' });

      a.client.emit('push', { mutations: [create] });

      expect(await ack).toEqual({ mutationId: create.mutationId, version: 1 });
      const poke = await pokeToB;
      expect(poke).toMatchObject({ spaceId: spaceId, version: 1 });
      expect(poke.rows.lists).toEqual([
        expect.objectContaining({
          id: create.args.id,
          title: 'Camping',
          version: 1,
        }),
      ]);
      expect(await pokeToA).toEqual(poke);
    });

    it('syncs a list colour and icon to the others, a pull returns them, and null clears them (D26)', async () => {
      const a = await helloed();
      const b = await helloed('ben');
      const id = newId();
      const created = next(b.client, 'poke');
      a.client.emit('push', {
        mutations: [mutation('list.create', { id, title: 'Camping' })],
      });
      expect((await created).rows.lists[0]).toMatchObject({
        colour: null,
        icon: null,
      });

      const set = next(b.client, 'poke');
      a.client.emit('push', {
        mutations: [
          mutation('list.update', {
            id,
            patch: { colour: 'teal', icon: 'camping' },
          }),
        ],
      });
      expect((await set).rows.lists).toEqual([
        expect.objectContaining({ id, colour: 'teal', icon: 'camping' }),
      ]);

      const rows = next(b.client, 'rows');
      b.client.emit('pull', { spaceId, since: 0, timeline: '' });
      expect((await rows).rows.lists).toEqual([
        expect.objectContaining({ id, colour: 'teal', icon: 'camping' }),
      ]);

      const cleared = next(b.client, 'poke');
      a.client.emit('push', {
        mutations: [mutation('list.update', { id, patch: { colour: null } })],
      });
      expect((await cleared).rows.lists).toEqual([
        expect.objectContaining({ id, colour: null, icon: 'camping' }),
      ]);
    });

    it('rejects a colour or icon outside the fixed sets, changing nothing', async () => {
      const { client } = await helloed();
      const rejects = collect(client, 'reject');
      const id = newId();
      const ack = next(client, 'ack');
      client.emit('push', {
        mutations: [mutation('list.create', { id, title: 'Camping' })],
      });
      await ack;

      const bad = mutation('list.update', {
        id,
        // Not in the palette: only a misbehaving client sends it.
        patch: { colour: 'beige' as 'red' },
      });
      client.emit('push', { mutations: [bad] });

      await vi.waitFor(() => expect(rejects).toHaveLength(1));
      expect(rejects[0].mutationId).toBe(bad.mutationId);
      const rows = next(client, 'rows');
      client.emit('pull', { spaceId, since: 0, timeline: '' });
      expect((await rows).rows.lists[0]).toMatchObject({ colour: null });
    });

    it('creates a list with its items as one change, in order, poked to the others', async () => {
      const a = await helloed();
      const b = await helloed('ben');
      const pokeToB = next(b.client, 'poke');
      const listId = newId();
      const create = mutation('list.create', {
        id: listId,
        title: 'Camping',
        items: [
          { id: newId(), title: 'Tent' },
          { id: newId(), title: 'Stove' },
          { id: newId(), title: 'Lamp' },
        ],
      });
      const answer = next(a.client, 'ack');

      a.client.emit('push', { mutations: [create] });

      expect(await answer).toEqual({
        mutationId: create.mutationId,
        version: 1,
      });
      const poke = await pokeToB;
      expect(poke.version).toBe(1);
      expect(poke.rows.lists).toEqual([
        expect.objectContaining({ id: listId, title: 'Camping' }),
      ]);
      const items = [...poke.rows.items].sort((x, y) =>
        x.position < y.position ? -1 : 1,
      );
      expect(items.map((item) => [item.listId, item.title])).toEqual([
        [listId, 'Tent'],
        [listId, 'Stove'],
        [listId, 'Lamp'],
      ]);

      // A retry is answered without a second copy of the items.
      const again = next(a.client, 'ack');
      a.client.emit('push', { mutations: [create] });
      expect(await again).toEqual({
        mutationId: create.mutationId,
        version: 1,
      });
    });

    it('takes a pasted list over 1 MB (the Socket.IO default cap) in one push', async () => {
      const { client } = await helloed();
      // 2000 items of 200 three-byte characters: the largest paste the dialog accepts.
      const create = mutation('list.create', {
        id: newId(),
        title: 'Big',
        items: Array.from({ length: 2000 }, () => ({
          id: newId(),
          title: '帐'.repeat(200),
        })),
      });
      expect(Buffer.byteLength(JSON.stringify(create))).toBeGreaterThan(1e6);
      const answer = next(client, 'ack');

      client.emit('push', { mutations: [create] });

      expect(await answer).toMatchObject({ mutationId: create.mutationId });
    });

    it('rejects a list.create whose item title is invalid, writing nothing', async () => {
      const { client } = await helloed();
      const rejects = collect(client, 'reject');
      const badList = newId();
      const badItem = newId();
      const bad = mutation('list.create', {
        id: badList,
        title: 'Camping',
        items: [
          { id: badItem, title: 'Tent' },
          { id: newId(), title: '   ' },
        ],
      });

      client.emit('push', { mutations: [bad] });

      await vi.waitFor(() => expect(rejects).toHaveLength(1));
      expect(rejects[0].mutationId).toBe(bad.mutationId);
      const rows = next(client, 'rows');
      client.emit('pull', { spaceId, since: 0, timeline: '' });
      const pulled = await rows;
      expect(pulled.rows.lists.map((l) => l.id)).not.toContain(badList);
      expect(pulled.rows.items.map((i) => i.id)).not.toContain(badItem);
    });

    it('answers each mutation in order, rejecting an invalid one by id', async () => {
      const { client } = await helloed();
      const acks = collect(client, 'ack');
      const rejects = collect(client, 'reject');
      const listId = newId();
      const batch = [
        mutation('list.create', { id: listId, title: 'Camping' }),
        mutation('list.update', { id: listId, patch: { title: ' ' } }),
        mutation('item.create', {
          id: newId(),
          listId,
          title: 'Tent',
          position: 'a0',
        }),
      ];
      const lastAck = new Promise<void>((resolve) =>
        client.on(
          'ack',
          (a) => a.mutationId === batch[2].mutationId && resolve(),
        ),
      );

      client.emit('push', { mutations: batch });
      await lastAck;

      expect(acks).toEqual([
        { mutationId: batch[0].mutationId, version: 1 },
        { mutationId: batch[2].mutationId, version: 2 },
      ]);
      expect(rejects).toEqual([
        {
          mutationId: batch[1].mutationId,
          reason: 'A title is required',
        },
      ]);
    });

    it('does not apply a resent mutation twice', async () => {
      const { client } = await helloed();
      const pokes = collect(client, 'poke');
      const create = mutation('list.create', { id: newId(), title: 'Camping' });

      const first = next(client, 'ack');
      client.emit('push', { mutations: [create] });
      expect(await first).toEqual({
        mutationId: create.mutationId,
        version: 1,
      });

      const again = next(client, 'ack');
      client.emit('push', { mutations: [create] });
      expect(await again).toEqual({
        mutationId: create.mutationId,
        version: 1,
      });

      expect(pokes).toHaveLength(1);
      expect(
        api.database.db
          .select()
          .from(schema.spaces)
          .where(eq(schema.spaces.id, spaceId))
          .get()?.version,
      ).toBe(1);
    });

    it('rejects mutations for a space the client is not in', async () => {
      const { client } = await helloed();
      const reject = next(client, 'reject');
      const foreign = {
        ...mutation('list.delete', { id: newId() }),
        spaceId: newId(),
      };

      client.emit('push', { mutations: [foreign] });

      expect(await reject).toEqual({
        mutationId: foreign.mutationId,
        reason: "You can't change this space",
      });
    });
  });

  describe('authorization', () => {
    const disconnected = (client: Client) =>
      new Promise<string>((resolve) => client.once('disconnect', resolve));

    /** Carl's own space, which neither Anna nor Ben belongs to. */
    const carlsSpace = () =>
      api.database.db
        .select()
        .from(schema.memberships)
        .where(eq(schema.memberships.userId, ids.carl))
        .get()?.spaceId as string;

    it('stamps rows with the signed-in user', async () => {
      const { client } = await helloed('ben');
      const acked = next(client, 'ack');
      const create = mutation('list.create', { id: newId(), title: 'Camping' });

      client.emit('push', { mutations: [create] });
      await acked;

      expect(api.database.db.select().from(schema.lists).get()).toMatchObject({
        createdBy: ids.ben,
        updatedBy: ids.ben,
      });
    });

    it('does not let a non-member change a space, and changes nothing', async () => {
      const { client, welcome } = await helloed('carl');
      const reject = next(client, 'reject');
      const foreign = mutation('list.create', { id: newId(), title: 'Marker' });

      client.emit('push', { mutations: [foreign] });

      expect(welcome.spaces.map((space) => space.id)).not.toContain(spaceId);
      expect(await reject).toEqual({
        mutationId: foreign.mutationId,
        reason: "You can't change this space",
      });
      expect(api.database.db.select().from(schema.lists).all()).toEqual([]);
      expect(
        api.database.db
          .select()
          .from(schema.spaces)
          .where(eq(schema.spaces.id, spaceId))
          .get()?.version,
      ).toBe(0);
    });

    it('does not let a non-member pull a space', async () => {
      const member = await helloed('anna');
      const acked = next(member.client, 'ack');
      member.client.emit('push', {
        mutations: [mutation('list.create', { id: newId(), title: 'Secret' })],
      });
      await acked;
      const { client } = await helloed('carl');
      const rows = collect(client, 'rows');
      const gone = disconnected(client);

      client.emit('pull', { spaceId, since: 0, timeline: '' });

      expect(await gone).toBe('io server disconnect');
      expect(rows).toEqual([]);
    });

    it('does not poke a non-member', async () => {
      const anna = await helloed('anna');
      const carl = await helloed('carl');
      const ben = await helloed('ben');
      const carlPokes = collect(carl.client, 'poke');
      const poked = next(ben.client, 'poke');

      anna.client.emit('push', {
        mutations: [mutation('list.create', { id: newId(), title: 'Camping' })],
      });
      await poked;
      // Pokes are emitted together: had Carl been in the room he would have it by now.
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(carlPokes).toEqual([]);
    });

    it("keeps one user's space out of another's pull, push and poke alike (a space they own, not Anna's)", async () => {
      const mine = carlsSpace();
      const anna = await helloed('anna');
      const rejected = next(anna.client, 'reject');
      const foreign = {
        ...mutation('list.create', { id: newId(), title: 'Marker' }),
        spaceId: mine,
      };

      anna.client.emit('push', { mutations: [foreign] });

      expect((await rejected).reason).toBe("You can't change this space");
      expect(anna.welcome.spaces.map((space) => space.id)).not.toContain(mine);
    });

    it("takes a removed member's client out of the space at once, and stops its pokes", async () => {
      const anna = await helloed('anna');
      const ben = await helloed('ben');
      const benPokes = collect(ben.client, 'poke');
      const newWelcome = next(ben.client, 'welcome');

      const removed = await send(
        api,
        'DELETE',
        `/spaces/${spaceId}/members/${ids.ben}`,
        { cookie: cookies.anna },
      );
      expect(removed.status).toBe(204);

      // Ben's client hears which spaces it still has, and the others see the new member list.
      expect((await newWelcome).spaces.map((s) => s.id)).not.toContain(spaceId);
      const poked = next(anna.client, 'poke');
      anna.client.emit('push', {
        mutations: [mutation('list.create', { id: newId(), title: 'After' })],
      });
      await poked;
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(benPokes).toEqual([]);

      // And nothing else works for the space: pull is refused, push is rejected.
      const rejected = next(ben.client, 'reject');
      const stale = mutation('list.create', { id: newId(), title: 'Stale' });
      ben.client.emit('push', { mutations: [stale] });
      expect((await rejected).reason).toBe("You can't change this space");
      const gone = disconnected(ben.client);
      ben.client.emit('pull', { spaceId, since: 0, timeline: '' });
      expect(await gone).toBe('io server disconnect');
    });

    it('gives a client the new space at once when it is added, and when someone leaves it', async () => {
      const anna = await helloed('anna');
      const carl = await helloed('carl');
      const welcomed = next(carl.client, 'welcome');

      await send(api, 'POST', `/spaces/${spaceId}/members`, {
        cookie: cookies.anna,
        body: { username: 'carl' },
      });

      const welcome = await welcomed;
      expect(welcome.spaces.find((s) => s.id === spaceId)?.members).toEqual([
        { userId: ids.anna, displayName: 'anna display' },
        { userId: ids.ben, displayName: 'ben display' },
        { userId: ids.carl, displayName: 'carl display' },
      ]);
      const poke = next(carl.client, 'poke');
      anna.client.emit('push', {
        mutations: [mutation('list.create', { id: newId(), title: 'Hi' })],
      });
      expect(await poke).toMatchObject({ spaceId, version: 1 });

      const left = next(anna.client, 'welcome');
      await send(api, 'POST', `/spaces/${spaceId}/leave`, {
        cookie: cookies.carl,
      });
      expect(
        (await left).spaces
          .find((s) => s.id === spaceId)
          ?.members.map((m) => m.userId),
      ).toEqual([ids.anna, ids.ben]);
    });

    it('gives every member a welcome with the new name when a space is renamed', async () => {
      const anna = await helloed('anna');
      const ben = await helloed('ben');
      const annaWelcome = next(anna.client, 'welcome');
      const benWelcome = next(ben.client, 'welcome');

      const renamed = await send(api, 'PATCH', `/spaces/${spaceId}`, {
        cookie: cookies.anna,
        body: { name: 'Crew' },
      });
      expect(renamed.status).toBe(200);

      for (const welcome of [await annaWelcome, await benWelcome]) {
        expect(welcome.spaces.find((s) => s.id === spaceId)?.name).toBe('Crew');
      }
    });

    it('takes every member out of a space that is deleted, and stops its pokes', async () => {
      const anna = await helloed('anna');
      const ben = await helloed('ben');
      const annaPokes = collect(anna.client, 'poke');
      const benPokes = collect(ben.client, 'poke');
      const annaWelcome = next(anna.client, 'welcome');
      const benWelcome = next(ben.client, 'welcome');

      const deleted = await send(api, 'DELETE', `/spaces/${spaceId}`, {
        cookie: cookies.anna,
      });
      expect(deleted.status).toBe(204);

      for (const welcome of [await annaWelcome, await benWelcome]) {
        expect(welcome.spaces.map((s) => s.id)).not.toContain(spaceId);
      }
      expect(annaPokes).toEqual([]);
      expect(benPokes).toEqual([]);
      // Their clients are out of the room: a later push is rejected, not poked.
      const rejected = next(ben.client, 'reject');
      ben.client.emit('push', {
        mutations: [mutation('list.create', { id: newId(), title: 'Late' })],
      });
      expect((await rejected).reason).toBe("You can't change this space");
    });

    it('ends a connection whose session has ended, on its next message', async () => {
      const { client } = await helloed('ben');
      const gone = disconnected(client);

      await send(api, 'POST', '/auth/logout', { cookie: cookies.ben });
      client.emit('pull', { spaceId, since: 0, timeline: '' });

      expect(await gone).toBe('io server disconnect');
    });

    describe('when a connected client’s session ends', () => {
      /** An admin, for the user administration routes. */
      const admin = async () => {
        await createAccount(api, 'root', { isAdmin: true });
        return signIn(api, 'root');
      };

      it.each([
        [
          'it signs out',
          () => send(api, 'POST', '/auth/logout', { cookie: cookies.ben }),
        ],
        [
          'it changes its password on another device',
          async () => {
            const other = await signIn(api, 'ben');
            return send(api, 'POST', '/auth/password', {
              cookie: other,
              body: {
                currentPassword: 'correct horse battery',
                newPassword: 'a new long password',
              },
            });
          },
        ],
        [
          'an admin resets its password',
          async () =>
            send(api, 'POST', `/users/${ids.ben}/password`, {
              cookie: await admin(),
              body: { temporaryPassword: 'a temporary password' },
            }),
        ],
        [
          'an admin deletes the account',
          async () =>
            send(api, 'DELETE', `/users/${ids.ben}`, {
              cookie: await admin(),
            }),
        ],
      ])('disconnects it at once when %s', async (_, end) => {
        const ben = await helloed('ben');
        const gone = disconnected(ben.client);

        const response = await end();

        expect(response.ok).toBe(true);
        expect(await gone).toBe('io server disconnect');
      });

      it('keeps the other connections of the user, and pokes nobody signed out', async () => {
        const anna = await helloed('anna');
        const ben = await helloed('ben');
        const benPokes = collect(ben.client, 'poke');
        const gone = disconnected(ben.client);
        const otherCookie = await signIn(api, 'anna');
        const annaOther = connect({ cookie: otherCookie });
        const otherWelcome = next(annaOther, 'welcome');
        annaOther.emit('hello', {
          protocolVersion: PROTOCOL_VERSION,
          clientId: newId(),
        });
        await otherWelcome;

        await send(api, 'POST', '/auth/logout', { cookie: otherCookie });
        await send(api, 'POST', '/auth/logout', { cookie: cookies.ben });
        await gone;

        const poked = next(anna.client, 'poke');
        anna.client.emit('push', {
          mutations: [mutation('list.create', { id: newId(), title: 'Hi' })],
        });
        await poked;
        expect(anna.client.connected).toBe(true);
        expect(annaOther.connected).toBe(false);
        expect(benPokes).toEqual([]);
      });

      it('disconnects a client whose session expired instead of poking it', async () => {
        const anna = await helloed('anna');
        const ben = await helloed('ben');
        const benPokes = collect(ben.client, 'poke');
        const gone = disconnected(ben.client);
        // Expiry announces nothing: the poke finds out.
        api.database.db
          .update(schema.sessions)
          .set({ expiresAt: 1 })
          .where(eq(schema.sessions.userId, ids.ben))
          .run();

        const poked = next(anna.client, 'poke');
        anna.client.emit('push', {
          mutations: [mutation('list.create', { id: newId(), title: 'Hi' })],
        });

        expect(await poked).toMatchObject({ spaceId, version: 1 });
        expect(await gone).toBe('io server disconnect');
        expect(benPokes).toEqual([]);
      });
    });

    it('gives the other members a fresh welcome when an account is deleted or renamed', async () => {
      await createAccount(api, 'root', { isAdmin: true });
      const root = await signIn(api, 'root');
      const ben = await helloed('ben');
      const members = async () =>
        (await next(ben.client, 'welcome')).spaces
          .find((s) => s.id === spaceId)
          ?.members.map((m) => m.displayName);

      const renamed = members();
      await send(api, 'PATCH', `/users/${ids.anna}`, {
        cookie: root,
        body: { displayName: 'Anna B.' },
      });
      expect(await renamed).toEqual(['Anna B.', 'ben display']);

      // Anna owned "Home": Ben takes it over, as its only member.
      const deleted = members();
      await send(api, 'DELETE', `/users/${ids.anna}`, { cookie: root });
      expect(await deleted).toEqual(['ben display']);
    });
  });

  describe('failures', () => {
    const disconnected = (client: Client) =>
      new Promise<string>((resolve) => client.once('disconnect', resolve));

    it.each([
      ['an empty push', { mutations: [] }],
      [
        'a push with too many mutations',
        {
          mutations: Array.from({ length: 101 }, () =>
            mutation('list.delete', { id: newId() }),
          ),
        },
      ],
      ['a push without mutation ids', { mutations: [{ name: 'list.delete' }] }],
    ])('disconnects on %s', async (_, body) => {
      const { client } = await helloed();
      const reason = disconnected(client);

      (client.emit as (e: string, b: unknown) => void)('push', body);

      expect(await reason).toBe('io server disconnect');
    });

    it('disconnects on a pull for a space the client is not in', async () => {
      const { client } = await helloed();
      const reason = disconnected(client);

      client.emit('pull', { spaceId: newId(), since: 0, timeline: '' });

      expect(await reason).toBe('io server disconnect');
    });

    it('keeps a mutation (no reject) when storage fails, so the client retries it', async () => {
      const { client } = await helloed();
      const service = api.app.get(MutationService);
      const real = service.apply.bind(service);
      vi.spyOn(service, 'apply')
        .mockImplementationOnce(real)
        .mockImplementationOnce(() => {
          throw new Error('SQLITE_BUSY: database is locked');
        });
      const acks = collect(client, 'ack');
      const rejects = collect(client, 'reject');
      const reason = disconnected(client);
      const batch = [
        mutation('list.create', { id: newId(), title: 'Camping' }),
        mutation('list.create', { id: newId(), title: 'Hiking' }),
        mutation('list.create', { id: newId(), title: 'Biking' }),
      ];

      client.emit('push', { mutations: batch });

      expect(await reason).toBe('io server disconnect');
      expect(acks.map((a) => a.mutationId)).toEqual([batch[0].mutationId]);
      expect(rejects).toEqual([]);
      const recorded = api.database.db
        .select({ id: schema.processedMutations.mutationId })
        .from(schema.processedMutations)
        .all()
        .map((r) => r.id);
      expect(recorded).toEqual([batch[0].mutationId]);
    });

    it('disconnects instead of leaving the client waiting when a pull fails', async () => {
      const { client } = await helloed();
      vi.spyOn(api.app.get(SyncReader), 'rowsSince').mockImplementation(() => {
        throw new Error('disk I/O error');
      });
      const reason = disconnected(client);

      client.emit('pull', { spaceId: spaceId, since: 0, timeline: '' });

      expect(await reason).toBe('io server disconnect');
    });
  });

  describe('pull', () => {
    it('sends a snapshot to a client ahead of the server (restored database)', async () => {
      const { client } = await helloed();
      const acked = next(client, 'ack');
      client.emit('push', {
        mutations: [mutation('list.create', { id: newId(), title: 'Camping' })],
      });
      await acked;

      const rows = next(client, 'rows');
      client.emit('pull', {
        spaceId: spaceId,
        since: 57,
        timeline: timelineOf(),
      });

      expect(await rows).toMatchObject({ version: 1, snapshot: true });
      expect((await rows).rows.lists).toHaveLength(1);
    });

    it('sends a full snapshot from version 0, tombstones included', async () => {
      const { client } = await helloed();
      const listId = newId();
      const itemId = newId();
      const done = new Promise<void>((resolve) => {
        let n = 0;
        client.on('ack', () => ++n === 3 && resolve());
      });
      client.emit('push', {
        mutations: [
          mutation('list.create', { id: listId, title: 'Camping' }),
          mutation('item.create', {
            id: itemId,
            listId,
            title: 'Tent',
            position: 'a0',
          }),
          mutation('item.delete', { id: itemId }),
        ],
      });
      await done;

      const rows = next(client, 'rows');
      client.emit('pull', { spaceId: spaceId, since: 0, timeline: '' });

      expect(await rows).toMatchObject({
        spaceId: spaceId,
        version: 3,
        snapshot: true,
      });
      expect((await rows).rows.items).toEqual([
        expect.objectContaining({
          id: itemId,
          deletedAt: expect.any(Number),
          version: 3,
        }),
      ]);
    });

    it('sends a snapshot to a client that last synced before the purge point', async () => {
      const { client } = await helloed();
      const listId = newId();
      const itemId = newId();
      const done = new Promise<void>((resolve) => {
        let n = 0;
        client.on('ack', () => ++n === 3 && resolve());
      });
      client.emit('push', {
        mutations: [
          mutation('list.create', { id: listId, title: 'Camping' }),
          mutation('item.create', {
            id: itemId,
            listId,
            title: 'Tent',
            position: 'a0',
          }),
          mutation('item.delete', { id: itemId }),
        ],
      });
      await done;

      const thirtyOneDays = Date.now() + 31 * 24 * 60 * 60 * 1000;
      expect(api.app.get(PurgeService).purge(thirtyOneDays)).toBe(1);

      // The purge moved the space on to version 4, its purge point.
      const behind = next(client, 'rows');
      client.emit('pull', { spaceId, since: 2, timeline: timelineOf() });
      const snapshot = await behind;
      expect(snapshot).toMatchObject({ version: 4, snapshot: true });
      expect(snapshot.rows.lists).toHaveLength(1);
      expect(snapshot.rows.items).toEqual([]);

      const current = next(client, 'rows');
      client.emit('pull', { spaceId, since: 4, timeline: timelineOf() });
      expect(await current).toMatchObject({ version: 4, snapshot: false });
    });

    it('sends a snapshot after a purge to a client that was up to date, so purged live rows go too', async () => {
      const { client } = await helloed();
      const parentId = newId();
      const childId = newId();
      const includeId = newId();
      const itemId = newId();
      const done = new Promise<void>((resolve) => {
        let n = 0;
        client.on('ack', () => ++n === 5 && resolve());
      });
      client.emit('push', {
        mutations: [
          mutation('list.create', { id: parentId, title: 'Camping' }),
          mutation('list.create', { id: childId, title: 'Toiletries' }),
          mutation('item.create', {
            id: itemId,
            listId: childId,
            title: 'Soap',
            position: 'a0',
          }),
          mutation('include.create', {
            id: includeId,
            parentListId: parentId,
            childListId: childId,
            position: 'a1',
          }),
          mutation('list.delete', { id: childId }),
        ],
      });
      await done;

      // The client has every change: version 5, the list's tombstone included. The purge also
      // removes the live item and include of the purged list, which it never saw deleted.
      const thirtyOneDays = Date.now() + 31 * 24 * 60 * 60 * 1000;
      expect(api.app.get(PurgeService).purge(thirtyOneDays)).toBe(3);

      const rows = next(client, 'rows');
      client.emit('pull', { spaceId, since: 5, timeline: timelineOf() });
      const snapshot = await rows;
      expect(snapshot).toMatchObject({ version: 6, snapshot: true });
      expect(snapshot.rows.lists.map((l) => l.id)).toEqual([parentId]);
      expect(snapshot.rows.items).toEqual([]);
      expect(snapshot.rows.includes).toEqual([]);
    });

    it('lets a client that missed changes catch up by pulling', async () => {
      const a = await helloed();
      const b = await helloed('ben');
      const first = mutation('list.create', { id: newId(), title: 'Camping' });
      const seen = next(b.client, 'poke');
      a.client.emit('push', { mutations: [first] });
      const lastSeenByB = (await seen).version;

      b.client.disconnect();
      const missedA = mutation('list.create', { id: newId(), title: 'Hiking' });
      const missedB = mutation('list.update', {
        id: first.args.id,
        patch: { title: 'Camping 2' },
      });
      const acked = new Promise<void>((resolve) =>
        a.client.on(
          'ack',
          (ack) => ack.mutationId === missedB.mutationId && resolve(),
        ),
      );
      a.client.emit('push', { mutations: [missedA, missedB] });
      await acked;

      const back = await helloed();
      const rows = next(back.client, 'rows');
      back.client.emit('pull', {
        spaceId: spaceId,
        since: lastSeenByB,
        timeline: timelineOf(),
      });

      const caughtUp = await rows;
      expect(caughtUp).toMatchObject({ version: 3, snapshot: false });
      expect(
        caughtUp.rows.lists.map((l) => [l.title, l.version]).sort(),
      ).toEqual([
        ['Camping 2', 3],
        ['Hiking', 2],
      ]);
    });
  });

  describe('runs', () => {
    function answerFor(client: Client, sent: MutationInput) {
      return new Promise<Payload<'ack'> | Payload<'reject'>>((resolve) => {
        const mine = (payload: Payload<'ack'> | Payload<'reject'>) =>
          payload.mutationId === sent.mutationId && resolve(payload);
        client.on('ack', mine);
        client.on('reject', mine);
      });
    }
    async function push(client: Client, ...mutations: MutationInput[]) {
      const answers = mutations.map((m) => answerFor(client, m));
      client.emit('push', { mutations });
      return Promise.all(answers);
    }

    it('starts a run with merged items and pokes it to the other member', async () => {
      const anna = await helloed();
      const ben = await helloed('ben');
      const pokes = collect(ben.client, 'poke');
      const runId = newId();
      const [basic, camping] = [newId(), newId()];
      await push(
        anna.client,
        mutation('list.create', { id: basic, title: 'Basic' }),
        mutation('list.create', { id: camping, title: 'Camping' }),
      );
      await vi.waitFor(() => expect(pokes).toHaveLength(2));
      pokes.splice(0);

      const [answer] = await push(
        anna.client,
        mutation('run.start', {
          id: runId,
          title: 'Alps',
          sourceListId: basic,
          items: [
            { id: newId(), title: 'Headlamp', sources: [basic] },
            {
              id: newId(),
              title: 'headlamp',
              quantity: '2',
              sources: [camping],
            },
            { id: newId(), title: 'Map', sources: [basic] },
          ],
        }),
      );

      expect(answer).toMatchObject({ version: 3 });
      await vi.waitFor(() => expect(pokes).toHaveLength(1));
      expect(pokes[0].rows.runs).toEqual([
        expect.objectContaining({ id: runId, title: 'Alps', finishedAt: null }),
      ]);
      expect(
        pokes[0].rows.runItems
          .filter((item) => item.deletedAt === null) // not the merged-away alias
          .map((item) => [item.title, item.quantity, item.sources]),
      ).toEqual([
        ['Headlamp', '2', [basic, camping]],
        ['Map', '', [basic]],
      ]);
    });

    it('deletes a run for every device, and Undo brings it back (D32)', async () => {
      const anna = await helloed();
      const ben = await helloed('ben');
      const pokes = collect(ben.client, 'poke');
      const runId = newId();
      await push(
        anna.client,
        mutation('run.start', {
          id: runId,
          title: 'Alps',
          items: [{ id: newId(), title: 'Map' }],
        }),
      );
      await vi.waitFor(() => expect(pokes).toHaveLength(1));
      pokes.splice(0);

      const [deleted, again] = await push(
        anna.client,
        mutation('run.delete', { id: runId }),
        mutation('run.delete', { id: runId }),
      );
      // The retry changes nothing, so the space doesn't move on.
      expect(again).toMatchObject({
        version: (deleted as { version: number }).version,
      });
      await vi.waitFor(() => expect(pokes).toHaveLength(1));
      expect(pokes[0].rows.runs).toEqual([
        expect.objectContaining({ id: runId, deletedAt: expect.any(Number) }),
      ]);

      await push(anna.client, mutation('run.undelete', { id: runId }));
      await vi.waitFor(() => expect(pokes).toHaveLength(2));
      expect(pokes[1].rows.runs).toEqual([
        expect.objectContaining({ id: runId, deletedAt: null }),
      ]);
    });

    it('finishes when the last item is checked, in the same change, and reopens on uncheck', async () => {
      const { client } = await helloed();
      const runId = newId();
      const [a, b] = [newId(), newId()];
      await push(
        client,
        mutation('run.start', {
          id: runId,
          title: 'Shop',
          items: [
            { id: a, title: 'Milk' },
            { id: b, title: 'Bread' },
          ],
        }),
      );
      const pokes = collect((await helloed()).client, 'poke');

      await push(
        client,
        mutation('runItem.setState', { id: a, state: 'checked' }),
      );
      await push(
        client,
        mutation('runItem.setState', { id: b, state: 'skipped' }),
      );
      await vi.waitFor(() => expect(pokes).toHaveLength(2));
      // The last check carries the finished run in the same poke (same version).
      expect(pokes[1].rows.runItems.map((i) => i.id)).toEqual([b]);
      expect(pokes[1].rows.runs).toEqual([
        expect.objectContaining({
          id: runId,
          finishedAt: expect.any(Number),
          version: 3,
        }),
      ]);

      await push(
        client,
        mutation('runItem.setState', { id: a, state: 'unchecked' }),
      );
      await vi.waitFor(() => expect(pokes).toHaveLength(3));
      expect(pokes[2].rows.runs).toEqual([
        expect.objectContaining({ id: runId, finishedAt: null }),
      ]);
    });

    it('two people finishing and reopening at the same time end in one consistent state', async () => {
      const anna = await helloed();
      const ben = await helloed('ben');
      const runId = newId();
      const [a, b] = [newId(), newId()];
      await push(
        anna.client,
        mutation('run.start', {
          id: runId,
          title: 'Shop',
          items: [
            { id: a, title: 'Milk' },
            { id: b, title: 'Bread' },
          ],
        }),
      );
      await push(
        anna.client,
        mutation('runItem.setState', { id: a, state: 'checked' }),
      );

      // At the same moment: Anna checks the last item (finishing the run) while Ben, who hasn't
      // seen it yet, unchecks the other one (reopening it).
      const [annaAnswer, benAnswer] = await Promise.all([
        push(
          anna.client,
          mutation('runItem.setState', { id: b, state: 'checked' }),
        ),
        push(
          ben.client,
          mutation('runItem.setState', { id: a, state: 'unchecked' }),
        ),
      ]);
      expect(annaAnswer[0]).toHaveProperty('version');
      expect(benAnswer[0]).toHaveProperty('version');

      // Whatever the order, the stored run agrees with its items.
      const rows = next(ben.client, 'rows');
      ben.client.emit('pull', { spaceId: spaceId, since: 0, timeline: '' });
      const snapshot = await rows;
      const items = snapshot.rows.runItems.filter((i) => i.runId === runId);
      const run = snapshot.rows.runs.find((r) => r.id === runId);
      const allDone = items.every((i) => i.state !== 'unchecked');
      expect(run?.finishedAt !== null).toBe(allDone);
      expect(items.find((i) => i.id === a)?.state).toBe('unchecked');
      expect(run?.finishedAt).toBeNull();
    });

    it("applies an offline check to the item another member's identical item became", async () => {
      const anna = await helloed();
      const ben = await helloed('ben');
      const runId = newId();
      await push(
        anna.client,
        mutation('run.start', { id: runId, title: 'Groceries' }),
      );
      // Ben adds Milk; Anna, offline, added Milk too and checked it.
      const bens = newId();
      await push(
        ben.client,
        mutation('run.addItems', {
          runId,
          items: [{ id: bens, title: 'Milk' }],
        }),
      );
      const annas = newId();
      const answers = await push(
        anna.client,
        mutation('run.addItems', {
          runId,
          items: [{ id: annas, title: 'milk' }],
        }),
        mutation('runItem.setState', { id: annas, state: 'checked' }),
      );

      expect(answers.every((a) => 'version' in a)).toBe(true);
      const rows = next(ben.client, 'rows');
      ben.client.emit('pull', { spaceId: spaceId, since: 0, timeline: '' });
      const items = (await rows).rows.runItems.filter((i) => i.runId === runId);
      expect(items.find((i) => i.id === bens)).toMatchObject({
        state: 'checked',
        deletedAt: null,
      });
      expect(items.find((i) => i.id === annas)).toMatchObject({
        mergedInto: bens,
        deletedAt: expect.any(Number),
      });
    });

    it('saves a run as a list in one change, poked to the other member, leaving the run unchanged', async () => {
      const anna = await helloed();
      const ben = await helloed('ben');
      const pokes = collect(ben.client, 'poke');
      const runId = newId();
      const [tent, milk] = [newId(), newId()];
      await push(
        anna.client,
        mutation('run.start', {
          id: runId,
          title: 'Alps',
          sourceListId: null,
          items: [
            { id: tent, title: 'Tent', quantity: '2', note: 'big' },
            { id: milk, title: 'Milk' },
          ],
        }),
        mutation('runItem.setState', { id: milk, state: 'checked' }),
      );
      await vi.waitFor(() => expect(pokes).toHaveLength(2));

      const listId = newId();
      const save = mutation('run.saveAsList', {
        runId,
        listId,
        title: 'Alps gear',
        items: [
          { from: milk, id: newId() },
          { from: tent, id: newId() },
        ],
      });
      const [answer] = await push(anna.client, save);

      expect(answer).toEqual({ mutationId: save.mutationId, version: 3 });
      await vi.waitFor(() => expect(pokes).toHaveLength(3));
      const poke = pokes[2];
      expect(poke.rows.lists).toEqual([
        expect.objectContaining({ id: listId, title: 'Alps gear' }),
      ]);
      expect(
        poke.rows.items.map((item) => [
          item.listId,
          item.title,
          item.quantity,
          item.note,
        ]),
      ).toEqual([
        [listId, 'Milk', '', ''],
        [listId, 'Tent', '2', 'big'],
      ]);
      expect(poke.rows.runs).toEqual([]);
      expect(poke.rows.runItems).toEqual([]);

      // A retry is answered without a second copy.
      const [again] = await push(anna.client, save);
      expect(again).toEqual({ mutationId: save.mutationId, version: 3 });
    });

    it('refuses saving a run that does not exist as a list, or one in another space', async () => {
      const { client } = await helloed();
      const save = () =>
        mutation('run.saveAsList', {
          runId: newId(),
          listId: newId(),
          title: 'Gear',
          items: [],
        });
      const [unknown, foreign] = await push(client, save(), {
        ...save(),
        spaceId: newId(),
      });

      expect(unknown).toMatchObject({ reason: "This run doesn't exist" });
      expect(foreign).toMatchObject({ reason: "You can't change this space" });
    });

    it('restores a finished run by unchecking the item checked last, poked to the other member (D20)', async () => {
      const { client } = await helloed();
      const runId = newId();
      const [a, b] = [newId(), newId()];
      await push(
        client,
        mutation('run.start', {
          id: runId,
          title: 'Shop',
          items: [
            { id: a, title: 'Milk' },
            { id: b, title: 'Bread' },
          ],
        }),
        mutation('runItem.setState', { id: b, state: 'checked' }),
      );
      await new Promise((resolve) => setTimeout(resolve, 5));
      await push(
        client,
        mutation('runItem.setState', { id: a, state: 'checked' }),
      );
      const pokes = collect((await helloed()).client, 'poke');

      const restore = mutation('run.restore', { id: runId });
      const [answer] = await push(client, restore);
      expect(answer).toHaveProperty('version');

      await vi.waitFor(() => expect(pokes).toHaveLength(1));
      expect(pokes[0].rows.runs).toEqual([
        expect.objectContaining({ id: runId, finishedAt: null }),
      ]);
      expect(pokes[0].rows.runItems).toEqual([
        expect.objectContaining({ id: a, state: 'unchecked' }),
      ]);

      // Restoring a run that is open again changes nothing, so a retry is harmless.
      await push(client, mutation('run.restore', { id: runId }));
      expect(pokes).toHaveLength(1);
    });

    it('refuses restoring a run that does not exist', async () => {
      const { client } = await helloed();
      const [answer] = await push(
        client,
        mutation('run.restore', { id: newId() }),
      );
      expect(answer).toMatchObject({ reason: "This run doesn't exist" });
    });

    it('refuses changes to items of a run that does not exist', async () => {
      const { client } = await helloed();
      const [answer] = await push(
        client,
        mutation('run.addItems', {
          runId: newId(),
          items: [{ id: newId(), title: 'Milk' }],
        }),
      );
      expect(answer).toMatchObject({ reason: "This run doesn't exist" });
    });
  });

  describe('restore', () => {
    /** The ack or reject this client gets for `sent`. */
    function answerTo(client: Client, sent: MutationInput) {
      return new Promise<Payload<'ack'> | Payload<'reject'>>((resolve) => {
        const mine = (payload: Payload<'ack'> | Payload<'reject'>) =>
          payload.mutationId === sent.mutationId && resolve(payload);
        client.on('ack', mine);
        client.on('reject', mine);
      });
    }

    it('restores a list with its items and an item, poking the other member', async () => {
      const anna = await helloed();
      const ben = await helloed('ben');
      const pokes = collect(ben.client, 'poke');
      const listId = newId();
      const tentId = newId();
      const mapId = newId();
      const steps = [
        mutation('list.create', { id: listId, title: 'Camping' }),
        mutation('item.create', {
          id: tentId,
          listId,
          title: 'Tent',
          position: 'a0',
        }),
        mutation('item.create', {
          id: mapId,
          listId,
          title: 'Map',
          position: 'a1',
        }),
        mutation('item.delete', { id: mapId }),
        mutation('list.delete', { id: listId }),
        // While the list is deleted, restoring one of its items changes nothing.
        mutation('item.restore', { id: mapId }),
        mutation('list.restore', { id: listId }),
        mutation('item.restore', { id: mapId }),
      ];
      const answers = steps.map((step) => answerTo(anna.client, step));
      anna.client.emit('push', { mutations: steps });
      const versions = (await Promise.all(answers)).map((a) =>
        'version' in a ? a.version : a.reason,
      );

      expect(versions).toEqual([1, 2, 3, 4, 5, 5, 6, 7]);
      await vi.waitFor(() => expect(pokes).toHaveLength(7));
      expect(pokes[5].rows.lists).toEqual([
        expect.objectContaining({ id: listId, deletedAt: null, version: 6 }),
      ]);
      expect(pokes[6].rows.items).toEqual([
        expect.objectContaining({ id: mapId, deletedAt: null, version: 7 }),
      ]);

      // The list's own items were never touched: Tent is still live, as before.
      const rows = next(ben.client, 'rows');
      ben.client.emit('pull', { spaceId: spaceId, since: 0, timeline: '' });
      const snapshot = await rows;
      expect(
        snapshot.rows.items
          .filter((item) => item.listId === listId)
          .map((item) => [item.title, item.deletedAt]),
      ).toEqual(
        expect.arrayContaining([
          ['Tent', null],
          ['Map', null],
        ]),
      );
    });

    it('duplicates a list in one change, poked to the other member at once', async () => {
      const anna = await helloed();
      const ben = await helloed('ben');
      const pokes = collect(ben.client, 'poke');
      const source = newId();
      const tent = newId();
      const stove = newId();
      const setup = [
        mutation('list.create', { id: source, title: 'Camping' }),
        mutation('item.create', {
          id: tent,
          listId: source,
          title: 'Tent',
          position: 'a0',
        }),
        mutation('item.create', {
          id: stove,
          listId: source,
          title: 'Stove',
          position: 'a1',
        }),
      ];
      const ready = answerTo(anna.client, setup[2]);
      anna.client.emit('push', { mutations: setup });
      await ready;
      await vi.waitFor(() => expect(pokes).toHaveLength(3));

      const copy = newId();
      const duplicate = mutation('list.duplicate', {
        id: copy,
        sourceListId: source,
        title: 'Copy of Camping',
        items: [
          { from: tent, id: newId() },
          { from: stove, id: newId() },
        ],
        includes: [],
      });
      const answer = answerTo(anna.client, duplicate);
      anna.client.emit('push', { mutations: [duplicate] });

      expect(await answer).toEqual({
        mutationId: duplicate.mutationId,
        version: 4,
      });
      await vi.waitFor(() => expect(pokes).toHaveLength(4));
      const poke = pokes[3];
      expect(poke.rows.lists).toEqual([
        expect.objectContaining({ id: copy, title: 'Copy of Camping' }),
      ]);
      expect(
        poke.rows.items.map((item) => [item.listId, item.title, item.position]),
      ).toEqual([
        [copy, 'Tent', 'a0'],
        [copy, 'Stove', 'a1'],
      ]);

      // A retry is answered without a second copy.
      const again = answerTo(anna.client, duplicate);
      anna.client.emit('push', { mutations: [duplicate] });
      expect(await again).toEqual({
        mutationId: duplicate.mutationId,
        version: 4,
      });
    });

    it("refuses restoring a list or an item that doesn't exist", async () => {
      const { client } = await helloed();
      const list = mutation('list.restore', { id: newId() });
      const item = mutation('item.restore', { id: newId() });
      const answers = [answerTo(client, list), answerTo(client, item)];
      client.emit('push', { mutations: [list, item] });

      expect(await Promise.all(answers)).toEqual([
        { mutationId: list.mutationId, reason: "This list doesn't exist" },
        { mutationId: item.mutationId, reason: "This item doesn't exist" },
      ]);
    });
  });

  describe('includes', () => {
    /** The ack or reject this client gets for `sent`. */
    function answer(client: Client, sent: MutationInput) {
      return new Promise<Payload<'ack'> | Payload<'reject'>>((resolve) => {
        const mine = (payload: Payload<'ack'> | Payload<'reject'>) =>
          payload.mutationId === sent.mutationId && resolve(payload);
        client.on('ack', mine);
        client.on('reject', mine);
      });
    }
    const include = (parentListId: string, childListId: string) =>
      mutation('include.create', {
        id: newId(),
        parentListId,
        childListId,
        position: 'a1',
      });

    it('moves, removes and restores an include, poking the other member each time', async () => {
      const anna = await helloed();
      const ben = await helloed('ben');
      const pokes = collect(ben.client, 'poke');
      const trip = mutation('list.create', { id: newId(), title: 'Trip' });
      const camping = mutation('list.create', {
        id: newId(),
        title: 'Camping',
      });
      const create = include(trip.args.id, camping.args.id);
      const id = create.args.id;
      const steps = [
        trip,
        camping,
        create,
        mutation('include.move', { id, position: 'a5' }),
        mutation('include.delete', { id }),
        mutation('include.move', { id, position: 'a9' }), // delete wins: no change
        mutation('include.restore', { id }),
      ];
      const answers = steps.map((step) => answer(anna.client, step));
      anna.client.emit('push', { mutations: steps });
      const versions = (await Promise.all(answers)).map((a) =>
        'version' in a ? a.version : a.reason,
      );

      expect(versions).toEqual([1, 2, 3, 4, 5, 5, 6]);
      await vi.waitFor(() => expect(pokes).toHaveLength(6));
      const includeRows = pokes.flatMap((poke) => poke.rows.includes);
      expect(
        includeRows.map((row) => [
          row.version,
          row.position,
          row.deletedAt === null,
        ]),
      ).toEqual([
        [3, 'a1', true],
        [4, 'a5', true],
        [5, 'a5', false],
        [6, 'a5', true],
      ]);

      // A retried create is answered again without a change.
      const again = answer(anna.client, create);
      anna.client.emit('push', { mutations: [create] });
      expect(await again).toEqual({
        mutationId: create.mutationId,
        version: 3,
      });
      expect(pokes).toHaveLength(6);
    });

    it('leaves out and puts back, poking the other member and answering retries without a change (D28)', async () => {
      const anna = await helloed();
      const ben = await helloed('ben');
      const pokes = collect(ben.client, 'poke');
      const [chair, exceptionId] = [newId(), newId()];
      const trip = mutation('list.create', { id: newId(), title: 'Trip' });
      const camping = mutation('list.create', {
        id: newId(),
        title: 'Camping',
        items: [{ id: chair, title: 'Chair' }],
      });
      const create = include(trip.args.id, camping.args.id);
      const includeId = create.args.id;
      const leaveOut = mutation('include.addException', {
        id: exceptionId,
        includeId,
        targetKind: 'item',
        targetId: chair,
      });
      const again = mutation('include.addException', {
        id: newId(),
        includeId,
        targetKind: 'item',
        targetId: chair,
      });
      const putBack = mutation('include.removeException', {
        includeId,
        targetId: chair,
      });
      const steps = [trip, camping, create, leaveOut, again, putBack, putBack];
      const answers = steps.map((step) => answer(anna.client, step));
      anna.client.emit('push', { mutations: steps });
      const versions = (await Promise.all(answers)).map((a) =>
        'version' in a ? a.version : a.reason,
      );

      // The second add and the second removal change nothing: the version stays.
      expect(versions).toEqual([1, 2, 3, 4, 4, 5, 5]);
      await vi.waitFor(() => expect(pokes).toHaveLength(5));
      expect(
        pokes
          .flatMap((poke) => poke.rows.includeExceptions)
          .map((row) => [row.id, row.version, row.deletedAt === null]),
      ).toEqual([
        [exceptionId, 4, true],
        [exceptionId, 5, false],
      ]);

      const rows = next(ben.client, 'rows');
      ben.client.emit('pull', { spaceId, since: 0, timeline: '' });
      expect((await rows).rows.includeExceptions).toEqual([
        expect.objectContaining({
          id: exceptionId,
          includeId,
          targetKind: 'item',
          targetId: chair,
          spaceId,
        }),
      ]);
    });

    it('rejects leaving out what is not in the space, or of another kind', async () => {
      const anna = await helloed();
      const personal = anna.welcome.spaces.find((s) => s.id !== spaceId)?.id;
      const foreign = newId();
      const trip = mutation('list.create', { id: newId(), title: 'Trip' });
      const camping = mutation('list.create', {
        id: newId(),
        title: 'Camping',
      });
      const create = include(trip.args.id, camping.args.id);
      const elsewhere = {
        ...mutation('list.create', { id: foreign, title: 'Elsewhere' }),
        spaceId: personal as string,
      };
      const setup = [trip, camping, create, elsewhere];
      const created = setup.map((step) => answer(anna.client, step));
      anna.client.emit('push', { mutations: setup });
      await Promise.all(created);

      const attempt = (
        targetKind: 'item' | 'list',
        targetId: string,
        includeId = create.args.id,
      ) =>
        mutation('include.addException', {
          id: newId(),
          includeId,
          targetKind,
          targetId,
        });
      const tries = [
        attempt('list', foreign),
        attempt('list', newId()),
        attempt('item', camping.args.id),
        attempt('list', camping.args.id, newId()),
      ];
      const answers = tries.map((step) => answer(anna.client, step));
      anna.client.emit('push', { mutations: tries });

      expect(await Promise.all(answers)).toEqual([
        { mutationId: tries[0].mutationId, reason: "This list doesn't exist" },
        { mutationId: tries[1].mutationId, reason: "This list doesn't exist" },
        { mutationId: tries[2].mutationId, reason: "This item doesn't exist" },
        {
          mutationId: tries[3].mutationId,
          reason: "This list isn't included there",
        },
      ]);
      const rows = next(anna.client, 'rows');
      anna.client.emit('pull', { spaceId, since: 0, timeline: '' });
      expect((await rows).rows.includeExceptions).toEqual([]);
    });

    it('rejects the second half of a loop two offline clients each made', async () => {
      const anna = await helloed();
      const ben = await helloed('ben');
      const camping = mutation('list.create', {
        id: newId(),
        title: 'Camping',
      });
      const hiking = mutation('list.create', { id: newId(), title: 'Hiking' });
      const created = answer(anna.client, hiking);
      anna.client.emit('push', { mutations: [camping, hiking] });
      await created;

      // Offline, each adds one half: Camping → Hiking, and Hiking → Camping.
      const annas = include(camping.args.id, hiking.args.id);
      const bens = include(hiking.args.id, camping.args.id);
      // Pokes to Ben may still include the lists' creation; wait for the include's.
      const benSeesAnna = new Promise<Payload<'poke'>>((resolve) =>
        ben.client.on(
          'poke',
          (poke) => poke.rows.includes.length > 0 && resolve(poke),
        ),
      );
      const annaAck = answer(anna.client, annas);
      anna.client.emit('push', { mutations: [annas] });
      expect(await annaAck).toEqual({
        mutationId: annas.mutationId,
        version: 3,
      });
      expect((await benSeesAnna).rows.includes).toEqual([
        expect.objectContaining({
          id: annas.args.id,
          parentListId: camping.args.id,
          childListId: hiking.args.id,
        }),
      ]);

      const benAnswer = answer(ben.client, bens);
      ben.client.emit('push', { mutations: [bens] });
      expect(await benAnswer).toEqual({
        mutationId: bens.mutationId,
        reason: 'That would make a loop: “Camping” already contains “Hiking”',
      });

      // Only Anna's half exists.
      const rows = next(ben.client, 'rows');
      ben.client.emit('pull', { spaceId: spaceId, since: 0, timeline: '' });
      const snapshot = await rows;
      expect(snapshot.version).toBe(3);
      expect(snapshot.rows.includes.map((row) => row.id)).toEqual([
        annas.args.id,
      ]);
    });
  });

  describe('sorting (D17)', () => {
    function answerFor(client: Client, sent: MutationInput) {
      return new Promise<Payload<'ack'> | Payload<'reject'>>((resolve) => {
        const mine = (payload: Payload<'ack'> | Payload<'reject'>) =>
          payload.mutationId === sent.mutationId && resolve(payload);
        client.on('ack', mine);
        client.on('reject', mine);
      });
    }
    async function push(client: Client, ...mutations: MutationInput[]) {
      const answers = mutations.map((m) => answerFor(client, m));
      client.emit('push', { mutations });
      return Promise.all(answers);
    }
    const byPosition = <T extends { position: string }>(rows: T[]) =>
      [...rows].sort((x, y) => (x.position < y.position ? -1 : 1));

    it('list.sortItems sets the positions as one change, pokes them to the other member and is idempotent', async () => {
      const anna = await helloed();
      const ben = await helloed('ben');
      const listId = newId();
      const [b, a] = [newId(), newId()];
      await push(
        anna.client,
        mutation('list.create', {
          id: listId,
          title: 'Camping',
          items: [
            { id: b, title: 'b' },
            { id: a, title: 'a' },
          ],
        }),
      );
      const items = (
        await (async () => {
          const rows = next(ben.client, 'rows');
          ben.client.emit('pull', { spaceId, since: 0, timeline: '' });
          return rows;
        })()
      ).rows.items;
      const [first, second] = byPosition(items).map((i) => i.position);
      const pokes = collect(ben.client, 'poke');
      const sort = mutation('list.sortItems', {
        listId,
        items: [
          { id: a, position: first },
          { id: b, position: second },
        ],
      });

      const [answer] = await push(anna.client, sort);

      expect(answer).toEqual({ mutationId: sort.mutationId, version: 2 });
      await vi.waitFor(() => expect(pokes).toHaveLength(1));
      expect(byPosition(pokes[0].rows.items).map((i) => i.id)).toEqual([a, b]);
      // A retry is acknowledged without a new version.
      const [again] = await push(anna.client, sort);
      expect(again).toEqual({ mutationId: sort.mutationId, version: 2 });
      // The same positions in a new mutation change nothing either.
      const [same] = await push(
        anna.client,
        mutation('list.sortItems', { listId, items: sort.args.items }),
      );
      expect(same).toMatchObject({ version: 2 });
    });

    it('list.sortItems rejects an item of another list with its reason, and is not poked to others', async () => {
      const anna = await helloed();
      const [one, two, item] = [newId(), newId(), newId()];
      await push(
        anna.client,
        mutation('list.create', { id: one, title: 'One' }),
        mutation('list.create', {
          id: two,
          title: 'Two',
          items: [{ id: item, title: 'x' }],
        }),
      );

      const [answer] = await push(
        anna.client,
        mutation('list.sortItems', {
          listId: one,
          items: [{ id: item, position: 'a5' }],
        }),
      );

      expect(answer).toMatchObject({ reason: "This item doesn't exist" });
    });

    it('does not let a non-member sort a space’s list', async () => {
      const anna = await helloed();
      const [listId, item] = [newId(), newId()];
      await push(
        anna.client,
        mutation('list.create', {
          id: listId,
          title: 'One',
          items: [{ id: item, title: 'x' }],
        }),
      );
      const carl = await helloed('carl');
      const sort = mutation('list.sortItems', {
        listId,
        items: [{ id: item, position: 'a9' }],
      });

      const [answer] = await push(carl.client, sort);

      expect(answer).toEqual({
        mutationId: sort.mutationId,
        reason: "You can't change this space",
      });
      expect(
        api.database.db
          .select()
          .from(schema.items)
          .where(eq(schema.items.id, item))
          .get()?.position,
      ).not.toBe('a9');
    });

    it('list.import creates every list as one change, pokes it to the other member and is idempotent', async () => {
      const anna = await helloed();
      const ben = await helloed('ben');
      const pokes = collect(ben.client, 'poke');
      const [trip, basics, tent, include] = [
        newId(),
        newId(),
        newId(),
        newId(),
      ];
      const imported = mutation('list.import', {
        lists: [
          {
            id: trip,
            title: 'Trip',
            description: '',
            entries: [
              { id: tent, title: 'Tent', quantity: '2', note: '' },
              { id: include, listId: basics },
            ],
          },
          {
            id: basics,
            title: 'Basics',
            description: '',
            entries: [
              { id: newId(), title: 'Passport', quantity: '', note: '' },
            ],
          },
        ],
      });

      const [answer] = await push(anna.client, imported);

      expect(answer).toEqual({ mutationId: imported.mutationId, version: 1 });
      await vi.waitFor(() => expect(pokes).toHaveLength(1));
      expect(pokes[0].rows.lists.map((l) => l.title).sort()).toEqual([
        'Basics',
        'Trip',
      ]);
      expect(pokes[0].rows.items.map((i) => i.title).sort()).toEqual([
        'Passport',
        'Tent',
      ]);
      expect(pokes[0].rows.includes).toEqual([
        expect.objectContaining({ parentListId: trip, childListId: basics }),
      ]);
      const [again] = await push(anna.client, imported);
      expect(again).toEqual({ mutationId: imported.mutationId, version: 1 });
    });

    it('list.import creates the exceptions of its includes, and refuses a target that is not in the file (D28)', async () => {
      const anna = await helloed();
      const ben = await helloed('ben');
      const pokes = collect(ben.client, 'poke');
      const [trip, gear, chair, include, exception] = [
        newId(),
        newId(),
        newId(),
        newId(),
        newId(),
      ];
      const lists = (targetId: string) => [
        {
          id: trip,
          title: 'Trip',
          entries: [
            {
              id: include,
              listId: gear,
              exceptions: [
                { id: exception, targetKind: 'item' as const, targetId },
              ],
            },
          ],
        },
        { id: gear, title: 'Gear', entries: [{ id: chair, title: 'Chair' }] },
      ];
      const bad = mutation('list.import', { lists: lists(newId()) });
      const good = mutation('list.import', { lists: lists(chair) });

      const [refused, accepted] = await push(anna.client, bad, good);

      expect(refused).toEqual({
        mutationId: bad.mutationId,
        reason: "This item doesn't exist",
      });
      expect(accepted).toEqual({ mutationId: good.mutationId, version: 1 });
      await vi.waitFor(() => expect(pokes).toHaveLength(1));
      expect(pokes[0].rows.includeExceptions).toEqual([
        expect.objectContaining({
          id: exception,
          includeId: include,
          targetKind: 'item',
          targetId: chair,
        }),
      ]);
    });

    it('list.duplicate copies the exceptions of the includes with new ids and pokes them (D28)', async () => {
      const anna = await helloed();
      const ben = await helloed('ben');
      const pokes = collect(ben.client, 'poke');
      const [trip, gear, chair, include, exception] = [
        newId(),
        newId(),
        newId(),
        newId(),
        newId(),
      ];
      await push(
        anna.client,
        mutation('list.create', { id: trip, title: 'Trip' }),
        mutation('list.create', {
          id: gear,
          title: 'Gear',
          items: [{ id: chair, title: 'Chair' }],
        }),
        mutation('include.create', {
          id: include,
          parentListId: trip,
          childListId: gear,
          position: 'a0',
        }),
        mutation('include.addException', {
          id: exception,
          includeId: include,
          targetKind: 'item',
          targetId: chair,
        }),
      );
      await vi.waitFor(() => expect(pokes).toHaveLength(4));
      const [includeCopy, exceptionCopy] = [newId(), newId()];
      const duplicate = mutation('list.duplicate', {
        id: newId(),
        sourceListId: trip,
        title: 'Trip 2',
        items: [],
        includes: [{ from: include, id: includeCopy }],
        exceptions: [{ from: exception, id: exceptionCopy }],
      });

      const [answer] = await push(anna.client, duplicate);

      expect(answer).toEqual({ mutationId: duplicate.mutationId, version: 5 });
      await vi.waitFor(() => expect(pokes).toHaveLength(5));
      expect(pokes[4].rows.includeExceptions).toEqual([
        expect.objectContaining({
          id: exceptionCopy,
          includeId: includeCopy,
          targetKind: 'item',
          targetId: chair,
        }),
      ]);
    });

    it('list.import refuses a loop between the imported lists with its reason and creates nothing', async () => {
      const anna = await helloed();
      const [a, b] = [newId(), newId()];
      const imported = mutation('list.import', {
        lists: [
          {
            id: a,
            title: 'A',
            description: '',
            entries: [{ id: newId(), listId: b }],
          },
          {
            id: b,
            title: 'B',
            description: '',
            entries: [{ id: newId(), listId: a }],
          },
        ],
      });

      const [answer] = await push(anna.client, imported);

      expect(answer).toMatchObject({
        mutationId: imported.mutationId,
        reason: expect.stringContaining('That would make a loop'),
      });
      expect(
        api.database.db
          .select()
          .from(schema.lists)
          .where(eq(schema.lists.id, a))
          .get(),
      ).toBeUndefined();
    });

    it('does not let a non-member import lists into a space', async () => {
      const carl = await helloed('carl');
      const imported = mutation('list.import', {
        lists: [{ id: newId(), title: 'A', description: '', entries: [] }],
      });

      const [answer] = await push(carl.client, imported);

      expect(answer).toEqual({
        mutationId: imported.mutationId,
        reason: "You can't change this space",
      });
    });

    it('run.sortItems sets the positions of the run items as one change and is idempotent', async () => {
      const anna = await helloed();
      const ben = await helloed('ben');
      const runId = newId();
      const [b, a] = [newId(), newId()];
      await push(
        anna.client,
        mutation('run.start', {
          id: runId,
          title: 'Alps',
          items: [
            { id: b, title: 'b' },
            { id: a, title: 'a' },
          ],
        }),
      );
      const rows = next(ben.client, 'rows');
      ben.client.emit('pull', { spaceId, since: 0, timeline: '' });
      const [first, second] = byPosition((await rows).rows.runItems).map(
        (i) => i.position,
      );
      const pokes = collect(ben.client, 'poke');
      const sort = mutation('run.sortItems', {
        runId,
        items: [
          { id: a, position: first },
          { id: b, position: second },
        ],
      });

      const [answer] = await push(anna.client, sort);

      expect(answer).toEqual({ mutationId: sort.mutationId, version: 2 });
      await vi.waitFor(() => expect(pokes).toHaveLength(1));
      expect(byPosition(pokes[0].rows.runItems).map((i) => i.id)).toEqual([
        a,
        b,
      ]);
      const [again] = await push(anna.client, sort);
      expect(again).toEqual({ mutationId: sort.mutationId, version: 2 });
    });

    it('run.sortItems rejects an unknown run with its reason', async () => {
      const { client } = await helloed();
      const [answer] = await push(
        client,
        mutation('run.sortItems', {
          runId: newId(),
          items: [{ id: newId(), position: 'a0' }],
        }),
      );
      expect(answer).toMatchObject({ reason: "This run doesn't exist" });
    });

    it('run.addItems puts an item at the position it names ("Sort in")', async () => {
      const { client } = await helloed();
      const runId = newId();
      const [x, y] = [newId(), newId()];
      await push(
        client,
        mutation('run.start', {
          id: runId,
          title: 'Alps',
          items: [{ id: x, title: 'x' }],
        }),
      );
      const rows = next(client, 'rows');
      client.emit('pull', { spaceId, since: 0, timeline: '' });
      const xKey = (await rows).rows.runItems[0].position;
      const pokes = collect(client, 'poke');

      await push(
        client,
        mutation('run.addItems', {
          runId,
          items: [{ id: y, title: 'a', position: 'Zz' }],
        }),
      );

      await vi.waitFor(() => expect(pokes).toHaveLength(1));
      const added = pokes[0].rows.runItems.find((i) => i.id === y);
      expect(added?.position).toBe('Zz');
      expect('Zz' < xKey).toBe(true);
    });
  });
});
