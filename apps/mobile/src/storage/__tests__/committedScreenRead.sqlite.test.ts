import { insertMeal } from '@orot/storage';
import {
  food,
  hash,
  mealWith,
  photo,
} from '../../../../../packages/storage/__tests__/mealStorageSupport';
import {
  readCommittedScreen,
  suspendScreenReads,
} from '../committedScreenRead';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { readCommittedRecentSourcePage } from '../committedRecentSourcePage';
import { screenReads } from '../testSupport/screenReadsDuringHealthKitCommit';
import { screenReaderStorePerTest } from '../testSupport/screenReadWorkload';

jest.mock('@op-engineering/op-sqlite', () => ({}));

/** #4065 correctness of the production screen reader on a synthetic file. */
const context = screenReaderStorePerTest();
const open = context.open;
const read = (name: string) =>
  screenReads.find(screen => screen.name === name)!.read(context.store);
const sessionIds = async () =>
  (await context.store.conversation.listSessions()).items.map(item => item.id);

describe('committed state', () => {
  // Criterion 3: an open writer transaction is invisible until it commits.
  test('uncommitted deletion and insert are never visible', async () => {
    await open();
    const before = await sessionIds();
    let release!: () => void;
    const gate = new Promise<void>(resolve => (release = resolve));
    let entered!: () => void;
    const inside = new Promise<void>(resolve => (entered = resolve));
    const write = context.store.database.transaction(async tx => {
      await tx.execute(
        'UPDATE conversation_artifact_sessions SET hidden = 1, version = version + 1 WHERE id = ?',
        ['synthetic-session-3'],
      );
      await tx.execute(
        'UPDATE conversation_artifact_sessions SET hidden = 1, version = version + 1 WHERE id = ?',
        ['synthetic-session-4'],
      );
      entered();
      await gate;
    });
    await inside;
    context.served.length = 0;
    expect(await sessionIds()).toEqual(before);
    expect(context.served).toEqual(['reader']);
    release();
    await write;
    const after = await sessionIds();
    expect(after).toEqual(
      before.filter(
        id => id !== 'synthetic-session-3' && id !== 'synthetic-session-4',
      ),
    );
  });

  // Criterion 3: a commit between two statements of one read is discarded.
  // A read marked as one statement that issues two is read again with checks.
  test.each(['many', 'one'] as const)(
    'a commit during a multi-statement read is retried, never mixed (%s)',
    async statements => {
      await open();
      let committed = false;
      const counts = await readCommittedScreen(
        context.store.database,
        async db => {
          const first = await db.execute(
            'SELECT count(*) AS n FROM conversation_artifact_sessions WHERE hidden = 0',
          );
          if (!committed) {
            committed = true;
            await context.store.database.execute(
              "UPDATE conversation_artifact_sessions SET hidden = 1 WHERE id = 'synthetic-session-5'",
            );
          }
          const second = await db.execute(
            'SELECT count(*) AS n FROM conversation_artifact_sessions WHERE hidden = 0',
          );
          return [first.rows[0]!.n, second.rows[0]!.n];
        },
        statements,
      );
      expect(counts[0]).toBe(counts[1]);
      expect(context.served).toEqual(['reader']);
    },
  );
});

// Criterion 4: the next read after a returned save or deletion reflects it.
test('reads after a save or deletion reflect it on every screen', async () => {
  await open();
  const sessions = await read('historyList');
  await context.store.conversation.hideSession('synthetic-session-1', 0);
  expect(await read('historyList')).toBe(sessions - 1);
  expect(await sessionIds()).not.toContain('synthetic-session-1');

  const recentIds = async () =>
    (await readCommittedRecentSourcePage(context.store.database)).map(
      row => row.id,
    );
  expect(await recentIds()).not.toContain('synthetic-source-new');
  await context.store.repository.put('source_record', {
    id: 'synthetic-source-new',
    sourceKind: 'medical_document',
    ingestedAt: '2026-12-02T00:00:00.000Z',
    title: 'Synthetic new document',
    provenance: { origin: 'imported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
  });
  expect(await recentIds()).toContain('synthetic-source-new');

  const memories = await read('savedMemories');
  await new SqlCipherAgentMemoryStorage(context.store.database).append({
    id: 'synthetic-memory-new',
    text: 'Synthetic new memory',
    vector: new Float32Array([1]),
    tags: [],
    entities: [],
    importance: 0.5,
    createdAt: 5000,
    reinforcements: 0,
    meta: {
      memoryKey: 'synthetic-memory-new',
      kind: 'preference',
      provenance: { sourceIds: [], reviewState: 'user_confirmed' },
    },
  });
  expect(await read('savedMemories')).toBe(memories + 1);

  const meals = await read('dietDay');
  const photos = [photo('synthetic-meal-new', 0, hash('c'))];
  await insertMeal(
    context.store.database,
    { ...mealWith('synthetic-meal-new', photos), menuItems: [food()] },
    photos,
  );
  expect(await read('dietDay')).toBe(meals + 1);
  expect(context.served).not.toContain('writer');
});

// Criterion 5: the reader cannot write; the write never reaches its file.
test('a write through the reader is refused before it reaches SQLite', async () => {
  await open();
  const reached: string[] = [];
  await expect(
    readCommittedScreen(context.store.database, async db => {
      reached.push('projection');
      await db.execute(
        "UPDATE conversation_artifact_sessions SET hidden = 1 WHERE id = 'x'",
      );
    }),
  ).resolves.toBeUndefined();
  // Refused on the reader, then answered by the writer exactly as on main.
  expect(context.served).toEqual(['writer']);
  expect(reached).toEqual(['projection', 'projection']);
  expect(context.reader.counts.closed).toBe(1);
});

// Criterion 6: clear, restore and backup run with the reader closed.
test('suspended work closes the reader and no read reopens it', async () => {
  await open();
  await read('historyList');
  expect(context.reader.counts.open).toBe(1);
  await suspendScreenReads(async () => {
    expect(context.reader.counts.open).toBe(0);
    context.served.length = 0;
    await read('historyList');
    expect(context.served).toEqual(['writer']);
    expect(context.reader.counts.opened).toBe(1);
  });
  context.served.length = 0;
  await read('historyList');
  expect(context.served).toEqual(['reader']);
  expect(context.reader.counts).toEqual({ opened: 2, closed: 1, open: 1 });
});

test('a retired writer never gets a reader', async () => {
  await open();
  await read('historyList');
  context.reader.retireWriter();
  context.served.length = 0;
  await read('dietDay');
  expect(context.served).toEqual(['writer']);
  expect(context.reader.counts.opened).toBe(1);
});

// Criterion 7: a failed reader gives the writer's answer, never an empty list.
test('a reader that cannot open falls back to the writer with the same rows', async () => {
  await open('DELETE', { failOpen: () => true });
  // The 20 seeded records, answered by the writer exactly as on main.
  expect(await read('recentRecords')).toBe(20);
  expect(context.served).toEqual(['writer']);
});
