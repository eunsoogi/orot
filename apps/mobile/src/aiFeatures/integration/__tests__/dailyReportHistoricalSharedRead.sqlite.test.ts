import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createRecordRepository } from '@orot/storage';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { readDailyReportSnapshot } from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { dailyReadAt } from '../dailyReportReadPolicy';
import { executeDailyScopedRead } from '../dailyReportSharedReadExecution';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';

const calendar = createDailyReportCalendarWindow({
  localDate: '2035-01-01',
  timeZone: 'UTC',
  requestedAt: '2035-01-01T12:00:00Z',
});

test('same-day shared reads keep historical measurement receipts out of the tool result', async () => {
  if (calendar.status !== 'ready') throw new Error('Missing calendar.');
  const db = openSqliteTestDatabase(':memory:');
  try {
    await prepareBorrowedDatabase(db.database);
    const repository = createRecordRepository(db.database);
    const today = {
      ...reportObservation,
      concept: 'body_mass',
      value: { kind: 'quantity' as const, amount: 70, unit: 'kg' },
    };
    const before = '2034-12-28T01:00:00Z';
    const prior = {
      ...today,
      id: 'synthetic-history-source',
      effectiveAt: before,
      recordedAt: before,
      ingestedAt: before,
      value: { ...today.value, amount: 65 },
    };
    await repository.put('health_observation', today);
    await repository.put('health_observation', prior);
    const { context: day } = calendar;
    const fresh = await readDailyReportSnapshot(db.database, day, {});
    expect(fresh.values.map(item => item.record.id)).toEqual([today.id]);
    expect(fresh.baselineValues?.map(item => item.record.id)).toEqual([
      prior.id,
    ]);
    const receipts = fresh.sourceSnapshot.records.map(item => item.recordId);
    expect(receipts).toEqual([today.id, prior.id]);
    const groups = [[0]];
    const read = dailyReadAt(fresh, groups, day, 0);
    if (!read) throw new Error('Missing admitted daily observation.');
    const result = await executeDailyScopedRead(
      {
        day,
        fresh,
        groups,
        admitted: new Map([[0, read]]),
        ordinals: new Map([[0, 0]]),
        facts: [{ role: 'evidence', text: '' }],
        data: createLocalEvidenceData(db.database),
        signal: new AbortController().signal,
      },
      appDataReads.health,
      {},
    );
    expect(result.reads).toEqual([read]);
    expect(result.result).toEqual({
      items: [
        expect.objectContaining({
          index: 0,
          kind: 'health_observation',
          sourceCount: 1,
          text: expect.stringContaining('70'),
        }),
      ],
    });
    expect(JSON.stringify(result.result)).not.toContain('65');
    expect(fresh.sourceSnapshot.records.map(item => item.recordId)).toEqual(
      receipts,
    );
  } finally {
    db.close();
  }
});
