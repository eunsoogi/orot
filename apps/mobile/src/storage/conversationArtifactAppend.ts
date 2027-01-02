import { assertPossibilityPhotoAttestationCurrent } from './possibilityPhotoAttestationCurrent';
import { reportCalendarTransaction } from './reportCalendarTransactionTiming';
import type { SqlDatabase } from '@orot/storage';
import { readConversationGeneration } from './conversationGeneration';
import {
  decodeConversationArtifact,
  serializeConversationArtifact,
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
import { canProveFinalTypedEvidence } from './finalTypedConversationEvidence';
import { createConversationArtifactFinalSeal } from './conversationArtifactFinalSeal';
import { scopedConversationWriter } from './scopedConversationArtifactProof';
import { admitConversationWriter } from './scopedCanonicalWriterIdentity';
import { insertConversationArtifactRow } from './scopedCanonicalWriterStatements';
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
    scoped?: ReturnType<typeof scopedConversationWriter>,
  ): Promise<void> {
    let reachedCommit = false;
    const diagnostic = beginConversationSave();
    try {
      await ensure();
      const serialized = serialize();
      const decoded = decodeConversationArtifact(serialized);
      if (!decoded) throw new Error('The conversation output cannot be saved.');
      const scopedWriter = scoped?.checkDecoded(decoded, signal);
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
                    (writer, source, required) =>
                      required && scopedWriter?.owns(source)
                        ? scopedWriter.validate(writer, source)
                        : validate(writer, source, required),
                  ),
                ),
              diagnostic?.beginPeriod,
            );
          await assertAuthority();
          const checkMedia = () => {
            if (mediaCurrent && (!mediaCurrent() || signal?.aborted))
              throw new Error('Media turn retired.');
          };
          const lateProof =
            !!scopedWriter || canProveFinalTypedEvidence(tx, decoded);
          const seal = createConversationArtifactFinalSeal({
            tx,
            decoded,
            serialized,
            expectedSessionVersion,
            assertAuthority,
            assertLineage,
            scopedWriter,
            checkMedia,
            signal,
            advance: () => diagnostic?.advance('lineage'),
            markCommit: () => {
              reachedCommit = true;
            },
          });
          if (!lateProof) {
            diagnostic?.advance('lineage');
            await assertLineage();
          }
          diagnostic?.advance('persist');
          assertConversationNotCancelled(signal);
          await admitConversationWriter(tx, decoded, expectedSessionVersion);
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
          await insertConversationArtifactRow(tx, decoded, serialized);
          if (decoded.treatmentContext)
            await appendTreatmentTaskCard(tx, decoded);
          await appendConversationSourceRows(tx, decoded, serialized);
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
        await attempt(
          serialize,
          signal,
          expectedSessionVersion,
          false,
          undefined,
          scoped,
        );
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
      scopedConversationWriter(value, expectedSessionVersion),
    );
  };
}
