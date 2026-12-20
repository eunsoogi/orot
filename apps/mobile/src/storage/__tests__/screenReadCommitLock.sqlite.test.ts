import { ownedTransactionCommit } from '../guardedRecordTransaction';
import {
  configureScreenReads,
  observeScreenReads,
  readCommittedScreen,
} from '../committedScreenRead';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { runningScreenReadStatements } from '../screenReadCommitGate';
import {
  holdingSignal,
  installLockFixtureReader as install,
  screenReadLockFixture,
} from '../testSupport/screenReadLockWorkers';

jest.mock('@op-engineering/op-sqlite', () => ({}));

/** Screen reads and writer commits on separate threads (#4065): a reader
 * statement that holds SQLite's shared lock past the writer's 120 ms commit
 * wait must not fail a save. */
const slowRead = 'SELECT v FROM t';
const changed = 'SELECT v FROM t WHERE v > 1000';

afterEach(() => {
  configureScreenReads(undefined);
  observeScreenReads(undefined);
});

test('without the commit gate, a reader holding its lock past 120 ms fails the writer COMMIT', async () => {
  const fixture = screenReadLockFixture();
  const { holding, signal } = holdingSignal();
  try {
    const read = fixture.handle(signal).execute(slowRead);
    await holding;
    fixture.writeSync('BEGIN');
    fixture.writeSync('UPDATE t SET v = v + 1000 WHERE v = 1');
    expect(() => fixture.writeSync('COMMIT')).toThrow(/locked/);
    fixture.writeSync('ROLLBACK');
    expect((await read).rows).toHaveLength(100);
    expect(fixture.committed(changed)).toEqual([]);
  } finally {
    await fixture.close();
  }
});

test('a COMMIT after the callback interrupts the running reader statement instead of waiting for it, then saves', async () => {
  const fixture = screenReadLockFixture();
  const owner = guardedNativeDatabase(fixture.native);
  const { holding, signal } = holdingSignal();
  const served = install(fixture, owner, signal);
  try {
    const firstRead = readCommittedScreen(
      owner,
      async db => (await db.execute(slowRead)).rows.length,
      'one',
    );
    await holding;
    const started = Date.now();
    const saved = owner.transaction(async tx => {
      await tx.execute('UPDATE t SET v = v + 1000 WHERE v = 1');
    });
    // Asked after the save started: answered by the reader after the commit.
    await new Promise(resolve => setTimeout(resolve, 20));
    const laterRead = readCommittedScreen(
      owner,
      async db => (await db.execute('SELECT max(v) AS v FROM t')).rows[0]?.v,
      'one',
    );
    await expect(saved).resolves.toBeUndefined();
    // The reader statement would step 100 rows at 5 ms (about 500 ms); the
    // save does not wait for it.
    expect(Date.now() - started).toBeLessThan(120);
    // The writer answers the interrupted read, as on `main`.
    await expect(firstRead).resolves.toBe(100);
    await expect(laterRead).resolves.toBe(1001);
    expect([...served].sort()).toEqual(['reader', 'writer']);
    expect(fixture.committed(changed)).toEqual([{ v: 1001 }]);
    expect(
      fixture.writerLog.filter(entry => entry.sql === 'COMMIT'),
    ).toMatchObject([{ kind: 'ok' }]);
    expect(runningScreenReadStatements()).toBe(0);
  } finally {
    await fixture.close();
  }
});

test.each(['direct', 'owned'] as const)(
  'a synchronous %s COMMIT interrupts the running reader statement, saves, and the writer answers that read',
  async kind => {
    const fixture = screenReadLockFixture();
    const owner = guardedNativeDatabase(
      fixture.native,
      undefined,
      kind === 'owned'
        ? async (work, observe) => {
            await fixture.native.transaction(work);
            observe('committed');
          }
        : undefined,
    );
    const { holding, signal } = holdingSignal();
    const served = install(fixture, owner, signal);
    try {
      const read = readCommittedScreen(
        owner,
        async db => (await db.execute(slowRead)).rows.length,
        'one',
      );
      await holding;
      await owner.transaction(async tx => {
        await tx.execute('UPDATE t SET v = v + 1000 WHERE v = 1');
        if (kind === 'owned') ownedTransactionCommit(tx)!(() => undefined);
        else tx.commit();
      });
      expect(fixture.committed(changed)).toEqual([{ v: 1001 }]);
      // The writer answers the interrupted read with the committed state.
      await expect(read).resolves.toBe(100);
      expect(served).toEqual(['writer']);
    } finally {
      await fixture.close();
    }
  },
);

test('an autocommit write interrupts the running reader statement, then saves', async () => {
  const fixture = screenReadLockFixture();
  const owner = guardedNativeDatabase(fixture.native);
  const { holding, signal } = holdingSignal();
  const served = install(fixture, owner, signal);
  try {
    const read = readCommittedScreen(
      owner,
      async db => (await db.execute(slowRead)).rows.length,
      'one',
    );
    await holding;
    await owner.execute('UPDATE t SET v = v + 1000 WHERE v = 1');
    expect(fixture.committed(changed)).toEqual([{ v: 1001 }]);
    await expect(read).resolves.toBe(100);
    expect(served).toEqual(['writer']);
  } finally {
    await fixture.close();
  }
});

test('an interrupted multi-statement read restarts on the reader with a fresh version', async () => {
  const fixture = screenReadLockFixture();
  const owner = guardedNativeDatabase(fixture.native);
  const { holding, signal } = holdingSignal();
  const served = install(fixture, owner, () => {
    if (fixture.dispatched().includes(slowRead)) signal();
  });
  try {
    const read = readCommittedScreen(owner, async db => {
      const before = await db.execute(changed);
      await db.execute(slowRead);
      return [before.rows, (await db.execute(changed)).rows];
    });
    await holding;
    await owner.execute('UPDATE t SET v = v + 1000 WHERE v = 1');
    await expect(read).resolves.toEqual([[{ v: 1001 }], [{ v: 1001 }]]);
    expect(served).toEqual(['reader']);
  } finally {
    await fixture.close();
  }
});
