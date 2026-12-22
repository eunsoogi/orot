import { readMealCitationFacts, type SqlExecutor } from '@orot/storage';
import type { EvidenceSourceReadResult } from '../aiFeatures/integration/evidenceSourceDocument';
import { t } from '../i18n';
import { mealModelFact } from './mealRecordEvidence';
import { mealTimeRevision } from './mealTimeReceipt';

/** Runs only when the user opens a source pill. It shows the same meal record
 * details as other meal citations and reads no photo. A saved result is
 * history, so its link passes no revision and opens the meal as it is now. */
export async function readMealTimeSource(
  executor: SqlExecutor,
  { id, revision }: Readonly<{ id: string; revision?: string }>,
  signal: AbortSignal,
): Promise<EvidenceSourceReadResult> {
  if (signal.aborted) return { status: 'unavailable' };
  const meal = await readMealCitationFacts(executor, id);
  if (signal.aborted) return { status: 'unavailable' };
  if (!meal) return { status: 'missing' };
  const current = mealTimeRevision(id, meal.occurredAt);
  if (revision !== undefined && current !== revision)
    return { status: 'changed' };
  const facts = mealModelFact(meal);
  return {
    status: 'available',
    document: {
      sourceKind: 'conversation_evidence',
      source: {
        kind: 'meal_record',
        id,
        revision: current,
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
