import { assertPossibilityPhotoAttestationCurrent } from './possibilityPhotoAttestationCurrent';
import { reportCalendarTransaction } from './reportCalendarTransactionTiming';
import type { SqlDatabase } from '@orot/storage';
import { readConversationGeneration } from './conversationGeneration';
import {
  decodeConversationArtifact,
  type ConversationArtifact,
} from './conversationArtifactCodec';
import { appendConversationSourceRows } from './conversationArtifactSourceRows';
import { enqueueStatementMemory } from './userStatementMemoryJobs';
import { appendTreatmentTaskCard } from './conversationTaskCards';
import { assertConversationArtifactCurrent } from './conversationArtifactFreshness';
import { assertHistoricalDialogueParentsCurrent } from './conversationHistoricalDialogue';
import { assertConversationNotCancelled } from './conversationArtifactCancellation';
import { commitConversationRequest } from './conversationRequestStorage';
import { createSymptomSummaryStorage } from './symptomSummaryStorage';
import { isGeneratedSummarySource } from '../conversationTools/conversationArtifactSources';
import { withWritePeriodCalculations } from './writePeriodCalculationScope';
import { beginConversationSave } from './conversationSaveDiagnostic';
import { withWriteTypedFingerprints } from './writeTypedFingerprintScope';
import {
  canProveFinalTypedEvidence,
  proveFinalTypedEvidence,
} from './finalTypedConversationEvidence';

/** Pinned OP-SQLite rolls back a rejected COMMIT before propagating its error.
 * Require exact engine code 5, not LOCKED, an extended BUSY code or broad text. */
const commitBusyError =
  /^(?:Exception in HostFunction: )?\[op-sqlite\] SQLite error code: 5, description: /;

function isCommitBusy(error: unknown) {
  return error instanceof Error && commitBusyError.test(error.message);
}

/** Keep validation, dependency indexes and completion in the same transaction.
 * The diagnostic brackets only the existing work and never admits or repairs it. */
export function createConversationArtifactAppend(
  database: SqlDatabase,
  ensure: () => Promise<void>,
) {
  const transaction = (work: Parameters<SqlDatabase['transaction']>[0]) =>
    reportCalendarTransaction(database, 'report_calendar_conversation', work);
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
      await transaction(async tx => {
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
          const assertLineage = () =>
            withWritePeriodCalculations(
              tx,
              validate =>
                withWriteTypedFingerprints(tx, () =>
                  assertConversationArtifactCurrent(
                    tx,
                    database,
                    decoded,
                    true,
                    validate,
                  ),
                ),
              diagnostic?.beginPeriod,
            );
          await assertAuthority();
          const checkMedia = () => {
            if (mediaCurrent && (!mediaCurrent() || signal?.aborted))
              throw new Error('Media turn retired.');
          };
          const lateProof = canProveFinalTypedEvidence(tx, decoded);
          const seal = async () => {
            diagnostic?.advance('lineage');
            await proveFinalTypedEvidence(
              tx,
              async () => {
                await assertAuthority();
                const persisted = await tx.execute(
                  'SELECT result_json FROM conversation_artifacts WHERE id = ? AND session_id = ?',
                  [decoded.id, decoded.sessionId],
                );
                if (persisted.rows[0]?.result_json !== serialized)
                  throw new Error('Conversation output ownership changed.');
                await commitConversationRequest(
                  tx,
                  decoded,
                  expectedSessionVersion,
                  'verify-completed',
                );
                await assertLineage();
                await assertPossibilityPhotoAttestationCurrent(
                  tx,
                  decoded.possibilityPhotoSources,
                );
              },
              () => {
                assertConversationNotCancelled(signal);
                checkMedia();
                reachedCommit = true;
                tx.commit();
              },
            );
          };
          if (!lateProof) {
            diagnostic?.advance('lineage');
            await assertLineage();
          }
          diagnostic?.advance('persist');
          assertConversationNotCancelled(signal);
          const existing = await tx.execute(
            'SELECT result_json FROM conversation_artifacts WHERE id = ?',
            [decoded.id],
          );
          if (existing.rows.length) {
            if (existing.rows[0]?.result_json !== serialized)
              throw new Error('A different output already owns this identity.');
            if (decoded.historicalDialogueParents?.length)
              await assertHistoricalDialogueParentsCurrent(
                tx,
                decoded.sessionId,
                decoded.historicalDialogueParents,
              );
            assertConversationNotCancelled(signal);
            await commitConversationRequest(
              tx,
              decoded,
              expectedSessionVersion,
              'existing',
            );
            if (mediaCurrent && !lateProof) {
              checkMedia();
              tx.commit();
            }
            if (lateProof) {
              // An identical legacy save may have no request writes. Promote
              // its snapshot to a writer without firing any row triggers.
              await tx.execute(
                'UPDATE conversation_artifact_generation SET generation = generation WHERE 0',
              );
              await seal();
            }
            return;
          }
          await tx.execute(
            'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
            [decoded.id, decoded.sessionId, decoded.createdAt, serialized],
          );
          if (decoded.treatmentContext)
            await appendTreatmentTaskCard(tx, decoded);
          await appendConversationSourceRows(tx, decoded);
          // An earlier invalidation rolls back this write; a later one cascades the indexed edge.
          if (decoded.historicalDialogueParents?.length)
            await assertHistoricalDialogueParentsCurrent(
              tx,
              decoded.sessionId,
              decoded.historicalDialogueParents,
            );
          // The late proof checks cancellation again before handing control to the driver.
          assertConversationNotCancelled(signal);
          await commitConversationRequest(tx, decoded, expectedSessionVersion);
          await enqueueStatementMemory(tx, decoded);
          if (lateProof) await seal();
          else if (mediaCurrent) {
            checkMedia();
            tx.commit();
          } else if (decoded.possibilityPhotoSources) {
            await assertPossibilityPhotoAttestationCurrent(
              tx,
              decoded.possibilityPhotoSources,
            );
            assertConversationNotCancelled(signal);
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
        // Reprove the exact same request and all its sources after a rolled-back commit.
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
      () => (serialized ??= JSON.stringify(value)),
      signal,
      expectedSessionVersion,
      !mediaCurrent,
      mediaCurrent,
    );
  };
}
