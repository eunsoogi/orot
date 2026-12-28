import type { createRecordRepository } from '@orot/storage';
import {
  importedDoseEvent,
  medicationDefinition,
} from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { coverageNow } from '../../../healthEvidence/healthContext/testSupport/coverageRecords';

/** The first and the last dose. In UTC both are still the day before. */
export const doseTimes = {
  first: {
    instant: '2026-12-11T21:30:00.000Z',
    shown: '2026년 12월 12일 06:30',
  },
  last: {
    instant: '2026-12-22T21:05:00.000Z',
    shown: '2026년 12월 23일 06:05',
  },
  scheduled: {
    instant: '2026-12-22T20:55:00.000Z',
    shown: '2026년 12월 23일 05:55',
  },
  confirmed: {
    instant: '2026-12-19T20:10:00.000Z',
    shown: '2026년 12월 20일 05:10',
  },
} as const;
export const doseUnit = 'mL';

type Records = Pick<ReturnType<typeof createRecordRepository>, 'put'>;

/** Made-up medications with doses, one with a schedule and one without, and one
 * that the person confirmed. A medication without any dose would only add the
 * check on registrations, which replaces the text of the model. */
export async function putMedicationRecords(records: Records) {
  const ingestedAt = coverageNow;
  await records.put('medication_definition', {
    ...medicationDefinition('medication-1', ingestedAt),
    displayText: '합성 시럽',
  });
  await records.put('medication_definition', {
    ...medicationDefinition('medication-2', ingestedAt),
    displayText: '합성 연고',
    hasSchedule: false,
  });
  const { first, last, scheduled, confirmed } = doseTimes;
  await records.put('dose_event', {
    ...importedDoseEvent('dose-first', first.instant, 'taken'),
    dose: { amount: 5, unit: doseUnit },
    ingestedAt,
  });
  await records.put('dose_event', {
    ...importedDoseEvent('dose-skipped', '2026-12-15T03:00:00Z', 'skipped'),
    ingestedAt,
  });
  await records.put('dose_event', {
    ...importedDoseEvent('dose-last', last.instant, 'taken'),
    scheduledAt: scheduled.instant,
    dose: { amount: 5, unit: doseUnit },
    ingestedAt,
  });
  await records.put('dose_event', {
    ...importedDoseEvent('dose-other', '2026-12-18T03:00:00Z', 'taken'),
    medicationDefinitionId: 'medication-2',
    dose: { amount: 2, unit: 'g' },
    ingestedAt,
  });
  await records.put('medication_assertion', {
    id: 'synthetic-confirmed',
    effectiveAt: confirmed.instant,
    recordedAt: confirmed.instant,
    ingestedAt,
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
    medicationName: '합성 알약',
    dosageInstruction: '합성 지시: 아침 식후',
    assertionKind: 'current_medication_confirmation',
    confirmedByUserId: 'synthetic-user',
  });
}

/** A dose that the person reported. A Daily Summary gives a dose that Health
 * supplied only to the model on the device. */
export const putReportedDose = (records: Records) =>
  records.put('dose_event', {
    id: 'dose-reported',
    effectiveAt: doseTimes.last.instant,
    recordedAt: doseTimes.last.instant,
    ingestedAt: coverageNow,
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
    medicationAssertionId: 'synthetic-confirmed',
    eventKind: 'taken',
    dose: { amount: 7, unit: doseUnit },
  });

const moment =
  /\d{4}-\d{2}-\d{2}T[\d:.]+Z|\d{4}년 \d{1,2}월 \d{1,2}일 \d{2}:\d{2}/gu;

/** What a model that copies its material writes about the medications: their
 * names, their schedule states and every moment that the material gives. */
export function repeatedDoseTimes(body: string) {
  const plain = body.replaceAll('\\', '');
  const names = ['합성 시럽', '합성 연고', '합성 알약'];
  const at = names.map(name => plain.lastIndexOf(name));
  if (at.includes(-1)) throw new Error('The material has no medications.');
  // Every entry holds its moments after its name.
  const entries = plain.slice(Math.min(...at), Math.max(...at) + 700);
  return `${names.join(', ')}의 기록 시각은 ${[...new Set(entries.match(moment))].join(', ')}이에요.`;
}
