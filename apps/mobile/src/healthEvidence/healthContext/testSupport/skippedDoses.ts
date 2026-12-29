import {
  importedDoseEvent,
  medicationDefinition,
} from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { coverageNow } from './coverageRecords';

/** One synthetic medication: taken on two days, one of them with a skipped dose
 * too, and only skipped on the first and the last day with a record. */
export async function seedSkippedDoses(database: SqlDatabase) {
  const records = createRecordRepository(database);
  await records.put('medication_definition', {
    ...medicationDefinition('medication-1', '2026-12-01T00:00:00Z'),
    ingestedAt: coverageNow,
  });
  const doses = [
    ['2026-12-12T03:00:00Z', 'skipped'],
    ['2026-12-14T03:00:00Z', 'taken'],
    ['2026-12-15T03:00:00Z', 'taken'],
    ['2026-12-15T09:00:00Z', 'skipped'],
    ['2026-12-18T03:00:00Z', 'skipped'],
  ] as const;
  for (const [index, [at, status]] of doses.entries())
    await records.put('dose_event', {
      ...importedDoseEvent(`dose-${index}`, at, status),
      ingestedAt: coverageNow,
    });
}

export const skippedDoseCounts = {
  firstDoseRecordDate: '2026-12-12',
  lastDoseRecordDate: '2026-12-18',
  daysWithDoseRecords: 4,
  taken: 2,
  skipped: 3,
};

export const doseDaysMeaning =
  'It includes days on which a dose was only recorded as skipped, so it is not the number of days on which the medication was taken.';
