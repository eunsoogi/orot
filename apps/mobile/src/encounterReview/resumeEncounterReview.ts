import {
  SqliteCheckpointSaver,
  validateEncounterApproval,
  type EncounterApproval,
  type EncounterPending,
} from '@orot/agent-runtime';
import type { RecordRepository } from '@orot/storage';
import { hasSavedEncounterReview } from '../agent/encounter/encounterApprovalReceipt';
import { isStoredEncounterRequestFailure } from '../agent/encounter/extractionFailures';
import { encounterReadOnlyModel } from '../agent/encounter/modelComposition';
import { persistEncounterApproval } from '../agent/encounter/persistence';
import { encounterReviewSessionKey } from '../agent/encounter/reviewSession';
import { runLocalEncounterProcessing } from '../agent/encounter/workflow';
import { openLocalStorage } from '../storage/secureDatabase';
import type { ReviewResult } from './controller';
import type { ReviewDiagnosticAttempt } from './diagnostics';
import {
  encounterGraphThreadId,
  openEncounterReviewSessions,
  requireCurrentEncounterRecording,
} from './openSessions';
import { restoreEncounterWithoutGraph } from './restoreEncounterWithoutGraph';

type StoredCheckpoint = NonNullable<
  Awaited<ReturnType<SqliteCheckpointSaver['getTuple']>>
>;

/** Names a stored failed request again. With an earlier saved review of the
 * recording, the text that nothing was saved would not be true. */
async function restoredFailure(
  repository: RecordRepository,
  sourceId: string,
  { pendingWrites = [] }: StoredCheckpoint,
): Promise<ReviewResult> {
  const failed = pendingWrites.some(
    ([, channel, value]) =>
      channel === '__error__' && isStoredEncounterRequestFailure(value),
  );
  if (!failed) return { status: 'unavailable' };
  const saved = await repository.transaction(async (_, sql) => {
    if (!sql) throw new Error('Canonical storage required.');
    return hasSavedEncounterReview(sql, encounterReviewSessionKey(sourceId));
  });
  return { status: saved ? 'unavailable' : 'request-failed' };
}

// Missing checkpoints must never initiate extraction on restore.
async function readSessionResult(
  sourceId: string,
  signal: AbortSignal,
  approval?: EncounterApproval,
  diagnostics?: ReviewDiagnosticAttempt,
): Promise<ReviewResult> {
  diagnostics?.stage('source_lookup');
  const repository = await openLocalStorage();
  if (signal.aborted) return { status: 'cancelled' };
  await requireCurrentEncounterRecording(repository, sourceId);
  if (signal.aborted) return { status: 'cancelled' };
  diagnostics?.stage('session_read');
  const { database, storage, discovery } =
    await openEncounterReviewSessions(sourceId);
  if (signal.aborted) return { status: 'cancelled' };
  const session = await discovery.read();
  if (signal.aborted) return { status: 'cancelled' };
  if (!session) {
    if (approval) diagnostics?.unavailable('session_read');
    return { status: approval ? 'unavailable' : 'idle' };
  }
  if (approval && approval.pending.threadId !== session.threadId) {
    diagnostics?.unavailable('session_read');
    return { status: 'unavailable' };
  }
  diagnostics?.stage('checkpoint_lookup');
  const checkpoint = await new SqliteCheckpointSaver(storage).getTuple({
    configurable: { thread_id: encounterGraphThreadId(session.threadId) },
  });
  if (signal.aborted) return { status: 'cancelled' };
  if (!checkpoint)
    return restoreEncounterWithoutGraph(
      { repository, database, sourceId, threadId: session.threadId, signal },
      !approval,
      diagnostics,
    );
  if (approval)
    validateEncounterApproval(
      checkpoint.checkpoint.channel_values.pending as EncounterPending,
      approval,
    );
  diagnostics?.stage('graph_setup');
  const result = await runLocalEncounterProcessing({
    sourceId,
    threadId: session.threadId,
    signal,
    approval,
    model: encounterReadOnlyModel(sourceId),
    requireCurrentReviewSession: true,
    onDiagnostic: diagnostics?.capture,
  });
  diagnostics?.stage('session_readback');
  if ((await discovery.read())?.threadId !== session.threadId) {
    diagnostics?.unavailable('session_readback');
    return { status: 'unavailable' };
  }
  if (approval && result.status === 'saved') {
    diagnostics?.stage('approval_receipt');
    const recordIds = await persistEncounterApproval(
      repository,
      approval.pending,
      approval,
      signal,
      true,
    );
    return { status: 'saved', recordIds };
  }
  if (approval?.decision === 'approve' && result.status === 'denied') {
    diagnostics?.unavailable('approval_receipt');
    return { status: 'unavailable' };
  }
  return approval || result.status !== 'unavailable'
    ? result
    : restoredFailure(repository, sourceId, checkpoint);
}
/** Reads a stored review. It never sends anything to a model. */
export async function resumeEncounterReview(
  sourceId: string,
  signal: AbortSignal,
  approval?: EncounterApproval,
  diagnostics?: ReviewDiagnosticAttempt,
): Promise<ReviewResult> {
  try {
    return await readSessionResult(sourceId, signal, approval, diagnostics);
  } catch (error) {
    diagnostics?.caught(error);
    return { status: signal.aborted ? 'cancelled' : 'unavailable' };
  }
}
