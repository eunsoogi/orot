import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { appDataReads as r } from '../../../conversationTools/appDataReads';
import { readDailyReportSnapshot } from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { quarantineMemory } from '../../../storage/agentMemoryParentQuarantine';
import { savedHealthPattern } from '../../../storage/testSupport/savedHealthPatternFixture';
import { dailyReadAt } from '../dailyReportReadPolicy';
import { dailyLinkSession } from '../dailyLinkSession';
import { readDailyLink } from '../dailyLinkedSource';
import { RetainedSourceInvalidError } from '../retainedSourceError';
import { seedDailyLinkedRows } from '../testSupport/dailyLinkedRows';
import {
  prepareReportDatabase,
  reportObservation,
} from '../testSupport/dailyReportFailureStageFixtures';

const empty = {
  items: [],
  reason: 'no_matching_records_in_daily_report_window',
};
const linkedAt = '2035-01-01T04:00:00.000Z';
const kinds = [r.conversation, r.memory, r.generated, r.research] as const;
type Kind = (typeof kinds)[number];

async function scenario(database: SqlDatabase, reverse: boolean) {
  await prepareReportDatabase(database);
  const other = {
    ...reportObservation,
    id: 'synthetic-other-link',
    effectiveAt: '2035-01-01T02:00:00Z',
    recordedAt: '2035-01-01T02:00:00Z',
    ingestedAt: '2035-01-01T02:00:00Z',
  };
  await createRecordRepository(database).put('health_observation', other);
  const first = await seedDailyLinkedRows(database, reportObservation, 1, true);
  const second = await seedDailyLinkedRows(database, other, 2, true);
  for (const [item, suffix] of [
    [first, ''],
    [second, '-2'],
  ] as const)
    await item.conversations.append({
      id: `pattern${suffix}`,
      sessionId: `synthetic-session${suffix}`,
      createdAt: '2035-01-01T05:00:00.000Z',
      providerId: 'synthetic',
      modelId: 'synthetic',
      status: 'complete',
      question: 'private comparison question',
      answer: 'private comparison answer',
      healthPattern: savedHealthPattern,
      sources: [item.direct],
      citations: [item.direct.reference],
    });
  const calendar = createDailyReportCalendarWindow({
    localDate: '2035-01-01',
    timeZone: 'UTC',
    requestedAt: '2035-01-01T12:00:00Z',
  });
  if (calendar.status !== 'ready') throw new Error('Missing calendar');
  const day = calendar.context;
  const snapshot = await readDailyReportSnapshot(database, day, {});
  const positions = [reportObservation.id, other.id].map(id =>
    snapshot.lineage.findIndex(item => item.localId === id),
  );
  expect(positions).not.toContain(-1);
  if (reverse) positions.reverse();
  const groups = positions.map(position => [position]);
  const reads = new Map(
    groups.map((_, index) => {
      const read = dailyReadAt(snapshot, groups, day, index);
      if (!read || read.span)
        throw new Error('Missing exact individual record');
      return [index, read] as const;
    }),
  );
  const start = (db = database) =>
    dailyLinkSession(
      { database: db, ask: async () => true },
      day,
      snapshot,
      groups,
      reads,
    );
  const call = (
    session: ReturnType<typeof start>,
    name: Parameters<ReturnType<typeof start>['lookup']>[0],
    evidenceId?: string,
  ) =>
    session.lookup(
      name,
      evidenceId ? { evidenceId } : { query: 'linked' },
      new AbortController().signal,
      () => true,
      async () => true,
    );
  const anchor = (index: number) => snapshot.lineage[positions[index]!]!;
  const badIndex = reverse ? 1 : 0;
  const goodIndex = reverse ? 0 : 1;
  const read = (kind: Kind, index: number) =>
    readDailyLink(database, kind, day, anchor(index), () => true);
  const refuse = async (kind: Kind, both = false) => {
    for (const [item, suffix] of both
      ? ([
          [first, ''],
          [second, '-2'],
        ] as const)
      : ([[first, '']] as const)) {
      if (kind === r.conversation)
        await database.execute(
          'INSERT INTO conversation_invalid_parents VALUES (?)',
          [`pattern${suffix}`],
        );
      else if (kind === r.memory) await quarantineMemory(database, item.memory);
      else if (kind === r.generated)
        await database.execute(
          'INSERT INTO conversation_invalid_summaries VALUES (?)',
          [`synthetic-summary${suffix}`],
        );
      else
        await database.execute(
          "UPDATE research_period_policy SET status='quarantined' WHERE artifact_id=?",
          [item.researchIds[0]!],
        );
    }
  };
  return { start, call, read, refuse, badIndex, goodIndex };
}

async function stored(database: SqlDatabase) {
  return Promise.all(
    [
      'conversation_artifacts',
      'agent_memory_records',
      'symptom_summary_runs',
      'research_artifacts',
      'conversation_invalid_parents',
      'conversation_invalid_summaries',
      'memory_parent_quarantine',
      'research_period_policy',
    ].map(
      async table =>
        (await database.execute(`SELECT * FROM ${table} ORDER BY 1`)).rows,
    ),
  );
}

const cases = kinds.flatMap(kind =>
  [false, true].map(reverse => ({ kind, reverse })),
);

test.each(cases)(
  'a refused $kind only excludes its own record (reverse=$reverse)',
  async ({ kind, reverse }) => {
    const { database, close } = openSqliteTestDatabase(':memory:');
    try {
      const f = await scenario(database, reverse);
      const bad = await f.read(kind, f.badIndex);
      const good = await f.read(kind, f.goodIndex);
      expect(bad).toBeDefined();
      expect(good).toBeDefined();
      if (kind === r.conversation) {
        expect(bad?.id).toBe('pattern');
        expect(good?.id).toBe('pattern-2');
      }
      await f.refuse(kind);
      if (kind === r.conversation || kind === r.memory)
        await expect(f.read(kind, f.badIndex)).rejects.toBeInstanceOf(
          RetainedSourceInvalidError,
        );
      else expect(await f.read(kind, f.badIndex)).toBeUndefined();
      expect(await f.read(kind, f.goodIndex)).toEqual(good);
      const before = await stored(database);
      const session = f.start();
      const evidence = kind === r.conversation || kind === r.generated;
      expect(await f.call(session, kind)).toEqual({
        items: [
          {
            index: f.goodIndex,
            linkedAt: good?.createdAt ?? linkedAt,
            via: 'o',
            ...(evidence ? { evidenceId: 'e1' } : {}),
          },
        ],
      });
      expect(await session.recheck()).toBe(true);
      expect(await f.call(session, kind)).toEqual(empty);
      // No second evidence number was issued, even when the refused row came first.
      expect(await f.call(session, r.personalSource, 'e2')).toEqual(empty);
      if (evidence)
        expect(await f.call(session, r.personalSource, 'e1')).toEqual({
          items: [
            { evidenceId: 'e1', index: f.goodIndex, verifiedParent: kind },
          ],
        });
      expect(await stored(database)).toEqual(before);
      session.close();
    } finally {
      close();
    }
  },
);

test.each(kinds)('all refused %s rows return no match', async kind => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    const f = await scenario(database, false);
    await f.refuse(kind, true);
    const before = await stored(database);
    const session = f.start();
    expect(await f.call(session, kind)).toEqual(empty);
    expect(await f.call(session, r.personalSource, 'e1')).toEqual(empty);
    expect(await stored(database)).toEqual(before);
    session.close();
  } finally {
    close();
  }
});

test('a previously returned link still refuses when its exact parent becomes marked', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    const f = await scenario(database, false);
    const session = f.start();
    expect(await f.call(session, r.conversation)).toEqual({
      items: [0, 1].map(index => ({
        evidenceId: `e${index + 1}`,
        index,
        linkedAt: '2035-01-01T05:00:00.000Z',
        via: 'o',
      })),
    });
    await f.refuse(r.conversation);
    const before = await stored(database);
    // The original disclosure check still fails the entire subsequent lookup.
    expect(await f.call(session, r.personalSource, 'e1')).toEqual(empty);
    await expect(session.recheck()).rejects.toBeInstanceOf(
      RetainedSourceInvalidError,
    );
    expect(await stored(database)).toEqual(before);
    session.close();
  } finally {
    close();
  }
});
