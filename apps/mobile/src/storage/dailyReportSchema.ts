import type { SqlDatabase } from '@orot/storage';
import { prepareDailyReportGeneration } from '../healthEvidence/healthContext/dailyReportGenerationPreparation';
import { createSymptomSummaryStorage } from './symptomSummaryStorage';

const dailyReportSchemaReady = new WeakMap<SqlDatabase, Promise<void>>();

/** Share only schema preparation for the exact open connection. A failed
 * preparation can retry; report data, source proof and authorization never reuse it. */
export function ensureDailyReportSchema(database: SqlDatabase): Promise<void> {
  const existing = dailyReportSchemaReady.get(database);
  if (existing) return existing;
  const ready: Promise<void> = (async () => {
    await createSymptomSummaryStorage(database).prepareRetentionGuards();
    await prepareDailyReportGeneration(database);
  })().catch(error => {
    if (dailyReportSchemaReady.get(database) === ready)
      dailyReportSchemaReady.delete(database);
    throw error;
  });
  dailyReportSchemaReady.set(database, ready);
  return ready;
}
