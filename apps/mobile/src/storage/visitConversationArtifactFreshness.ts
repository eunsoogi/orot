import { readMealPeriod, type SqlExecutor } from '@orot/storage';
import {
  isVisitConversationSource,
  type ConversationArtifactSource,
  type VisitConversationArtifactSource,
} from '../conversationTools/conversationArtifactSources';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';
import { mealModelFact } from '../healthEvidence/mealRecordEvidence';

/** One-millisecond half-open window matching the cited instant. */
function instantWindow(occurredAt: string) {
  const time = Date.parse(occurredAt);
  return {
    fromInclusive: new Date(time).toISOString(),
    toExclusive: new Date(time + 1).toISOString(),
  };
}

/**
 * Verify that a Visit Questions meal or sent-photo observation citation is
 * still current inside the owning SQLite transaction.
 * - Meals check full cited content (`occurredAt`, offset, `slot`, `menuNames`)
 *   and `deleted_at IS NULL`, separate from time-only `meal_record_time` receipts.
 * - Photos check `conversation_direct_photo_replies` ownership, visibility,
 *   deletion/invalidation markers, active session generation, and `photo_count`.
 */
export async function assertVisitConversationSourceCurrent(
  tx: SqlExecutor,
  source: VisitConversationArtifactSource,
): Promise<void> {
  if (!Number.isFinite(Date.parse(source.occurredAt)))
    throw new RetainedSourceInvalidError(
      'The cited source changed before saving.',
    );
  if (source.kind === 'visit_meal_record') {
    const { records } = await readMealPeriod(tx, {
      ...instantWindow(source.occurredAt),
      limit: 20,
    });
    const meal = records.find(
      row => row.id === source.id && row.menuNames.length > 0,
    );
    if (!meal || meal.occurredAt !== source.occurredAt)
      throw new RetainedSourceInvalidError(
        'A cited meal changed or was removed before saving.',
      );
    const fact = mealModelFact(meal);
    if (
      fingerprint({ ...fact, occurredAt: meal.occurredAt }) !== source.revision
    )
      throw new RetainedSourceInvalidError(
        'A cited meal changed or was removed before saving.',
      );
    return;
  }
  const { rows } = await tx.execute(
    `SELECT p.id, p.submitted_at, p.photo_count
     FROM conversation_direct_photo_replies p
     JOIN conversation_artifact_sessions s ON s.id = p.session_id AND s.hidden = 0
     JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation
     WHERE p.id = ?
       AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = p.id)
       AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents d WHERE d.id = p.id)
       AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions r WHERE r.id = s.id)`,
    [source.replyId],
  );
  const row = rows[0];
  const photoCount = typeof row?.photo_count === 'number' ? row.photo_count : 3;
  if (
    !row ||
    row.submitted_at !== source.occurredAt ||
    source.position > photoCount
  )
    throw new RetainedSourceInvalidError(
      'A cited photo was removed or hidden before saving.',
    );
}

/**
 * A cited Visit Questions answer may rest on a meal or a sent photo. Each must
 * still be the cited one, as when the answer itself is read again. Returns the
 * other sources, which the caller still has to check.
 */
export async function checkedVisitSources(
  tx: SqlExecutor,
  sources: readonly ConversationArtifactSource[],
): Promise<readonly ConversationArtifactSource[]> {
  for (const source of sources.filter(isVisitConversationSource))
    await assertVisitConversationSourceCurrent(tx, source);
  return sources.filter(source => !isVisitConversationSource(source));
}
