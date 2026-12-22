import { readMealCitationFacts, type SqlExecutor } from '@orot/storage';
import type { EvidenceSourceReadResult } from '../aiFeatures/integration/evidenceSourceDocument';
import { t } from '../i18n';
import { mealModelFact } from './mealRecordEvidence';
import { mealTimeRevision, type MealTimeReceipt } from './mealTimeReceipt';

/** Runs only when the user opens a source pill. It shows the same meal record
 * details as other meal citations and reads no photo. */
export async function readMealTimeSource(
  executor: SqlExecutor,
  { id, revision }: MealTimeReceipt,
  signal: AbortSignal,
): Promise<EvidenceSourceReadResult> {
  if (signal.aborted) return { status: 'unavailable' };
  const meal = await readMealCitationFacts(executor, id);
  if (signal.aborted) return { status: 'unavailable' };
  if (!meal) return { status: 'missing' };
  if (mealTimeRevision(id, meal.occurredAt) !== revision)
    return { status: 'changed' };
  const facts = mealModelFact(meal);
  return {
    status: 'available',
    document: {
      sourceKind: 'conversation_evidence',
      source: {
        kind: 'meal_record',
        id,
        revision,
        occurredAt: meal.occurredAt,
        label: t('evidenceSource.meal', {
          time: facts.time,
          slot: facts.slot,
        }),
      },
      meal: facts,
    },
  };
}
