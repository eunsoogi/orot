import { timelineRecordTime } from './timelineAppointmentTime';
import { appointmentClinicName } from '../appointments/appointmentsPresentation';
import { displayRecordValue } from '../healthkit/healthRecordsDetailPresentation';
import {
  classifyHealthObservation,
  healthRecordCategoryTitle,
} from '../healthkit/healthRecordsLibraryModel';
import { formatDate, t } from '../i18n';
import { timelineDay, type TimelineRecord } from './healthTimelineRecords';

export function timelineRecordSummary(row: TimelineRecord): string {
  switch (row.kind) {
    case 'symptom_entry':
      return row.record.description;
    case 'dose_event':
      return row.medicationName ?? t('healthRecords.medicationUnknownName');
    case 'health_observation':
      return [
        healthRecordCategoryTitle(classifyHealthObservation(row.record)),
        displayRecordValue(row.record),
      ].join(' · ');
    case 'encounter':
      return t(
        `evidenceValue.enumLabels.encounterKind.${row.record.encounterKind}`,
      );
    case 'appointment':
      return (
        row.record.clinicLabel ??
        row.record.reason ??
        appointmentClinicName(row.record)
      );
  }
}

type TimelineSection = { key: string; title: string; data: TimelineRecord[] };

/** Preserve the database order while labeling days in the current local calendar. */
export function timelineSections(
  records: readonly TimelineRecord[],
): TimelineSection[] {
  const sections = new Map<string, TimelineSection>();
  for (const row of records) {
    const date = new Date(timelineRecordTime(row));
    const key = timelineDay(date);
    let section = sections.get(key);
    if (!section) {
      section = { key, title: formatDate(date), data: [] };
      sections.set(key, section);
    }
    section.data.push(row);
  }
  return [...sections.values()];
}

export function timelineIdentity(row: TimelineRecord): string {
  return row.kind + ':' + row.record.id;
}

/** Limit the list preview while preserving the full local source text in detail. */
export function timelinePreview(row: TimelineRecord): string {
  const text = timelineRecordSummary(row).replace(/\s+/gu, ' ');
  const characters = Array.from(text);
  return characters.length > 120
    ? characters.slice(0, 120).join('') + '…'
    : text;
}
