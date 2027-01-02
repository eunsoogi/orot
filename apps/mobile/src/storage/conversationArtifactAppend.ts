import { createManualHistoryRepository, type SqlDatabase } from '@orot/storage';
import { readConversationGeneration } from './conversationGeneration';
import {
  decodeConversationArtifact,
  serializeConversationArtifact,
  type ConversationArtifact,
} from './conversationArtifactCodec';
import { closeSavedAnswer } from './closeForDeletedRecord';
import { assertDialogueOfSession } from './conversationHistoricalDialogue';
import { appendConversationSourceRows } from './conversationArtifactSourceRows';
import { enqueueStatementMemory } from './userStatementMemoryJobs';
import { assertTreatmentAttribution } from '../treatmentContext/attribution';
import { assertVisitKept } from './keptVisit';
import { appendTreatmentTaskCard } from './conversationTaskCards';
import { assertConversationNotCancelled } from './conversationArtifactCancellation';
import { commitConversationRequest } from './conversationRequestStorage';
import { createSymptomSummaryStorage } from './symptomSummaryStorage';
import { isGeneratedSummarySource } from '../conversationTools/conversationArtifactSources';
import { beginConversationSave } from './conversationSaveDiagnostic';
import { NativeTransactionControlError } from './officialDatabaseFacade';

/** A failed COMMIT may be retried only when its exact native owner proves
 * rollback and primary SQLITE_BUSY, not LOCKED or an extended BUSY code. */
function isCommitBusy(error: unknown) {
  return (
    error instanceof NativeTransactionControlError &&
    error.receipt.outcome === 'rolled_back' &&
    error.receipt.controlCode === 5
  );
}

/** Keep the conversation's own removal checks, dependency indexes and completion
 * in the same transaction. The answer states what its request read at the start,
 * so records that changed or were deleted since then never refuse it. Questions
 * for a visit that the person removed are the one exception.
 * The diagnostic brackets only the existing work and never admits or repairs it. */
export function createConversationArtifactAppend(
  database: SqlDatabase,
  ensure: () => Promise<void>,
) {
  async function attempt(
    serialize: () => string,
    signal: AbortSignal | undefined,
    expectedSessionVersion: number,
    canRetry: boolean,
    mediaCurrent?: () => boolean,
  ): Promise<void> {
    let reachedCommit = false;
    const diagnostic = beginConversationSave();
    try {
      await ensure();
      const serialized = serialize();
      const decoded = decodeConversationArtifact(serialized);
      if (!decoded) throw new Error('The conversation output cannot be saved.');
      // Install the parent lifecycle guards without materializing unrelated summary rows.
      if (decoded.sources.some(isGeneratedSummarySource))
        await createSymptomSummaryStorage(database).prepareRetentionGuards();
      assertConversationNotCancelled(signal);
      diagnostic?.advance('admission');
      await database.transaction(async tx => {
        diagnostic?.advance('authority');
        let callbackOutcome: 'completed' | 'failed' = 'completed';
        try {
          assertConversationNotCancelled(signal);
          const assertAuthority = async () => {
            const deletedArtifact = await tx.execute(
              'SELECT id FROM conversation_deleted_artifacts WHERE id = ? LIMIT 1',
              [decoded.id],
            );
            if (deletedArtifact.rows.length)
              throw new Error('The conversation output was removed.');
            const sessions = await tx.execute(
              'SELECT generation, version FROM conversation_artifact_sessions WHERE id = ? AND hidden = 0',
              [decoded.sessionId],
            );
            if (
              !sessions.rows.length ||
              sessions.rows[0]?.generation !==
                (await readConversationGeneration(tx)) ||
              sessions.rows[0]?.version !== expectedSessionVersion
            )
              throw new Error('Conversation session was removed.');
          };
          await assertAuthority();
          const checkMedia = () => {
            if (mediaCurrent && (!mediaCurrent() || signal?.aborted))
              throw new Error('Media turn retired.');
          };
          diagnostic?.advance('persist');
          assertConversationNotCancelled(signal);
          const existing = await tx.execute(
            'SELECT result_json FROM conversation_artifacts WHERE id = ?',
            [decoded.id],
          );
          if (existing.rows.length) {
            if (existing.rows[0]?.result_json !== serialized)
              throw new Error('A different output already owns this identity.');
            assertConversationNotCancelled(signal);
            await commitConversationRequest(
              tx,
              decoded,
              expectedSessionVersion,
              'existing',
            );
            if (mediaCurrent) {
              checkMedia();
              tx.commit();
            }
            return;
          }
          if (decoded.visitQuestions)
            await assertVisitKept(tx, decoded.visitQuestions.appointmentId);
          // Who made a diagnosis or a plan is a statement of the saved text, so
          // it still has to match the record that it names.
          if (decoded.treatmentContext)
            await assertTreatmentAttribution(
              tx,
              createManualHistoryRepository(database),
              decoded.treatmentContext,
              decoded.sources,
            );
          await assertDialogueOfSession(
            tx,
            decoded.sessionId,
            decoded.historicalDialogueParents,
          );
          await tx.execute(
            'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
            [decoded.id, decoded.sessionId, decoded.createdAt, serialized],
          );
          if (decoded.treatmentContext)
            await appendTreatmentTaskCard(tx, decoded);
          await appendConversationSourceRows(tx, decoded, serialized);
          assertConversationNotCancelled(signal);
          await commitConversationRequest(tx, decoded, expectedSessionVersion);
          await closeSavedAnswer(tx, decoded);
          await enqueueStatementMemory(tx, decoded);
          // The save's own writes must leave its conversation and request in place.
          if (decoded.status === 'complete') {
            await assertAuthority();
            await commitConversationRequest(
              tx,
              decoded,
              expectedSessionVersion,
              'verify-completed',
            );
          }
          assertConversationNotCancelled(signal);
          if (mediaCurrent) {
            checkMedia();
            tx.commit();
          }
        } catch (error) {
          callbackOutcome = 'failed';
          throw error;
        } finally {
          // Callback end is not commit. The outer await below includes driver settlement.
          reachedCommit ||= callbackOutcome === 'completed';
          diagnostic?.advance('settlement', callbackOutcome);
        }
      });
      diagnostic?.finish('completed');
    } catch (error) {
      diagnostic?.finish('failed');
      if (
        canRetry &&
        reachedCommit &&
        signal &&
        !signal.aborted &&
        isCommitBusy(error)
      ) {
        // Write the exact same request once more after a rolled-back commit.
        await attempt(serialize, signal, expectedSessionVersion, false);
        return;
      }
      throw error;
    }
  }
  return function append(
    value: ConversationArtifact,
    signal?: AbortSignal,
    expectedSessionVersion = 0,
    mediaCurrent?: () => boolean,
  ) {
    let serialized: string | undefined;
    // No new model work and never a different candidate after a transient write.
    return attempt(
      () => (serialized ??= serializeConversationArtifact(value)),
      signal,
      expectedSessionVersion,
      !mediaCurrent,
      mediaCurrent,
    );
  };
}
