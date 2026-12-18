import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { composeDailyReportFocus } from '../dailyReportFocus';
import {
  calendarFixture,
  calendarReportService,
  calendarTestObservation,
  calendarTestRequest,
} from '../testSupport/dailyReportCalendarTestFixture';
import { dailyReportGuidanceDays } from '../testSupport/dailyReportGuidanceDays';

test('a mixed day keeps two grounded primary actions after a SQLite reopen', async () => {
  const calendar = calendarFixture();
  calendar.revoke();
  await withReopenableDatabase(async connection => {
    const records = createRecordRepository(connection.database);
    const { effectiveAt, ingestedAt, provenance, reviewState } =
      calendarTestObservation;
    await records.put('symptom_entry', {
      id: 'synthetic-active-symptom',
      status: 'active',
      description: '합성 증상',
      effectiveAt,
      recordedAt: effectiveAt,
      ingestedAt,
      provenance,
      reviewState,
    });
    // Reuse the mixed-day readings and skipped dose without the weight trend.
    for (const record of dailyReportGuidanceDays.mixed!.filter(
      item => item.id.startsWith('pulse-') || item.id === 'missed-dose',
    )) {
      if ('eventKind' in record) await records.put('dose_event', record);
      else await records.put('health_observation', record);
    }

    const { run } = calendarReportService(connection.database, calendar);
    const completed = await run(calendarTestRequest());
    if (completed.status !== 'completed') throw new Error(completed.status);
    connection.reopen();
    const storage = createDailyReportStorage(
      connection.database,
      calendar.read,
    );
    const saved = await storage.lookup(completed.context.identity);
    if (saved.status !== 'saved') throw new Error(saved.status);

    expect(saved.report.supportedContext).toEqual(
      completed.report.supportedContext,
    );
    const claims = saved.report.supportedContext;
    expect(claims.filter(claim => claim.focus === 'follow_up')).toEqual([
      expect.objectContaining({
        section: 'actions',
        sourceReferences: [
          { source: 'symptom_entry', recordId: 'synthetic-active-symptom' },
        ],
      }),
      expect.objectContaining({
        text: expect.stringContaining('복용 여부를 기록'),
        sourceReferences: [{ source: 'dose_event', recordId: 'missed-dose' }],
      }),
    ]);
    // The action bound is not an evidence filter: the conflict still retains
    // both of the admitted source records and is not treated as a trend.
    expect(claims).toContainEqual(
      expect.objectContaining({
        text: expect.stringMatching(/서로 다른 값 또는 단위|값이 서로 달라/),
        sourceReferences: expect.arrayContaining([
          { source: 'health_observation', recordId: 'pulse-low' },
          { source: 'health_observation', recordId: 'pulse-high' },
        ]),
      }),
    );
  });
});

test('the next action cap does not hide the first reviewed priority signal', () => {
  const urgentSource = { source: 'health_observation', recordId: 'urgent' };
  const reviewedSource = { source: 'symptom_entry', recordId: 'symptom' };
  const doseSource = { source: 'dose_event', recordId: 'dose' };
  const comparisonSource = { source: 'health_observation', recordId: 'weight' };
  const priority = {
    text: '먼저 볼 합성 신호',
    sourceReferences: [urgentSource],
  };
  const claims = composeDailyReportFocus({
    priority: [priority],
    candidates: [
      {
        text: '검토한 후속 행동',
        role: 'follow_up',
        sourceReferences: [reviewedSource],
      },
      {
        text: '합성 복약 예외',
        role: 'exception',
        followUpText: '합성 복약 후속 행동',
        sourceReferences: [doseSource],
      },
    ],
    comparisons: [
      {
        text: '합성 비교 상세',
        followUpText: '합성 비교 재측정',
        sourceReferences: [comparisonSource],
      },
    ],
  });

  expect(claims[0]).toEqual({ ...priority, focus: 'takeaway' });
  expect(claims).toContainEqual({
    focus: 'change',
    text: '합성 비교 상세',
    sourceReferences: [comparisonSource],
  });
  expect(claims.filter(claim => claim.focus === 'follow_up')).toEqual([
    {
      focus: 'follow_up',
      text: '검토한 후속 행동',
      sourceReferences: [reviewedSource],
    },
    {
      focus: 'follow_up',
      text: '합성 복약 후속 행동',
      sourceReferences: [doseSource],
    },
  ]);
});
