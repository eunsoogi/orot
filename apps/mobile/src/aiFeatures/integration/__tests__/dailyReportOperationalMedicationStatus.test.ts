import { AppointmentSchema } from '@orot/domain';
import { mapDoseEvent } from '../../../healthkit/medications/doseEventMapper';
import type { HealthKitSampleSnapshot } from '../../../healthkit/types';
import { t } from '../../../i18n';
import { dailyReportActionCandidates } from '../dailyReportActions';
import { composeDailyReportFocus } from '../dailyReportFocus';

const at = '2035-01-01T10:00:00.000Z';
const dose = (status: NonNullable<HealthKitSampleSnapshot['doseStatusName']>) =>
  mapDoseEvent(
    {
      id: 'synthetic-' + status,
      typeIdentifier: 'HKMedicationDoseEventTypeIdentifierMedicationDoseEvent',
      startDate: at,
      endDate: at,
      sourceIdentifier: 'synthetic-health',
      sourceName: 'Synthetic Health',
      medicationConceptIdentifier: 'synthetic-medication',
      doseStatusName: status,
    },
    at,
  );

test('medication reminders never become Daily exceptions or dose follow-ups', () => {
  const records = [
    dose('notificationNotSent'),
    dose('snoozed'),
    dose('skipped'),
    dose('notLogged'),
    dose('taken'),
  ];
  const values = records.map(record => ({
    kind: 'dose_event' as const,
    record,
  }));
  const sources = records.map(record => ({
    source: 'dose_event' as const,
    recordId: record.id,
    occurrence: { startInclusive: at },
    ingestedAt: at,
    revision: 'synthetic-revision',
  }));
  expect(
    dailyReportActionCandidates(values.slice(0, 2), sources.slice(0, 2)),
  ).toEqual([]);
  const roles = dailyReportActionCandidates(values, sources);
  expect(roles.map(item => [item.role, item.sourceReferences])).toEqual([
    ['exception', [{ source: 'dose_event', recordId: records[2]!.id }]],
    ['routine', [{ source: 'dose_event', recordId: records[4]!.id }]],
    ['exception', [{ source: 'dose_event', recordId: records[3]!.id }]],
  ]);
  const lead = composeDailyReportFocus({
    priority: [],
    candidates: roles,
    comparisons: [],
  });
  expect(lead.map(item => item.focus)).toEqual(['takeaway', 'follow_up']);
  const [takeaway, followUp] = lead;
  expect(takeaway?.text).toBe(
    [
      t('dailyReport.context.doseMissedFocus'),
      t('dailyReport.context.doseUnknownFocus'),
    ].join(' '),
  );
  expect(followUp?.text).toBe(t('dailyReport.tomorrow.doseRecord'));
  expect(followUp?.sourceReferences).toEqual(takeaway?.sourceReferences);
  expect(takeaway?.sourceReferences.map(ref => ref.recordId)).toEqual([
    records[2]!.id,
    records[3]!.id,
  ]);
});

test.each([false, true])(
  'appointment medication context cites only explicit dose outcomes (%s)',
  hasOutcome => {
    const appointment = AppointmentSchema.parse({
      id: 'synthetic-appointment',
      effectiveAt: at,
      recordedAt: at,
      ingestedAt: at,
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
      status: 'scheduled',
    });
    const outcome = dose('skipped');
    const values = [
      { kind: 'appointment' as const, record: appointment },
      { kind: 'dose_event' as const, record: dose('notificationNotSent') },
      { kind: 'dose_event' as const, record: dose('snoozed') },
      ...(hasOutcome ? [{ kind: 'dose_event' as const, record: outcome }] : []),
    ];
    const sources = values.map(({ kind, record }) => ({
      source: kind,
      recordId: record.id,
      occurrence: { startInclusive: at },
      ingestedAt: at,
      revision: 'synthetic-revision',
    }));
    const claims = dailyReportActionCandidates(values, sources);
    const linked = claims.find(claim =>
      claim.sourceReferences.some(source => source.source === 'appointment'),
    );
    expect(linked).toMatchObject({
      text: t(
        hasOutcome
          ? 'dailyReport.context.visitMedication'
          : 'dailyReport.context.visitOnly',
      ),
      sourceReferences: [
        { source: 'appointment', recordId: appointment.id },
        ...(hasOutcome ? [{ source: 'dose_event', recordId: outcome.id }] : []),
      ],
    });
  },
);
