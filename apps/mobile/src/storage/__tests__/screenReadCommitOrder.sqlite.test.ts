import type { SqlDatabase, SqlResult } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import {
  pauseScreenReadsForCommit,
  runningScreenReadStatements,
  screenReadStatement,
} from '../screenReadCommitGate';

jest.mock('@op-engineering/op-sqlite', () => ({}));

function latch() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => {
    release = resolve;
  });
  return { wait, release };
}

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

/** Test the actual gate synchronously, independent of a writer's scheduling. */
test('closing the gate interrupts all dispatched statements before returning', async () => {
  const first = latch();
  const second = latch();
  const interruptFirst = jest.fn();
  const interruptSecond = jest.fn();
  const reads = [
    screenReadStatement(() => first.wait, interruptFirst),
    screenReadStatement(() => second.wait, interruptSecond),
  ];
  const gate = pauseScreenReadsForCommit();
  try {
    expect(interruptFirst).toHaveBeenCalledTimes(1);
    expect(interruptSecond).toHaveBeenCalledTimes(1);
    expect(runningScreenReadStatements()).toBe(2);
  } finally {
    first.release();
    second.release();
    gate.reopen();
    await jest.runAllTimersAsync();
    await Promise.allSettled([...reads, gate.running]);
  }
  expect(runningScreenReadStatements()).toBe(0);
});

const update = 'UPDATE sample SET value = 2';
const readValue = 'SELECT value FROM sample';

type Write = 'implicit transaction commit' | 'autocommit write';
const writes: Write[] = ['implicit transaction commit', 'autocommit write'];

/** Instrument the native write boundary without replacing SQLite or the gate.
 * A held native commit lets the test submit a new screen statement during it. */
function orderedWriter(
  database: SqlDatabase,
  events: string[],
  allowWrite: ReturnType<typeof latch>,
): SqlDatabase {
  const beforeWrite = async () => {
    events.push('write-start');
    await allowWrite.wait;
  };
  return {
    ...database,
    async execute(sql, bindings) {
      if (sql === update) await beforeWrite();
      const result = await database.execute(sql, bindings);
      if (sql === update) events.push('write-settled');
      return result;
    },
    async transaction(work) {
      await database.transaction(async tx => {
        await work(tx);
        // The real fixture commits when its callback returns.
        await beforeWrite();
      });
      events.push('write-settled');
    },
  };
}

function save(owner: SqlDatabase, kind: Write): Promise<void | SqlResult> {
  return kind === 'autocommit write'
    ? owner.execute(update)
    : owner.transaction(async tx => {
        await tx.execute(update);
      });
}

test.each(writes)(
  '%s interrupts, writes immediately after release, then lets a new screen read start',
  async kind => {
    const fixture = openSqliteTestDatabase(':memory:');
    const { database } = fixture;
    const readEnds = latch();
    const writeEnds = latch();
    const events: string[] = [];
    const pending: Promise<unknown>[] = [];
    try {
      await database.execute('CREATE TABLE sample(value INTEGER)');
      await database.execute('INSERT INTO sample VALUES (1)');
      const owner = guardedNativeDatabase(
        orderedWriter(database, events, writeEnds),
      );
      pending.push(
        screenReadStatement(
          async () => {
            events.push('read-start');
            await readEnds.wait;
            events.push('read-ended');
          },
          () => events.push('interrupt'),
        ),
      );

      const saving = save(owner, kind);
      pending.push(saving);
      // Drain runnable promise jobs, without advancing any positive timer.
      // A slow runner is irrelevant; only an added scheduling delay fails.
      await jest.advanceTimersByTimeAsync(0);
      expect(events).toEqual(['read-start', 'interrupt']);

      const late = screenReadStatement(
        async () => {
          events.push('late-read-start');
          return (await database.execute(readValue)).rows.map(row => row.value);
        },
        () => events.push('unexpected-late-interrupt'),
      );
      pending.push(late);
      await jest.advanceTimersByTimeAsync(0);
      expect(events).toEqual(['read-start', 'interrupt']);

      readEnds.release();
      await jest.advanceTimersByTimeAsync(0);
      expect(events).toEqual([
        'read-start',
        'interrupt',
        'read-ended',
        'write-start',
      ]);

      writeEnds.release();
      await saving;
      await expect(late).resolves.toEqual([2]);
      expect(events).toEqual([
        'read-start',
        'interrupt',
        'read-ended',
        'write-start',
        'write-settled',
        'late-read-start',
      ]);
      expect(runningScreenReadStatements()).toBe(0);
    } finally {
      // A deliberately broken delay or open gate must fail an assertion,
      // not strand the SQLite transaction or wait for a real timeout.
      readEnds.release();
      writeEnds.release();
      await jest.runAllTimersAsync();
      await Promise.allSettled(pending);
      fixture.close();
    }
  },
);
