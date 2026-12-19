import { t } from '../../i18n';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceRepository';
import { fieldLabels, visibleValue } from './evidenceSourceValues';
import type { HealthEvidenceFormatting } from './healthContextDisplay';
import { sleepRecordSemantics } from '../../healthkit/sleep/sleepRecordSemantics';
import { linkedDoseMedication } from '../../healthEvidence/doseMedicationLink';

export interface EvidenceRecordHero {
  readonly heading?: string;
  readonly value?: string;
  readonly body?: string;
  readonly at?: string;
  readonly atLabel?: string;
  /** A preformatted date line shown above the body, in place of `at`. */
  readonly leadingLine?: string;
  readonly leadingLineAccessibilityLabel?: string;
  readonly consumedLabels: readonly string[];
}

/** Only measurement concepts are internal metric identities. A diagnosis or
 * other observation can carry the person's literal concept and keeps it. */
export function evidenceRecordDisplayValue(
  entry: LocalHealthEvidenceRecord,
  key: string,
  value: unknown,
  display?: HealthEvidenceFormatting,
): string | undefined {
  if (
    display &&
    entry.kind === 'health_observation' &&
    entry.record.observationKind === 'measurement'
  ) {
    if (key === 'concept') return display.label(entry.record.concept);
    const saved = entry.record.value;
    if (key === 'value' && saved.kind === 'quantity')
      return display.quantity(entry.record.concept, saved.amount, saved.unit);
  }
  return visibleValue(value, key);
}

/** Projects existing fields only. Never generates a summary, computes a trend, or pairs unlinked measurements. */
export function evidenceRecordHero(
  entry: LocalHealthEvidenceRecord,
  records: readonly LocalHealthEvidenceRecord[] = [],
  display?: HealthEvidenceFormatting,
): EvidenceRecordHero {
  const record = entry.record as unknown as Record<string, unknown>;
  const consumed = ['effectiveAt'];
  const headingKey = ['concept', 'medicationName', 'title', 'displayText'].find(
    key => typeof record[key] === 'string',
  );
  if (headingKey) consumed.push(headingKey);
  const medication = linkedDoseMedication(entry, records);
  const linkedName =
    medication?.kind === 'medication_definition'
      ? medication.record.displayText
      : medication?.kind === 'medication_assertion'
        ? medication.record.medicationName
        : undefined;
  const heading = headingKey
    ? evidenceRecordDisplayValue(entry, headingKey, record[headingKey], display)
    : linkedName;
  let value: string | undefined;
  let body: string | undefined;
  // Dose quantities belong to their saved event, even when the medication name is a separate linked record.
  if (entry.kind === 'dose_event' && record.dose) {
    value = visibleValue(record.dose, 'dose');
    if (value) consumed.push('dose');
  }
  if (record.value && typeof record.value === 'object') {
    const saved = record.value as Record<string, unknown>;
    if (
      saved.kind === 'quantity' &&
      typeof saved.amount === 'number' &&
      typeof saved.unit === 'string'
    ) {
      const unit =
        record.concept === 'step_count'
          ? t('sourceDisplay.steps')
          : saved.unit === 'count/min'
            ? t('sourceDisplay.perMinute')
            : saved.unit;
      value =
        display &&
        entry.kind === 'health_observation' &&
        entry.record.observationKind === 'measurement'
          ? evidenceRecordDisplayValue(entry, 'value', saved, display)
          : `${saved.amount} ${unit}`;
    } else if (saved.kind === 'boolean') value = visibleValue(saved.value);
    else if (saved.kind === 'text')
      body =
        sleepRecordSemantics(record)?.sleepStage ?? visibleValue(saved.text);
    if (value || body) consumed.push('value');
  }
  const bodyKey = [
    'text',
    'description',
    'questionText',
    'summary',
    'note',
  ].find(key => typeof record[key] === 'string');
  if (!body && bodyKey) {
    body = record[bodyKey] as string;
    consumed.push(bodyKey);
  }
  // Duplicate timestamps add no information, while distinct interval ends remain visible.
  if (record.endedAt === record.effectiveAt) consumed.push('endedAt');
  if (record.recordedAt === record.ingestedAt) consumed.push('recordedAt');
  if (entry.kind === 'health_observation') consumed.push('observationKind');
  return {
    heading,
    value,
    body,
    at: visibleValue(record.effectiveAt, 'effectiveAt'),
    // Only the source event time is displayed; imported medication definitions may have none.
    atLabel:
      entry.kind === 'dose_event'
        ? record.eventKind === 'taken' ||
          record.eventKind === 'administered' ||
          record.observationStatus === 'taken'
          ? t('sourceDisplay.doseOccurred')
          : t('sourceDisplay.doseRecorded')
        : entry.kind === 'health_observation'
          ? record.endedAt && record.endedAt !== record.effectiveAt
            ? t('sourceDisplay.measurementStart')
            : t('sourceDisplay.measurementAt')
          : t('sourceDisplay.occurredAt'),
    consumedLabels: consumed
      .map(key => fieldLabels[key])
      .filter((label): label is string => Boolean(label)),
  };
}
