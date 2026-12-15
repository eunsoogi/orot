import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { readDailyReportSnapshot } from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import {
  dailyReadAt,
  dailyReadPolicy,
  projectDailyRead,
} from '../dailyReportReadPolicy';
import { prepareReportDatabase } from '../testSupport/dailyReportFailureStageFixtures';

const calendar = createDailyReportCalendarWindow({
  localDate: '2035-01-01',
  timeZone: 'UTC',
  requestedAt: '2035-01-01T12:00:00Z',
});

test('a Daily scope cannot inherit the conversation registry or a reviewed memory grant', () => {
  expect(Object.keys(dailyReadPolicy).sort()).toEqual(
    Object.values(appDataReads).sort(),
  );
  expect(
    Object.entries(dailyReadPolicy)
      .filter(([, rule]) => rule.startsWith('requires-'))
      .map(([name]) => name),
  ).toEqual([
    appDataReads.memory,
    appDataReads.generated,
    appDataReads.conversation,
    appDataReads.research,
    appDataReads.personalSource,
    appDataReads.memorySource,
  ]);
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
    const full = await projectDailyRead(read, snapshot, groups, data, signal);
    if (!full || !('text' in full))
      throw new Error('Missing observation text.');
    expect(full.text.length).toBeGreaterThan(0);
    expect(
      await projectDailyRead(read, snapshot, groups, data, signal, full.text),
    ).toEqual({
      index: 0,
      kind: 'health_observation',
      sourceCount: 1,
      matchesInitialFact: true,
    });
    expect(
      await projectDailyRead(read, snapshot, groups, data, signal, 'different'),
    ).toEqual(full);
    expect(findIdentifiers).toHaveBeenCalledTimes(3);
  } finally {
    db.close();
  }
});
