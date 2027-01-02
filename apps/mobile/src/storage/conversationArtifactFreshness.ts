import { answerRewritten, markCloses } from './rewrittenAnswer';
import { reportSourceEdited } from './savedReportSourceEdits';
import { assertBatchedHistoryRecords } from './batchedHistoryRecords';
import type { ReadOnlyPeriodValidation } from './readOnlyPeriodValidation';
import {
  createManualHistoryRepository,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import {
  isGeneratedConversationSource,
  isGeneratedSummarySource,
  isConversationPhotoSource,
  isVisitConversationSource,
} from '../conversationTools/conversationArtifactSources';
import { assertVisitConversationSourceCurrent } from './visitConversationArtifactFreshness';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';
import {
  decodeConversationArtifact,
  type ConversationArtifact,
} from './conversationArtifactCodec';
import { assertConversationSourcesNotRemoved } from './conversationArtifactDependencies';
import { assertConversationSummaryParent } from './conversationSummaryParent';
import { assertRetainedEvidenceCurrent } from './retainedEvidenceFreshness';
import { assertTreatmentAttribution } from '../treatmentContext/attribution';
import { assertConversationRequestSource } from './conversationRequestSources';
import {
  measureHistoryValidationCost,
  startHistoryValidationCost,
} from '../providers/conversationHistoryDiagnostic';

/** Validate a bounded ancestry in one transaction, rejecting cycles and unavailable parents. */
export async function assertConversationArtifactCurrent(
  tx: SqlExecutor,
  database: SqlDatabase,
  artifact: ConversationArtifact,
  validatePeriod?: ReadOnlyPeriodValidation,
  collectValidated?: (artifact: ConversationArtifact) => void,
  profileHistoryValidation = false,
  canBatchOrdinary?: () => boolean,
) {
  const history = createManualHistoryRepository(database);
  // A typed report kept after a source edit stays readable as saved text, but
  // is closed here even when a later edit restores the original value. Its
  // descendants are closed through the parent query below.
  if (
    (artifact.possibilityOriginal || artifact.visitQuestions) &&
    (
      await tx.execute(
        `SELECT 1 WHERE ${reportSourceEdited('generated_conversation', '?', true)}`,
        [artifact.id],
      )
    ).rows.length
  )
    throw new RetainedSourceInvalidError('The saved report is out of date.');
  // Records lists a marked comparison only so that the person can delete it.
  // Other kinds of answers keep their own rules.
  if (
    markCloses(artifact) &&
    (await tx.execute(`SELECT 1 WHERE ${answerRewritten('?')}`, [artifact.id]))
      .rows.length
  )
    throw new RetainedSourceInvalidError('The saved answer was rewritten.');
  const path = new Set<string>();
  let visited = 0;
  const measureCost = profileHistoryValidation
    ? measureHistoryValidationCost
    : undefined;
  const visit = async (current: ConversationArtifact): Promise<void> => {
    if (path.has(current.id) || path.size >= 16 || ++visited > 128)
      throw new RetainedSourceInvalidError(
        'Conversation ancestry is cyclic or too large.',
      );
    path.add(current.id);
    const finishAuthority = profileHistoryValidation
      ? startHistoryValidationCost('artifact_source_authority')
      : undefined;
    try {
      await assertConversationRequestSource(tx, current);
      await assertConversationSourcesNotRemoved(tx, current);
      finishAuthority?.('completed');
    } catch (error) {
      finishAuthority?.('failed');
      throw error;
    }
    const batched =
      path.size === 1 && canBatchOrdinary?.()
        ? await assertBatchedHistoryRecords(tx, current, canBatchOrdinary)
        : false;
    if (batched) {
      path.delete(current.id);
      collectValidated?.(current);
      return;
    }
    for (const source of current.sources) {
      if (isConversationPhotoSource(source)) {
        // The protected request/source join above is the authority for this photo.
        continue;
      } else if (isVisitConversationSource(source)) {
        await assertVisitConversationSourceCurrent(tx, source);
      } else if (isGeneratedSummarySource(source)) {
        // Observe this original await without adding a promise or changing its owner.
        const finishRead = profileHistoryValidation
          ? startHistoryValidationCost('artifact_summary_parent')
          : undefined;
        try {
          await assertConversationSummaryParent(
            tx,
            database,
            source,
            validatePeriod,
            measureCost,
          );
          finishRead?.('completed');
        } catch (error) {
          finishRead?.('failed');
          throw error;
        }
      } else if (isGeneratedConversationSource(source)) {
        // Observe this original await without adding a promise or changing its owner.
        const finishRead = profileHistoryValidation
          ? startHistoryValidationCost('artifact_parent_row')
          : undefined;
        let result;
        try {
          result = await tx.execute(
            `SELECT a.result_json, a.id, a.session_id, a.created_at FROM conversation_artifacts a
          JOIN conversation_artifact_sessions s ON s.id = a.session_id AND s.hidden = 0
          JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation
          WHERE a.id = ? AND NOT ${answerRewritten('a.id')} AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = a.id)
          AND NOT ${reportSourceEdited('generated_conversation', 'a.id', true)}`,
            [source.id],
          );
          finishRead?.('completed');
        } catch (error) {
          finishRead?.('failed');
          throw error;
        }
        const row = result.rows[0];
        const raw = row?.result_json;
        const parent = measureCost
          ? measureCost('artifact_parent_decode', () =>
              decodeConversationArtifact(raw),
            )
          : decodeConversationArtifact(raw);
        if (
          !parent ||
          parent.id !== row?.id ||
          parent.sessionId !== row.session_id ||
          parent.createdAt !== row.created_at ||
          parent.citations === undefined ||
          (measureCost
            ? measureCost('artifact_parent_fingerprint', () =>
                fingerprint(parent),
              )
            : fingerprint(parent)) !== source.revision
        )
          throw new RetainedSourceInvalidError(
            'The generated conversation changed or was removed.',
          );
        await visit(parent);
      } else {
        // Observe this original await without adding a promise or changing its owner.
        const finishRead = profileHistoryValidation
          ? startHistoryValidationCost('artifact_retained_source')
          : undefined;
        try {
          await assertRetainedEvidenceCurrent(
            tx,
            [source],
            history,
            false,
            undefined,
            validatePeriod,
          );
          finishRead?.('completed');
        } catch (error) {
          finishRead?.('failed');
          throw error;
        }
      }
    }
    if (current.treatmentContext)
      await assertTreatmentAttribution(
        tx,
        history,
        current.treatmentContext,
        current.sources,
      );
    path.delete(current.id);
    collectValidated?.(current);
  };
  await visit(artifact);
}
