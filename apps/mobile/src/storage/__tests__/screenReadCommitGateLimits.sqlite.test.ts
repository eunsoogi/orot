import {
  configureScreenReads,
  observeScreenReads,
  readCommittedScreen,
} from '../committedScreenRead';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { runningScreenReadStatements } from '../screenReadCommitGate';
import {
  holdingSignal,
  installLockFixtureReader,
  screenReadLockFixture,
} from '../testSupport/screenReadLockWorkers';

jest.mock('@op-engineering/op-sqlite', () => ({}));
declare const require: (name: string) => any;
const { setImmediate } = require('node:timers');

/** The commit gate's edge cases (#4065): a long reader statement that was
 * already waiting when the gate closed, and a write transaction larger than
 * the writer's page cache. Reader and writer on their own threads; each
 * reader statement steps 100 rows at 5 ms (about 500 ms of shared lock). */
const slowRead = 'SELECT v FROM t';
const changed = 'SELECT v FROM t WHERE v > 1000';
const bigInsert =
  'INSERT INTO big WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500) SELECT randomblob(2000) FROM n';

afterEach(() => {
  configureScreenReads(undefined);
  observeScreenReads(undefined);
});

type Commit = 'a synchronous COMMIT' | 'a COMMIT after the callback';
const commits: Commit[] = [
  'a synchronous COMMIT',
  'a COMMIT after the callback',
];

async function save(
  owner: ReturnType<typeof guardedNativeDatabase>,
  commit: Commit,
  statements: string[],
) {
  await owner.transaction(async tx => {
    for (const sql of statements) await tx.execute(sql);
    if (commit === 'a synchronous COMMIT') tx.commit();
  });
}

describe.each(commits)('%s', commit => {
  test('saves while a long read queued before the gate waits behind another', async () => {
    // An interrupted statement ends at once, while the COMMIT asks for its
    // lock 20 ms later: a statement queued behind it on the reader thread
    // would start in between and hold its lock past the 120 ms wait.
    const fixture = screenReadLockFixture({ lockRequestDelayMs: 20 });
    const owner = guardedNativeDatabase(fixture.native);
    const { holding, signal } = holdingSignal();
    installLockFixtureReader(fixture, owner, signal);
    try {
      const count = () =>
        readCommittedScreen(
          owner,
          async db => (await db.execute(slowRead)).rows.length,
          'one',
        );
      // Both are asked before the save; the second waits behind the first.
      const reads = [count(), count()];
      await holding;
      await save(owner, commit, ['UPDATE t SET v = v + 1000 WHERE v = 1']);
      expect(fixture.committed(changed)).toEqual([{ v: 1001 }]);
      expect(
        fixture.writerLog.filter(entry => entry.sql === 'COMMIT'),
      ).toMatchObject([{ kind: 'ok' }]);
      await expect(Promise.all(reads)).resolves.toEqual([100, 100]);
      expect(runningScreenReadStatements()).toBe(0);
    } finally {
      await fixture.close();
    }
  });

  test('saves a transaction larger than the page cache while a reader holds its lock', async () => {
    // 500 rows of 2 KB need far more than 10 cached pages: the writer must
    // spill to the file before COMMIT, which needs the exclusive lock.
    const fixture = screenReadLockFixture({
      writerSetup: ['PRAGMA cache_size = 10'],
    });
    const owner = guardedNativeDatabase(fixture.native);
    const { holding, signal } = holdingSignal();
    installLockFixtureReader(fixture, owner, signal);
    try {
      const read = readCommittedScreen(
        owner,
        async db => (await db.execute(slowRead)).rows.length,
        'one',
      );
      await holding;
      await save(owner, commit, [
        bigInsert,
        'UPDATE t SET v = v + 1000 WHERE v = 1',
      ]);
      expect(fixture.committed('SELECT count(*) AS n FROM big')).toEqual([
        { n: 500 },
      ]);
      expect(fixture.committed(changed)).toEqual([{ v: 1001 }]);
      expect(
        fixture.writerLog.filter(entry => entry.kind === 'failed'),
      ).toEqual([]);
      await expect(read).resolves.toBe(100);
    } finally {
      await fixture.close();
    }
  });
});

test('a synchronous COMMIT stops a long read that the reader thread starts just after the interrupt', async () => {
  // The reader thread starts each statement 1 ms after it is handed over;
  // the COMMIT asks for its lock 20 ms after the call.
  const fixture = screenReadLockFixture({
    lockRequestDelayMs: 20,
    readerStartDelayMs: 1,
  });
  const owner = guardedNativeDatabase(fixture.native);
  installLockFixtureReader(fixture, owner, () => undefined);
  try {
    let read: Promise<number> | undefined;
    await owner.transaction(async tx => {
      await tx.execute('UPDATE t SET v = v + 1000 WHERE v = 1');
      read = readCommittedScreen(
        owner,
        async db => (await db.execute(slowRead)).rows.length,
        'one',
      );
      // Commit right after the read reaches the reader thread.
      const handedOver = () => fixture.dispatched().includes(slowRead);
      for (let turn = 0; !handedOver() && turn < 1_000; turn++)
        await new Promise(resolve => setImmediate(resolve));
      expect(handedOver()).toBe(true);
      tx.commit();
    });
    expect(fixture.committed(changed)).toEqual([{ v: 1001 }]);
    expect(
      fixture.writerLog.filter(entry => entry.sql === 'COMMIT'),
    ).toMatchObject([{ kind: 'ok' }]);
    await expect(read).resolves.toBe(100);
  } finally {
    await fixture.close();
  }
});
