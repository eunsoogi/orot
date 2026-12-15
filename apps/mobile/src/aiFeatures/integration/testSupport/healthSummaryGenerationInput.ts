import type { JsonObject } from '@orot/model-runtime';
import type { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import type { createHealthSummaryService } from '../healthSummaryService';
import type { AiFeatureLocalData } from '../localData';
import type { seedRecords } from './healthSummaryGenerationRecords';

/** What the scripted final model response contains. `schema` is the full
 * response envelope; the task's value schema is `properties.value`. */
export type FinalReply = (
  schema: JsonObject,
  allowed: readonly string[],
) => { value: unknown; citations: readonly string[] };

export interface HealthSummaryGenerationInput {
  scenario?: {
    replaceDefaultRecords?: typeof seedRecords;
    now?: string;
    timeZone?: string;
    historicalWindow?: JsonObject;
    stockSelection?: boolean;
    acquireStorage?: (
      database: Parameters<typeof createSymptomSummaryStorage>[0],
    ) => Promise<ReturnType<typeof createSymptomSummaryStorage>>;
    read?: (
      read: NonNullable<AiFeatureLocalData['readHealthContext']>,
    ) => NonNullable<AiFeatureLocalData['readHealthContext']>;
    invoke?: (
      service: ReturnType<typeof createHealthSummaryService>,
    ) => ReturnType<ReturnType<typeof createHealthSummaryService>>;
  };
  withDocument: boolean;
  extraDocuments?: { count: number; examAt?: string };
  cancelBeforeSave?: boolean;
  /** Extends the initialized fixture without changing the ordinary default records. */
  seedAdditionalRecords?: typeof seedRecords;
  reopen?: boolean;
  topics?: readonly string[];
  provider?: 'on-device' | 'remote' | 'test-only';
  reply: FinalReply;
  modelMs?: number;
  retireDocumentBeforeReply?: boolean;
  requestUnavailableMemory?: boolean;
}
