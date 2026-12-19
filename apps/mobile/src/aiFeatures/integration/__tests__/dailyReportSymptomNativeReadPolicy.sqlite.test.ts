import { SymptomEntrySchema } from '@orot/domain';
import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createRecordRepository } from '@orot/storage';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { readDailyReportSnapshot } from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { dailyReadAt, projectDailyRead } from '../dailyReportReadPolicy';
import { dailySnapshotReadSession } from '../dailyReportReadContinuation';
import { dailyReportProviderProjection } from '../dailyReportProjection';
import { dailyReportSensorFacts } from '../dailyReportSensorFacts';

const calendar = createDailyReportCalendarWindow({
  localDate: '2035-01-01',
  timeZone: 'UTC',
  requestedAt: '2035-01-01T12:00:00Z',
});

test('only a verbatim symptom can omit a duplicate personal read', async () => {
  if (calendar.status !== 'ready') throw new Error('Missing calendar.');
  const db = openSqliteTestDatabase(':memory:');
  try {
    await prepareBorrowedDatabase(db.database);
    const repository = createRecordRepository(db.database);
    const { context: day } = calendar;
    const id = 'synthetic-daily-symptom';
    const fact = SymptomEntrySchema.parse({
      id,
      description: 'Synthetic symptom, not a patient record.',
      effectiveAt: '2035-01-01T04:00:00Z',
      recordedAt: '2035-01-01T04:15:00Z',
      ingestedAt: '2035-01-01T04:15:00Z',
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
      status: 'active',
      severity: 3,
    });
    const scope = { sourceIds: [id] };
    const data = createLocalEvidenceData(db.database);
    const signal = new AbortController().signal;
    const sample = async (description: string) => {
      await repository.put('symptom_entry', { ...fact, description });
      const snapshot = await readDailyReportSnapshot(db.database, day, scope);
      const { facts, sourceIndexes } = dailyReportSensorFacts(
        snapshot.values,
        snapshot.sourceSnapshot.records,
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
        data,
        signal,
        initial.text,
      );
      const session = dailySnapshotReadSession(
        snapshot,
        sourceIndexes,
        day,
        initial.verbatim ? [0] : [],
      );
      return { snapshot, session, result };
    };
    const original = await sample(fact.description);
    expect(original.result).toEqual({
      index: 0,
      kind: 'symptom_entry',
      sourceCount: 1,
      matchesInitialFact: true,
    });
    expect(original.session.available.has(appDataReads.personal)).toBe(false);
    expect(original.session.admitted.get(0)?.name).toBe(appDataReads.personal);
    expect(original.session.matches(original.snapshot)).toBe(true);

    const changed = await sample(fact.description + ' ' + id);
    expect(changed.session.available.get(appDataReads.personal)).toEqual([0]);
    expect(changed.result).toEqual({
      index: 0,
      kind: 'symptom_entry',
      sourceCount: 1,
      text: expect.stringContaining('[local identifier withheld]'),
    });
    expect(original.session.matches(changed.snapshot)).toBe(false);
  } finally {
    db.close();
  }
});
