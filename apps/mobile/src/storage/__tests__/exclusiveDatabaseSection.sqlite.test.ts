import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import type { NativeSettledTransaction } from '../nativeTransactionSettlement';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { agentMemoryDatabaseFacade } from '../agentMemoryDatabaseFacade';
import { exclusiveDatabaseSection } from '../exclusiveDatabaseSection';

const path = require('node:path');

/** #3237: the iCloud backup attaches its snapshot file to the shared
 * connection. Until it detaches, other writers must wait rather than run
 * inside the export or keep the snapshot attached with an open transaction. */
const settled: NativeSettledTransaction = async (work, observe) => {
  try {
    await fixture.database.transaction(work);
    observe('committed');
  } catch (failure) {
    observe('rolled_back');
    throw failure;
  }
};

let fixture: ReturnType<typeof openOpSqliteFileQueue>;
beforeEach(() => {
  fixture = openOpSqliteFileQueue();
});
afterEach(() => fixture.close());

const turns = async (count = 20) => {
  for (let i = 0; i < count; i++)
    await new Promise<void>(resolve => setImmediate(() => resolve()));
};

test.each([
  ['the native owner transactions', undefined],
  ['native-settled transactions', settled],
])(
  'writes wait until the attached copy is detached (%s)',
  async (_, nativeSettlement) => {
    const owner = guardedNativeDatabase(
      fixture.database,
      undefined,
      nativeSettlement,
    );
    await owner.execute('CREATE TABLE notes (value INT)');
    const section = exclusiveDatabaseSection(agentMemoryDatabaseFacade(owner));
    expect(section).toBeDefined();
    const copy = path.join(path.dirname(fixture.filename), 'copy.sqlite');
    const order: string[] = [];
    let release!: () => void;
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    let entered!: () => void;
    const inside = new Promise<void>(resolve => {
      entered = resolve;
    });

    const exported = section!(async database => {
      await database.execute(`ATTACH DATABASE '${copy}' AS snapshot`);
      await database.execute('CREATE TABLE snapshot.notes (value INT)');
      entered();
      await held;
      await database.execute(
        'INSERT INTO snapshot.notes SELECT value FROM main.notes',
      );
      await database.execute('DETACH DATABASE snapshot');
      order.push('detached');
    });
    await inside;
    const write = owner
      .execute('INSERT INTO notes VALUES (1)')
      .then(() => order.push('write'));
    const transaction = owner
      .transaction(async tx => {
        await tx.execute('INSERT INTO notes VALUES (2)');
      })
      .then(() => order.push('transaction'));
    await turns();
    expect(order).toEqual([]);

    release();
    await Promise.all([exported, write, transaction]);
    expect(order[0]).toBe('detached');
    expect(order.slice(1).sort()).toEqual(['transaction', 'write']);
    const attached = await owner.execute('PRAGMA database_list');
    expect(attached.rows.map(row => row.name)).toEqual(['main']);
    const rows = await owner.execute('SELECT count(*) AS n FROM notes');
    expect(rows.rows[0]?.n).toBe(2);
  },
);

test('a failed section releases waiting writers and refuses late statements', async () => {
  const owner = guardedNativeDatabase(fixture.database);
  await owner.execute('CREATE TABLE notes (value INT)');
  const section = exclusiveDatabaseSection(owner)!;
  let leaked: ((sql: string) => Promise<unknown>) | undefined;
  let write: Promise<unknown> | undefined;
  await expect(
    section(async database => {
      leaked = sql => database.execute(sql);
      write = owner.execute('INSERT INTO notes VALUES (1)');
      throw new Error('export failed');
    }),
  ).rejects.toThrow('export failed');
  await write;
  await expect(leaked!('INSERT INTO notes VALUES (2)')).rejects.toThrow(
    'section has ended',
  );
  const rows = await owner.execute('SELECT count(*) AS n FROM notes');
  expect(rows.rows[0]?.n).toBe(1);
});

test('only guarded connections offer a section', () => {
  expect(exclusiveDatabaseSection(fixture.database)).toBeUndefined();
});
