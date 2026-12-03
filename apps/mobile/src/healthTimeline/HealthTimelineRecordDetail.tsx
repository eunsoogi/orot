import { appointmentStartTime } from '../calendar/appointmentTime';
import { View } from 'react-native';
import { AppointmentFacts } from '../appointments/AppointmentFacts';
import { LegacySymptomFacts } from '../routes/LegacySymptomFacts';
import { HealthRecordsDetailRecordRow } from '../healthkit/HealthRecordsDetailRecordRow';
import { HealthRecordsMedicationRecordRow } from '../healthkit/HealthRecordsMedicationRecordRow';
import { formatDateTime, t } from '../i18n';
import { AppText } from '../layout/AppText';
import type { TimelineRecord } from './healthTimelineRecords';
import { timelineRecordSummary } from './healthTimelinePresentation';

/** Reuse the existing observation and imported dose detail surfaces for the exact source row. */
export function HealthTimelineRecordDetail({
  row,
}: {
  readonly row: TimelineRecord;
}) {
  if (row.kind === 'health_observation')
    return (
      <HealthRecordsDetailRecordRow
        index={0}
        row={{ kind: 'observation', observation: row.record }}
      />
    );
  if (row.kind === 'dose_event' && row.record.eventKind === 'observed')
    return (
      <HealthRecordsMedicationRecordRow
        index={0}
        row={{ doseEvent: row.record, medicationName: row.medicationName }}
      />
    );

  // Reuse source facts without mounting the original mutation controls.
  return (
    <View testID="health-timeline-source-facts">
      <AppText accessibilityRole="header">{timelineRecordSummary(row)}</AppText>
      {row.kind === 'symptom_entry' ? (
        <LegacySymptomFacts entry={row.record} />
      ) : null}
      {row.kind === 'encounter' ? (
        <>
          <AppText>{formatDateTime(new Date(row.record.effectiveAt))}</AppText>
          {row.record.summary ? <AppText>{row.record.summary}</AppText> : null}
        </>
      ) : null}
      {row.kind === 'appointment' ? (
        <AppointmentFacts
          appointment={row.record}
          startTime={appointmentStartTime(row.record)}
        />
      ) : null}
      {row.kind === 'dose_event' && row.record.eventKind !== 'observed' ? (
        <>
          <AppText>{formatDateTime(new Date(row.record.effectiveAt))}</AppText>
          <AppText>{t(`healthTimeline.dose.${row.record.eventKind}`)}</AppText>
          {row.record.dose ? (
            <AppText>
              {t('healthRecords.medicationDose', {
                amount: row.record.dose.amount,
                unit: row.record.dose.unit,
              })}
            </AppText>
          ) : null}
        </>
      ) : null}
    </View>
  );
}
