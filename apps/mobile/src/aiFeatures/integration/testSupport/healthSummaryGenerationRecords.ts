import { createRecordRepository, type runMigrations } from '@orot/storage';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';

/** Two weeks of synthetic blood pressure, heart rate and steps. */
export async function seedRecords(
  database: Parameters<typeof runMigrations>[0],
) {
  const repository = createRecordRepository(database);
  await repository.transaction(async writer => {
    for (let day = 0; day < 14; day++) {
      const at = new Date(
        Date.parse('2026-11-20T08:00:00Z') + day * 86_400_000,
      ).toISOString();
      for (const concept of [
        'heart_rate',
        'step_count',
        'blood pressure systolic',
        'blood pressure diastolic',
      ])
        await writer.put('health_observation', {
          ...healthObservation(`${concept}-${day}`, concept, at),
          ingestedAt: at,
        });
    }
  });
}

/** Keep the selected document and its optional overflow in the same synthetic database. */
export async function seedSummaryDocuments(
  database: Parameters<typeof runMigrations>[0],
  input: {
    withDocument: boolean;
    extraDocuments?: { count: number; examAt?: string };
  },
) {
  const document = syntheticCheckupDocument();
  const extraExam = input.extraDocuments?.examAt ?? '2026-11-25T00:00:00+00:00';
  const importedAt = input.extraDocuments?.examAt ?? '2026-11-26T00:00:00.000Z';
  if (input.withDocument)
    await saveSyntheticDocument(database, document, extraExam, importedAt);
  for (let i = 0; i < (input.extraDocuments?.count ?? 0); i++)
    await saveSyntheticDocument(
      database,
      syntheticCheckupDocument(
        `00000000-0000-4000-8000-${String(i + 100).padStart(12, '0')}`,
        `synthetic-overflow-${i}.pdf`,
      ),
      extraExam,
      importedAt,
    );
  return document;
}
