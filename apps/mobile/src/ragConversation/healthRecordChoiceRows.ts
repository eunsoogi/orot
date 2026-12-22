import { knownEvidenceConceptLabel } from '../aiFeatures/integration/evidenceSourceValues';
import { pairBloodPressureComponents } from '../healthkit/bloodPressure/readingPairs';
import { medicationDoseStatusLabel } from '../healthkit/HealthRecordsMedicationRecordRow';
import {
  displayRecordValue,
  provenanceLabel,
} from '../healthkit/healthRecordsDetailPresentation';
import {
  classifyHealthObservation,
  healthRecordCategoryTitle,
} from '../healthkit/healthRecordsLibraryModel';
import { sleepRecordSemantics } from '../healthkit/sleep/sleepRecordSemantics';
import { workoutActivityLabel } from '../healthkit/workoutPresentation';
import { formatDateTime, t } from '../i18n';
import { healthRecordKey } from './healthRecordBrowser';
import type { HealthRecordEntry } from './healthRecordPage';

export interface HealthRecordChoiceRow {
  readonly key: string;
  readonly title: string;
  readonly value: string;
  readonly time: string;
  readonly source: string;
  /** Both components of one blood-pressure reading, otherwise one record. */
  readonly entries: readonly HealthRecordEntry[];
}

type Observation = Extract<HealthRecordEntry, { kind: 'health_observation' }>;

const timeRange = ({ effectiveAt, endedAt }: HealthRecordEntry['record']) =>
  [effectiveAt, ...(endedAt && endedAt !== effectiveAt ? [endedAt] : [])]
    .map(at => formatDateTime(new Date(at)))
    .join(' – ');

function observationTitle({ record }: Observation) {
  const category = classifyHealthObservation(record);
  if (category === 'workouts') return workoutActivityLabel(record);
  if (category !== 'other') return healthRecordCategoryTitle(category);
  return knownEvidenceConceptLabel(record.concept) ?? record.concept;
}

function singleRow(entry: HealthRecordEntry): HealthRecordChoiceRow {
  const common = {
    key: healthRecordKey(entry),
    time: timeRange(entry.record),
    entries: [entry],
  };
  if (entry.kind === 'dose_event') {
    const { dose, observationStatus, provenance } = entry.record;
    return {
      ...common,
      title: entry.medicationName ?? t('healthRecords.medicationUnknownName'),
      value: [
        medicationDoseStatusLabel(observationStatus),
        ...(dose?.amount === undefined
          ? []
          : [
              t('healthRecords.medicationDose', {
                amount: dose.amount,
                unit: dose.unit,
              }),
            ]),
      ].join(' · '),
      source:
        provenance.source?.sourceName ?? t('healthRecords.source.healthApp'),
    };
  }
  const sleep = sleepRecordSemantics(entry.record as Record<string, unknown>);
  return {
    ...common,
    title: observationTitle(entry),
    value: sleep?.sleepStage ?? displayRecordValue(entry.record),
    source: provenanceLabel(entry.record),
  };
}

/** One row per thing a person measured. The two stored halves of a paired
 * blood-pressure reading are shown, and ticked, together. */
export function healthRecordChoiceRows(
  entries: readonly HealthRecordEntry[],
): HealthRecordChoiceRow[] {
  const pressure = entries.filter(
    (entry): entry is Observation =>
      entry.kind === 'health_observation' &&
      classifyHealthObservation(entry.record) === 'blood_pressure',
  );
  const byId = new Map(pressure.map(entry => [entry.record.id, entry]));
  const readings = new Map<string, HealthRecordChoiceRow>();
  for (const pair of pairBloodPressureComponents(
    pressure.map(entry => entry.record),
  )) {
    const members = [
      {
        label: t('healthkit.bloodPressure.component.systolic'),
        record: pair.systolic,
      },
      {
        label: t('healthkit.bloodPressure.component.diastolic'),
        record: pair.diastolic,
      },
    ].flatMap(({ label, record }) => (record ? [{ label, record }] : []));
    const row = {
      key: 'blood_pressure:' + pair.id,
      title: healthRecordCategoryTitle('blood_pressure'),
      value: members
        .map(({ label, record }) => label + ' ' + displayRecordValue(record))
        .join(' · '),
      time: formatDateTime(new Date(pair.effectiveAt)),
      source: provenanceLabel(members[0]!.record),
      entries: members.map(({ record }) => byId.get(record.id)!),
    };
    for (const { record } of members) readings.set(record.id, row);
  }
  const rows = new Set(
    entries.map(entry => readings.get(entry.record.id) ?? singleRow(entry)),
  );
  return [...rows];
}

/** Names an attachment by the rows a person ticked. */
export const healthRecordChoiceLabel = (
  entries: readonly HealthRecordEntry[],
) =>
  t('ragConversation.health.label', {
    count: healthRecordChoiceRows(entries).length,
  });
