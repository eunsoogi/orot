import type { JsonValue } from '@orot/model-runtime';
import type { VisitQuestionConversationSource } from '@orot/domain';
import { readMealCitationFacts, type SqlExecutor } from '@orot/storage';
import { parseConversationLocator } from '../../agent/visitQuestions/conversationEvidence';
import { mealModelFact } from '../../healthEvidence/mealRecordEvidence';
import { recordMarkedDeleted } from '../../storage/typedDeletionMarkers';
import type { SourceReader } from './evidenceRegistry';
import type { EvidenceSourceReadResult } from './evidenceSourceDocument';

type MealFacts = NonNullable<Awaited<ReturnType<typeof readMealCitationFacts>>>;
type MealSource = Extract<
  VisitQuestionConversationSource,
  { kind: 'meal_record' }
>;

/** What a pressed meal citation shows: the cited identity with the facts that
 * the meal has now. It is a display document, never evidence for a model. */
export const currentMealCitation = (
  source: MealSource,
  facts: MealFacts,
): EvidenceSourceReadResult => ({
  status: 'available',
  document: {
    sourceKind: 'conversation_evidence',
    source: { ...source, occurredAt: facts.occurredAt },
    meal: mealModelFact(facts),
  },
});

/** Whether the meal is still kept: its row is visible and carries no deletion
 * mark, which can be written before the row itself goes. */
async function mealIsKept(tx: SqlExecutor, id: string) {
  const { rows } = await tx.execute(
    `SELECT 1 FROM meal_entries m WHERE m.id = ? AND m.deleted_at IS NULL
     AND NOT (${recordMarkedDeleted('m.id', "'meal_record'")})`,
    [id],
  );
  return rows.length > 0;
}

/** Opens a cited meal for the person, as it is now. The meal is found by its
 * ID, so an edit of its time, slot, menu or nutrition never closes it. Only a
 * meal that is no longer kept is missing. A failed read throws: it says
 * nothing about whether the meal still exists. */
export async function openKeptMeal(
  source: MealSource,
  signal: AbortSignal,
): Promise<EvidenceSourceReadResult> {
  if (signal.aborted) return { status: 'unavailable' };
  const { openLocalAgentMemoryDatabase } =
    require('../../storage/secureDatabase') as typeof import('../../storage/secureDatabase');
  const database = await openLocalAgentMemoryDatabase();
  let result: EvidenceSourceReadResult = { status: 'unavailable' };
  await database.transaction(async tx => {
    if (!(await mealIsKept(tx, source.id))) {
      result = { status: 'missing' };
      return;
    }
    const facts = await readMealCitationFacts(tx, source.id);
    // A kept row without facts is inconsistent, not deleted.
    if (facts) result = currentMealCitation(source, facts);
  });
  return signal.aborted ? { status: 'unavailable' } : result;
}

/** Adds the opening of a Visit Questions meal citation to its registration, for
 * the person who presses it, also when an edit closed the kept result to new
 * use. Only `openSaved` changes: every read and check for a model, a tool or a
 * new result still compares the exact cited facts and refuses the edited meal.
 * Any other source gets nothing here. */
export function visitMealCitationOpening(locator: JsonValue): {
  readonly openSaved?: SourceReader;
} {
  const source = parseConversationLocator(locator);
  if (source?.kind !== 'meal_record') return {};
  // The registry reports a failed read as unavailable.
  return { openSaved: signal => openKeptMeal(source, signal) };
}
