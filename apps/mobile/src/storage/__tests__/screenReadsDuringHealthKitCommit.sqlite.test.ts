import { readMealDay } from '@orot/storage';
import { readonlyOpen } from '../../routes/overview/testSupport/overviewReadOnlySnapshotFixture';
import { readSavedLocalMemoryDatabase } from '../../memory/savedLocalMemories';
import { readCommittedRecentSourcePage } from '../committedRecentSourcePage';
import { listConversationArtifactPage } from '../conversationArtifactPages';
import { listConversationSessionPage } from '../conversationSessionPages';
import {
  openedSessionId,
  openScreenReadStore,
  screenReads,
  type JournalMode,
  type ScreenReadStore,
} from '../testSupport/screenReadsDuringHealthKitCommit';
import {
  appendConversationTurn,
  commitWorkoutPage,
  holdWorkoutPage,
  median,
  now,
  round,
} from '../testSupport/screenReadWorkload';

jest.mock('@op-engineering/op-sqlite', () => ({}));

declare const console: { log(...values: unknown[]): void };

declare const process: { env: Record<string, string | undefined> };
const rounds = Number(process.env.OROT_4065_ROUNDS ?? 3);
const holdMs = Number(process.env.OROT_4065_HOLD_MS ?? 200);
const report = (value: unknown) => {
  if (process.env.OROT_DB_CONTENTION_REPORT) console.log(JSON.stringify(value));
};

async function time<T>(run: () => Promise<T>) {
  const start = now();
  const value = await run();
  const end = now();
  return { value, ms: end - start, end };
}

/** #4065 baseline: each listed screen read on the shared writer connection,
 * idle and while a 200-workout HealthKit page is held open. */
async function measureSharedConnection(journal: JournalMode) {
  const store = await openScreenReadStore(journal);
  try {
    const result: Record<string, unknown> = {};
    for (const screen of screenReads) {
      const idle: number[] = [];
      let expected: number | undefined;
      for (let i = 0; i < rounds; i++) {
        const { value, ms } = await time(() => screen.read(store));
        expected ??= value;
        expect(value).toBe(expected);
        idle.push(ms);
      }
      const during: number[] = [];
      const afterCommit: number[] = [];
      let waitedForCommit = 0;
      for (let i = 0; i < rounds; i++) {
        const page = holdWorkoutPage(store, holdMs);
        await page.held;
        const { value, ms, end } = await time(() => screen.read(store));
        await page.done;
        expect(value).toBe(expected);
        during.push(ms);
        const committedAt = page.committedAt();
        if (committedAt !== undefined && end >= committedAt) {
          waitedForCommit++;
          afterCommit.push(end - committedAt);
        }
      }
      result[screen.name] = {
        items: expected,
        idleMedianMs: round(median(idle)),
        duringHeldPageMedianMs: round(median(during)),
        ratio: round(median(during) / Math.max(0.01, median(idle))),
        readsFinishedAfterCommit: `${waitedForCommit}/${rounds}`,
        afterCommitMedianMs: afterCommit.length
          ? round(median(afterCommit))
          : 0,
      };
    }
    const pageWrites: number[] = [];
    const turnWrites: number[] = [];
    for (let i = 0; i < rounds; i++) {
      pageWrites.push((await time(() => commitWorkoutPage(store))).ms);
      turnWrites.push((await time(() => appendConversationTurn(store))).ms);
    }
    result.writes = {
      healthKitPage200MedianMs: round(median(pageWrites)),
      conversationTurnMedianMs: round(median(turnWrites)),
    };
    return result;
  } finally {
    await store.f.close();
  }
}

/** Prototype only (design input): the same SQL readers on one separate
 * read-only connection that stays open across reads. */
function prototypeReads(reader: ReturnType<typeof readonlyOpen>) {
  const db = reader as never;
  return [
    {
      name: 'historyList',
      read: async () =>
        (await listConversationSessionPage(db, undefined, 50)).items.length,
    },
    {
      name: 'openSession',
      read: async () =>
        (
          await listConversationArtifactPage(
            db,
            openedSessionId,
            undefined,
            50,
            'conversation',
          )
        ).items.length,
    },
    {
      name: 'recentRecords',
      read: async () =>
        (
          await readCommittedRecentSourcePage(
            db,
            undefined,
            new AbortController().signal,
          )
        ).length,
    },
    {
      name: 'savedMemories',
      read: async () =>
        (await readSavedLocalMemoryDatabase(db, () => true)).length,
    },
    {
      name: 'dietDay',
      read: async () =>
        (await readMealDay(db, '2026-12-07', '2026-12-01', '2026-12-07')).meals
          .length,
    },
  ];
}

async function measureSeparateReader(journal: JournalMode) {
  const store: ScreenReadStore = await openScreenReadStore(journal);
  const reader = readonlyOpen(store.f.filename, () => {});
  try {
    const result: Record<string, unknown> = {};
    for (const screen of prototypeReads(reader)) {
      const idle: number[] = [];
      const during: number[] = [];
      let error: string | undefined;
      let waitedForCommit = 0;
      try {
        for (let i = 0; i < rounds; i++)
          idle.push((await time(screen.read)).ms);
        for (let i = 0; i < rounds; i++) {
          const page = holdWorkoutPage(store, holdMs);
          await page.held;
          try {
            const { ms, end } = await time(screen.read);
            during.push(ms);
            const committedAt = page.committedAt();
            if (committedAt !== undefined && end >= committedAt)
              waitedForCommit++;
          } finally {
            await page.done;
          }
        }
      } catch (failure) {
        error = String((failure as Error).message ?? failure).slice(0, 160);
      }
      result[screen.name] = error
        ? { error }
        : {
            idleMedianMs: round(median(idle)),
            duringHeldPageMedianMs: round(median(during)),
            readsFinishedAfterCommit: `${waitedForCommit}/${rounds}`,
          };
    }
    return result;
  } finally {
    reader.close?.();
    await store.f.close();
  }
}

describe.each<JournalMode>(['DELETE', 'WAL'])('journal %s', journal => {
  test('shared writer connection (production baseline)', async () => {
    report({
      issue: 4065,
      kind: 'shared-baseline',
      journal,
      rounds,
      holdMs,
      result: await measureSharedConnection(journal),
    });
  }, 120_000);

  test('separate read-only connection (prototype)', async () => {
    report({
      issue: 4065,
      kind: 'separate-reader-prototype',
      journal,
      rounds,
      holdMs,
      result: await measureSeparateReader(journal),
    });
  }, 120_000);
});
