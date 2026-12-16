import { insertMeal } from '@orot/storage';
import {
  food,
  hash,
  mealWith,
  photo,
} from '../../../../../packages/storage/__tests__/mealStorageSupport';
import {
  observeScreenReads,
  readCommittedScreen,
  suspendScreenReads,
} from '../committedScreenRead';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { readCommittedRecentSourcePage } from '../committedRecentSourcePage';
import {
  appendConversationTurn,
  commitWorkoutPage,
  holdWorkoutPage,
  installScreenReader,
  median,
  now,
  openScreenReadStore,
  round,
  screenReads,
  sleep,
  type JournalMode,
  type ScreenReadStore,
} from '../testSupport/screenReadsDuringHealthKitCommit';

jest.mock('@op-engineering/op-sqlite', () => ({}));

declare const console: { log(...values: unknown[]): void };
declare const process: { env: Record<string, string | undefined> };
const rounds = Number(process.env.OROT_4065_ROUNDS ?? 3);
const holdMs = Number(process.env.OROT_4065_HOLD_MS ?? 200);
const report = (value: unknown) => {
  if (process.env.OROT_DB_CONTENTION_REPORT) console.log(JSON.stringify(value));
};

let store: ScreenReadStore;
let reader: ReturnType<typeof installScreenReader>;
const served: string[] = [];
async function open(journal: JournalMode = 'DELETE') {
  store = await openScreenReadStore(journal);
  reader = installScreenReader(store);
  served.length = 0;
  observeScreenReads(by => served.push(by));
}
afterEach(async () => {
  observeScreenReads(undefined);
  reader?.uninstall();
  await sleep(0);
  await store?.f.close();
});

const read = (name: string) =>
  screenReads.find(screen => screen.name === name)!.read(store);
const sessionIds = async () =>
  (await store.conversation.listSessions()).items.map(item => item.id);

async function time<T>(run: () => Promise<T>) {
  const start = now();
  const value = await run();
  return { value, ms: now() - start, end: now() };
}

describe.each<JournalMode>(['DELETE', 'WAL'])('journal %s', journal => {
  // Criteria 1 and 2: no listed read waits for a held 200-row page.
  test('screen reads do not wait for a held HealthKit page', async () => {
    await open(journal);
    const result: Record<string, unknown> = {};
    for (const screen of screenReads) {
      const idle: number[] = [];
      const expected = await screen.read(store);
      for (let i = 0; i < rounds; i++)
        idle.push((await time(() => screen.read(store))).ms);
      const during: number[] = [];
      let waitedForCommit = 0;
      for (let i = 0; i < rounds; i++) {
        const page = holdWorkoutPage(store, holdMs);
        await page.held;
        served.length = 0;
        let timed: Awaited<ReturnType<typeof time<number>>>;
        try {
          timed = await time(() => screen.read(store));
        } finally {
          await page.done;
        }
        const { value, ms, end } = timed;
        // Every connection that answered this screen was the reader.
        expect({ screen: screen.name, served: [...new Set(served)] }).toEqual({
          screen: screen.name,
          served: ['reader'],
        });
        expect(value).toBe(expected);
        during.push(ms);
        const committedAt = page.committedAt();
        if (committedAt !== undefined && end >= committedAt) waitedForCommit++;
      }
      expect(waitedForCommit).toBe(0);
      result[screen.name] = {
        items: expected,
        idleMedianMs: round(median(idle)),
        duringHeldPageMedianMs: round(median(during)),
        ratio: round(median(during) / Math.max(0.01, median(idle))),
        readsFinishedAfterCommit: `${waitedForCommit}/${rounds}`,
      };
    }
    // One reader for every screen and read; it stays open.
    expect(reader.counts).toEqual({ opened: 1, closed: 0, open: 1 });
    report({
      issue: 4065,
      kind: 'screen-reader',
      journal,
      rounds,
      holdMs,
      result,
    });
  }, 120_000);

  // Criterion 8: reads running all the time never fail or slow a commit.
  test('writes commit while screen reads run continuously', async () => {
    await open(journal);
    const measure = async () => {
      const pages: number[] = [];
      const turns: number[] = [];
      for (let i = 0; i < rounds; i++) {
        pages.push((await time(() => commitWorkoutPage(store))).ms);
        turns.push((await time(() => appendConversationTurn(store))).ms);
      }
      return { page: median(pages), turn: median(turns) };
    };
    const quiet = await measure();
    let reading = true;
    let reads = 0;
    const loop = (async () => {
      while (reading)
        for (const screen of screenReads) {
          await screen.read(store);
          reads++;
        }
    })();
    let busy: Awaited<ReturnType<typeof measure>>;
    try {
      busy = await measure();
    } finally {
      reading = false;
      await loop;
    }
    expect(reads).toBeGreaterThan(0);
    report({
      issue: 4065,
      kind: 'writes-with-reader',
      journal,
      rounds,
      quietPageMedianMs: round(quiet.page),
      quietTurnMedianMs: round(quiet.turn),
      readingPageMedianMs: round(busy.page),
      readingTurnMedianMs: round(busy.turn),
      concurrentReads: reads,
    });
  }, 120_000);
});

describe('committed state', () => {
  // Criterion 3: an open writer transaction is invisible until it commits.
  test('uncommitted deletion and insert are never visible', async () => {
    await open();
    const before = await sessionIds();
    let release!: () => void;
    const gate = new Promise<void>(resolve => (release = resolve));
    let entered!: () => void;
    const inside = new Promise<void>(resolve => (entered = resolve));
    const write = store.database.transaction(async tx => {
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
    served.length = 0;
    expect(await sessionIds()).toEqual(before);
    expect(served).toEqual(['reader']);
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
  test('a commit during a multi-statement read is retried, never mixed', async () => {
    await open();
    let committed = false;
    const counts = await readCommittedScreen(store.database, async db => {
      const first = await db.execute(
        'SELECT count(*) AS n FROM conversation_artifact_sessions WHERE hidden = 0',
      );
      if (!committed) {
        committed = true;
        await store.database.execute(
          "UPDATE conversation_artifact_sessions SET hidden = 1 WHERE id = 'synthetic-session-5'",
        );
      }
      const second = await db.execute(
        'SELECT count(*) AS n FROM conversation_artifact_sessions WHERE hidden = 0',
      );
      return [first.rows[0]!.n, second.rows[0]!.n];
    });
    expect(counts[0]).toBe(counts[1]);
    expect(served).toEqual(['reader']);
  });
});

// Criterion 4: the next read after a returned save or deletion reflects it.
test('reads after a save or deletion reflect it on every screen', async () => {
  await open();
  const sessions = await read('historyList');
  await store.conversation.hideSession('synthetic-session-1', 0);
  expect(await read('historyList')).toBe(sessions - 1);
  expect(await sessionIds()).not.toContain('synthetic-session-1');

  const recentIds = async () =>
    (await readCommittedRecentSourcePage(store.database)).map(row => row.id);
  expect(await recentIds()).not.toContain('synthetic-source-new');
  await store.repository.put('source_record', {
    id: 'synthetic-source-new',
    sourceKind: 'medical_document',
    ingestedAt: '2026-12-02T00:00:00.000Z',
    title: 'Synthetic new document',
    provenance: { origin: 'imported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
  });
  expect(await recentIds()).toContain('synthetic-source-new');

  const memories = await read('savedMemories');
  await new SqlCipherAgentMemoryStorage(store.database).append({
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
    store.database,
    { ...mealWith('synthetic-meal-new', photos), menuItems: [food()] },
    photos,
  );
  expect(await read('dietDay')).toBe(meals + 1);
  expect(served).not.toContain('writer');
});

// Criterion 5: the reader cannot write; the write never reaches its file.
test('a write through the reader is refused before it reaches SQLite', async () => {
  await open();
  const reached: string[] = [];
  await expect(
    readCommittedScreen(store.database, async db => {
      reached.push('projection');
      await db.execute(
        "UPDATE conversation_artifact_sessions SET hidden = 1 WHERE id = 'x'",
      );
    }),
  ).resolves.toBeUndefined();
  // Refused on the reader, then answered by the writer exactly as on main.
  expect(served).toEqual(['writer']);
  expect(reached).toEqual(['projection', 'projection']);
  expect(reader.counts.closed).toBe(1);
});

// Criterion 6: clear, restore and backup run with the reader closed.
test('suspended work closes the reader and no read reopens it', async () => {
  await open();
  await read('historyList');
  expect(reader.counts.open).toBe(1);
  await suspendScreenReads(async () => {
    expect(reader.counts.open).toBe(0);
    served.length = 0;
    await read('historyList');
    expect(served).toEqual(['writer']);
    expect(reader.counts.opened).toBe(1);
  });
  served.length = 0;
  await read('historyList');
  expect(served).toEqual(['reader']);
  expect(reader.counts).toEqual({ opened: 2, closed: 1, open: 1 });
});

test('a retired writer never gets a reader', async () => {
  await open();
  await read('historyList');
  reader.retireWriter();
  served.length = 0;
  await read('dietDay');
  expect(served).toEqual(['writer']);
  expect(reader.counts.opened).toBe(1);
});

// Criterion 7: a failed reader gives the writer's answer, never an empty list.
test('a reader that cannot open falls back to the writer with the same rows', async () => {
  store = await openScreenReadStore('DELETE');
  const expected = await read('recentRecords');
  reader = installScreenReader(store, { failOpen: () => true });
  served.length = 0;
  observeScreenReads(by => served.push(by));
  expect(await read('recentRecords')).toBe(expected);
  expect(expected).toBeGreaterThan(0);
  expect(served).toEqual(['writer']);
});
