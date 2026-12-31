import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createRecordRepository } from '@orot/storage';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { readDailyReportSnapshot } from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import {
  dailyReadAt,
  dailyReadPolicy,
  hasCompleteDailyObservationProjection,
  projectDailyRead,
} from '../dailyReportReadPolicy';
import {
  prepareReportDatabase,
  reportObservation,
} from '../testSupport/dailyReportFailureStageFixtures';
import { dailySnapshotReadSession } from '../dailyReportReadContinuation';
import { dailyReportProviderProjection } from '../dailyReportProjection';
import { dailyReportSensorFacts } from '../dailyReportSensorFacts';

const calendar = createDailyReportCalendarWindow({
  localDate: '2035-01-01',
  timeZone: 'UTC',
  requestedAt: '2035-01-01T12:00:00Z',
});

test('every shared app-data read has an explicit Daily decision with zero requires- placeholders', () => {
  expect(Object.keys(dailyReadPolicy).sort()).toEqual(
    Object.values(appDataReads).sort(),
  );
  expect(
    Object.entries(dailyReadPolicy)
      .filter(([, rule]) => rule.startsWith('requires-'))
      .map(([name]) => name),
  ).toEqual([]);
});

test.each([
  'empty',
  'wrong-source',
  'wrong-owner-row',
  'wrong-revision',
  'prior-day',
  'late-ingestion',
  'repeated-member',
  'missing-member',
] as const)('Daily withholds a read with %s', async mode => {
  if (calendar.status !== 'ready') throw new Error('Missing calendar.');
  const db = openSqliteTestDatabase(':memory:');
  try {
    if (mode === 'empty') await prepareBorrowedDatabase(db.database);
    else await prepareReportDatabase(db.database);
    const day = calendar.context;
    const snapshot = await readDailyReportSnapshot(db.database, day, {});
    const read = (members = [0]) => dailyReadAt(snapshot, [members], day, 0);
    if (mode === 'empty') {
      expect(snapshot.values).toEqual([]);
      expect(read()).toBeUndefined();
      return;
    }
    expect(read()?.name).toBe(appDataReads.health);
    const rows = snapshot.sourceSnapshot.records;
    const receipt = rows[0]!;
    const lineage = snapshot.lineage;
    if (mode === 'wrong-source')
      rows[0] = { ...receipt, source: 'reviewed_memory' };
    if (mode === 'wrong-owner-row')
      lineage[0] = { ...lineage[0]!, localId: 'other' };
    if (mode === 'wrong-revision')
      lineage[0] = { ...lineage[0]!, revision: 'other' };
    if (mode === 'prior-day')
      rows[0] = {
        ...receipt,
        occurrence: { startInclusive: '2034-12-31T23:59:59Z' },
      };
    if (mode === 'late-ingestion')
      rows[0] = { ...receipt, ingestedAt: '2035-01-01T12:01:00Z' };
    expect(
      read(
        mode === 'repeated-member'
          ? [0, 0]
          : mode === 'missing-member'
            ? [0, 99]
            : [0],
      ),
    ).toBeUndefined();
  } finally {
    db.close();
  }
});

test('re-proves the exact indexed fact without replaying identical redacted text', async () => {
  if (calendar.status !== 'ready') throw new Error('Missing calendar.');
  const db = openSqliteTestDatabase(':memory:');
  try {
    await prepareReportDatabase(db.database);
    const { context: day } = calendar;
    const snapshot = await readDailyReportSnapshot(db.database, day, {});
    const groups = [[0]];
    const read = dailyReadAt(snapshot, groups, day, 0);
    if (!read) throw new Error('Missing synthetic observation.');
    const signal = new AbortController().signal;
    const findIdentifiers = jest.fn(async () => []);
    const data = { findIdentifiers };
    const full = await projectDailyRead(
      read,
      snapshot,
      groups,
      day,
      data,
      signal,
    );
    if (!full || !('text' in full))
      throw new Error('Missing observation text.');
    expect(full.text.length).toBeGreaterThan(0);
    expect(
      await projectDailyRead(
        read,
        snapshot,
        groups,
        day,
        data,
        signal,
        full.text,
      ),
    ).toEqual({
      index: 0,
      kind: 'health_observation',
      sourceCount: 1,
      matchesInitialFact: true,
    });
    expect(
      await projectDailyRead(
        read,
        snapshot,
        groups,
        day,
        data,
        signal,
        'different',
      ),
    ).toEqual(full);
    expect(findIdentifiers).toHaveBeenCalledTimes(3);
  } finally {
    db.close();
  }
});

test.each(['verbatim', 'redacted', 'alias-collision'] as const)(
  'uses an app proof only for the already identical Daily observation (%s)',
  async mode => {
    if (calendar.status !== 'ready') throw new Error('Missing calendar.');
    const db = openSqliteTestDatabase(':memory:');
    try {
      await prepareReportDatabase(db.database);
      const repository = createRecordRepository(db.database);
      if (mode === 'redacted') {
        // A real local identifier can occur even in the typed concept string.
        // It is outside the scoped result, but is still redacted before dispatch.
        await repository.put('health_observation', {
          ...reportObservation,
          id: reportObservation.concept,
        });
      }
      if (mode === 'alias-collision')
        await repository.put('health_observation', {
          ...reportObservation,
          id: 'local-id-1',
          concept: 'local-id-1',
        });
      const day = calendar.context;
      const scope = {
        sourceIds: [
          mode === 'alias-collision' ? 'local-id-1' : reportObservation.id,
        ],
      };
      const read = () => readDailyReportSnapshot(db.database, day, scope);
      const base = await read();
      const { facts, sourceIndexes } = dailyReportSensorFacts(
        base.values,
        base.sourceSnapshot.records,
        day.identity.timeZone,
      );
      const [fact] = await dailyReportProviderProjection(
        createLocalEvidenceData(db.database),
        base.values,
        [facts[0]!],
        new AbortController().signal,
        undefined,
        true,
      );
      expect(fact?.verbatim).toBe(mode === 'verbatim');
      const proved =
        fact &&
        hasCompleteDailyObservationProjection(
          fact,
          sourceIndexes[0]!.length,
          facts[0]?.sensorSummary?.sampleCount,
        );
      const session = dailySnapshotReadSession(
        base,
        sourceIndexes,
        day,
        proved ? [0] : [],
      );
      expect(session.available.get(appDataReads.health)).toEqual(
        mode === 'verbatim' ? undefined : [0],
      );
      // The canonical read stays bound for already authorized links. The
      // consultative proof is not replayed across source revisions.
      expect(session.admitted.get(0)?.name).toBe(appDataReads.health);
      expect(session.matches(base)).toBe(true);
      if (proved) {
        await repository.put('health_observation', {
          ...reportObservation,
          value: { kind: 'quantity', amount: 77, unit: 'count/min' },
        });
        expect(session.matches(await read())).toBe(false);
      }
    } finally {
      db.close();
    }
  },
);
