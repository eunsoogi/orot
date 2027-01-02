import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import { open } from '../../../storage/officialDatabaseClient';
import { gate } from '../../../routes/overview/testSupport/overviewReadOnlySnapshotFixture';
import { suspendScreenReads } from '../../../storage/committedScreenRead';
import * as secureDatabase from '../../../storage/secureDatabase';
import { createSecureOverviewReader } from '../../../storage/secureOverviewReader';
import { scope } from '../conversationBackgroundProvider';
import { viewConversation } from '../testSupport/viewAnswerFixture';
import { viewAnswerLock } from '../testSupport/viewAnswerLock';

jest.setTimeout(30_000);
afterEach(() => jest.restoreAllMocks());

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
const active = () => true;

/** The first read of a turn stays inside its transaction while the reads of
 * two other views, whose checks of the device have passed, wait for it. */
async function whileReadsWait(
  run: (
    turn: Awaited<ReturnType<typeof viewConversation>> &
      ReturnType<typeof viewAnswerLock> & {
        release(): void;
        running: Promise<unknown>;
        waiting: Promise<unknown[]>;
        /** One more read of the same turn. */
        again(): Promise<unknown>;
        stop(): void;
        replaceDatabase(): void;
      },
  ) => Promise<void>,
) {
  const conversation = await viewConversation('on-device');
  const { database, glance } = conversation;
  let writer: unknown = database;
  Object.assign(
    secureDatabase.readIsolatedOverview,
    createSecureOverviewReader(
      async () => {},
      () => writer as never,
      async () => 'synthetic-key',
      'synthetic.sqlite',
    ),
  );
  const openReader = jest.mocked(open).getMockImplementation()!;
  const inside = gate();
  const { reached, release } = gate();
  jest.mocked(open).mockImplementationOnce((options) => {
    const reader = openReader(options);
    return {
      ...reader,
      transaction: (work) =>
        reader.transaction(async (tx) => {
          inside.release();
          await reached;
          await work(tx);
        }),
    };
  });
  const protection = viewAnswerLock(conversation);
  const turn = scope();
  try {
    const { data, store } = await conversation.launch();
    const { signal } = turn.controller;
    const running = data.readOverviewStepSource!(signal, active);
    await inside.reached;
    const waiting = Promise.all([
      data.readOverviewBodyMassSource!(signal, active),
      data.readOverviewSleepEpisodeSource!(signal, active),
    ]);
    for (let i = 0; i < 5; i++) await settle();
    expect(glance).toEqual({ opened: 1, closed: 0, reads: 1 });
    await run({
      ...conversation,
      ...protection,
      release,
      running,
      waiting,
      again: () => data.readOverviewBodyMassSource!(signal, active),
      stop: () => turn.controller.abort(),
      replaceDatabase: () => (writer = {}),
    });
    turn.dispose();
    await settle();
    expect(glance.opened - glance.closed).toBe(0);
    expect(protection.losses.size).toBe(0);
    store.dispose();
  } finally {
    release();
    turn.dispose();
    await conversation.close();
  }
}

test('reads that wait while the device locks end as reads of a locked device', () =>
  whileReadsWait(async (turn) => {
    const { glance, losses } = turn;
    turn.lock();
    turn.release();
    expect(await turn.running).toBeUndefined();
    expect(await turn.waiting).toEqual([undefined, undefined]);
    // What a read that starts on the locked device gives, and no more opened.
    expect(await turn.again()).toBeUndefined();
    expect(glance).toEqual({ opened: 1, closed: 1, reads: 1 });
    expect(losses.size).toBe(0);
    turn.device.unlock();
    expect(await turn.again()).toBeDefined();
    expect(glance).toEqual({ opened: 2, closed: 1, reads: 2 });
  }));

test('reads that waited through a lock stay closed after the unlock', () =>
  whileReadsWait(async (turn) => {
    turn.lock();
    turn.device.unlock();
    turn.release();
    // As before, a check of the device does not outlive the lock after it.
    expect(await turn.running).toBeUndefined();
    expect(await turn.waiting).toEqual([undefined, undefined]);
    expect(turn.glance).toEqual({ opened: 1, closed: 1, reads: 1 });
    expect(await turn.again()).toBeDefined();
    expect(turn.glance).toEqual({ opened: 2, closed: 1, reads: 2 });
  }));

test('waiting reads of a stopped answer end before the running read', () =>
  whileReadsWait(async (turn) => {
    turn.stop();
    expect(await turn.waiting).toEqual([undefined, undefined]);
    expect(turn.glance).toEqual({ opened: 1, closed: 0, reads: 1 });
    turn.release();
    expect(await turn.running).toBeUndefined();
  }));

test('waiting reads never open a database that was replaced', () =>
  whileReadsWait(async (turn) => {
    turn.replaceDatabase();
    turn.release();
    expect(await turn.running).toBeUndefined();
    expect(await turn.waiting).toEqual([undefined, undefined]);
    expect(turn.glance).toEqual({ opened: 1, closed: 1, reads: 1 });
  }));

test('work that needs the file alone blocks waiting reads until it ends', () =>
  whileReadsWait(async (turn) => {
    const work = jest.fn(async () => {
      expect(turn.glance).toEqual({ opened: 1, closed: 1, reads: 1 });
      await settle();
      expect(turn.glance).toEqual({ opened: 1, closed: 1, reads: 1 });
    });
    const done = suspendScreenReads(work);
    await settle();
    expect(work).not.toHaveBeenCalled();
    turn.release();
    await done;
    for (const source of await turn.waiting) expect(source).toBeDefined();
    expect(turn.glance).toEqual({ opened: 2, closed: 1, reads: 3 });
  }));
