import { dailySymptomReadFixture as fact } from '../testSupport/dailySymptomReadFixture';
import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createRecordRepository } from '@orot/storage';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { readDailyReportSnapshot } from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { dailyReadAt, projectDailyRead } from '../dailyReportReadPolicy';
import { collectDailyReadOffers } from '../dailyReportReadContinuation';
import { dailyReportProviderProjection } from '../dailyReportProjection';
import { dailyReportSensorFacts } from '../dailyReportSensorFacts';

const calendar = createDailyReportCalendarWindow({
  localDate: '2035-01-01',
  timeZone: 'UTC',
  requestedAt: '2035-01-01T12:00:00Z',
});

test('only an unchanged symptom text is verbatim, and its personal read stays offered', async () => {
  if (calendar.status !== 'ready') throw new Error('Missing calendar.');
  const db = openSqliteTestDatabase(':memory:');
  try {
    await prepareBorrowedDatabase(db.database);
    const repository = createRecordRepository(db.database);
    const { context: day } = calendar;
    const { id } = fact;
    const scope = { sourceIds: [id] };
    const data = createLocalEvidenceData(db.database);
    const signal = new AbortController().signal;
    const sample = async (description: string) => {
      await repository.put('symptom_entry', { ...fact, description });
      const snapshot = await readDailyReportSnapshot(db.database, day, scope);
      const { facts, sourceIndexes } = dailyReportSensorFacts(
        snapshot.values,
        snapshot.sourceSnapshot.records,
        day.identity.timeZone,
      );
      const [initial] = await dailyReportProviderProjection(
        data,
        snapshot.values,
        facts,
        signal,
        undefined,
        true,
      );
      const read = dailyReadAt(snapshot, sourceIndexes, day, 0);
      if (!initial || !read) throw new Error('Missing synthetic symptom.');
      const result = await projectDailyRead(
        read,
        snapshot,
        sourceIndexes,
        day,
        data,
        signal,
        initial.text,
      );
      const offers = collectDailyReadOffers(snapshot, sourceIndexes, day);
      return { offers, result, verbatim: initial.verbatim };
    };
    const original = await sample(fact.description);
    expect(original.result).toEqual({
      index: 0,
      kind: 'symptom_entry',
      sourceCount: 1,
      matchesInitialFact: true,
    });
    expect(original.verbatim).toBe(true);
    expect(original.offers.admitted.get(0)?.name).toBe(appDataReads.personal);

    const changed = await sample(fact.description + ' ' + id);
    expect(changed.verbatim).toBeFalsy();
    expect(changed.offers.available.get(appDataReads.personal)).toEqual([0]);
    expect(changed.result).toEqual({
      index: 0,
      kind: 'symptom_entry',
      sourceCount: 1,
      text: expect.stringContaining('[local identifier withheld]'),
    });
  } finally {
    db.close();
  }
});
