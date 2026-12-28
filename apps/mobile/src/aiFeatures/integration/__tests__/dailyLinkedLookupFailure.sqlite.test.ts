import { createRecordRepository } from '@orot/storage';
import { appDataReads as r } from '../../../conversationTools/appDataReads';
import { readDailyReportSnapshot } from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { dailyReadAt } from '../dailyReportReadPolicy';
import { dailyLinkSession } from '../dailyLinkSession';
import { readDailyLink } from '../dailyLinkedSource';
import {
  prepareLinkedRows,
  seedDailyLinkedRows,
} from '../testSupport/dailyLinkedRows';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';

test('a generic SQL failure after one successful link leaves the whole lookup undisclosed', async () => {
  const { database, hooks, close } = openFinalSaveSqlite(true);
  try {
    await prepareLinkedRows(database);
    const other = {
      ...reportObservation,
      id: 'synthetic-other-sql-source',
      effectiveAt: '2035-01-01T02:00:00Z',
      recordedAt: '2035-01-01T02:00:00Z',
      ingestedAt: '2035-01-01T02:00:00Z',
    };
    await createRecordRepository(database).put('health_observation', other);
    await seedDailyLinkedRows(database, other, 2);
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
    const groups = positions.map(position => [position]);
    const reads = new Map(
      groups.map((_, index) => {
        const row = dailyReadAt(snapshot, groups, day, index);
        if (!row || row.span) throw new Error('Missing exact anchor');
        return [index, row] as const;
      }),
    );
    const read = (index: number) =>
      readDailyLink(
        database,
        r.conversation,
        day,
        snapshot.lineage[positions[index]!]!,
        () => true,
      );
    const first = await read(0);
    expect(first).toMatchObject({ id: 'synthetic-answer' });
    expect(await read(1)).toMatchObject({ id: 'synthetic-answer-2' });
    const rows = async () =>
      (
        await database.execute(
          'SELECT * FROM conversation_artifacts ORDER BY id',
        )
      ).rows;
    const before = await rows();
    // Use the stock guarded SQLite transaction hook. Fail only the second
    // actual parent selector, after the first read transaction has committed.
    const selector = (sql: string) =>
      sql.startsWith(
        'SELECT s.id,s.result_json AS payload,s.created_at AS instant,s.session_id FROM conversation_artifacts s',
      );
    let selections = 0;
    let firstRows = 0;
    let committed = 0;
    hooks.beforeStatement = sql => {
      if (selector(sql) && ++selections === 2)
        throw new Error('Synthetic parent SELECT failed');
    };
    hooks.afterStatement = (sql, count) => {
      if (selector(sql)) firstRows += count;
    };
    hooks.beforeCommit = () => {
      committed++;
    };
    const session = dailyLinkSession(
      { database, ask: async () => true },
      day,
      snapshot,
      groups,
      reads,
    );
    const call = (
      name: string,
      args: { query: string } | { evidenceId: string },
    ) =>
      session.lookup(
        name,
        args,
        new AbortController().signal,
        () => true,
        async () => true,
      );
    const empty = {
      items: [],
      reason: 'no_matching_records_in_daily_report_window',
    };
    expect(await call(r.conversation, { query: 'linked' })).toEqual(empty);
    expect({ selections, firstRows, committed }).toEqual({
      selections: 2,
      firstRows: 1,
      committed: 1,
    });
    hooks.beforeStatement = undefined;
    hooks.afterStatement = undefined;
    hooks.beforeCommit = undefined;
    // The still-readable first row was never actually disclosed in the failed
    // lookup. A guessed evidence number cannot authorize its drill-down.
    expect(await read(0)).toEqual(first);
    expect(await call(r.personalSource, { evidenceId: 'e1' })).toEqual(empty);
    expect(await rows()).toEqual(before);
    session.close();
  } finally {
    close();
  }
});
