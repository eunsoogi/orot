import '../agent/polyfills';
import type {
  EncounterApproval,
  EncounterPending,
  EncounterTranscript,
} from '@orot/agent-runtime';
import {
  SqliteCheckpointSaver,
  validateEncounterApproval,
} from '@orot/agent-runtime';
import { persistEncounterApproval } from '../agent/encounter/persistence';
import { openLocalStorage } from '../storage/secureDatabase';
import {
  composeEncounterModel,
  encounterReadOnlyModel,
} from '../agent/encounter/modelComposition';
import { resolveSelectedAiProvider } from '../aiFeatures/integration/provider';
import {
  runFreshShortEncounterProcessing,
  runLocalEncounterProcessing,
} from '../agent/encounter/workflow';
import {
  EncounterTranscriptEmpty,
  EncounterTranscriptTooLong,
  readEncounterTranscript,
} from '../agent/encounter/transcript';
import type { EncounterReviewService, ReviewResult } from './controller';
import type { ReviewDiagnostics, ReviewDiagnosticAttempt } from './diagnostics';
import { createEncounterStartDiagnostics } from './startDiagnostics';
import { createEncounterStartAdmission } from './startAdmission';
import { runEncounterOperation } from './encounterOperation';
import {
  openEncounterReviewSessions,
  requireCurrentEncounterRecording,
} from './openSessions';
import { createLongEncounterReview } from './longEncounterReview';
import { restoreEncounterWithoutGraph } from './restoreEncounterWithoutGraph';
import { providerSelectionStore } from '../providers/selection/keychainSelectionStore';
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
    configurable: {
      thread_id: 'encounter:' + encodeURIComponent(session.threadId),
    },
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
  return result;
}
async function resume(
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
export function createEncounterReviewService(
  resolveSelected = resolveSelectedAiProvider,
  observations?: ReviewDiagnostics,
  nativePlan?: Parameters<typeof createLongEncounterReview>[1],
): EncounterReviewService {
  const stock = resolveSelected === resolveSelectedAiProvider;
  const long = stock
    ? createLongEncounterReview(resolveSelected, nativePlan)
    : undefined;
  return {
    diagnostics: observations,
    restore: (sourceId, signal) =>
      resume(sourceId, signal, undefined, observations?.current()),
    async decide(sourceId, approval, signal) {
      return (
        (await long?.decide(sourceId, approval, signal)) ??
        resume(sourceId, signal, approval, observations?.current())
      );
    },
    async start(sourceId, consent, signal, lifetime, step) {
      const production = createEncounterStartDiagnostics();
      const diagnostics = observations?.current() ?? production;
      // Switching away and back must not renew a Start waiting for local data.
      const startSelection = long ? providerSelectionStore.liveWitness() : null;
      diagnostics?.stage('source_lookup');
      const repo = await openLocalStorage();
      const source = await repo.get('source_record', sourceId);
      if (!source || source.sourceKind !== 'audio_recording') {
        diagnostics?.unavailable('source_lookup');
        return { status: 'unavailable' };
      }
      diagnostics?.stage('transcript_read');
      let expectedTranscript: EncounterTranscript;
      try {
        expectedTranscript = await repo.transaction(async (writer, sql) => {
          if (!sql) throw new Error('Canonical storage required.');
          return readEncounterTranscript(writer, sql, sourceId);
        });
      } catch (error) {
        if (signal.aborted) return { status: 'cancelled' };
        if (error instanceof EncounterTranscriptEmpty)
          return { status: 'no-transcript' };
        if (!(error instanceof EncounterTranscriptTooLong)) throw error;
        if (lifetime && long)
          return long.start(sourceId, repo, consent, signal, {
            lifetime,
            selectionCurrent: startSelection,
            progress: step,
          });
        diagnostics?.unavailable('transcript_read');
        return { status: 'transcript-too-long' };
      }
      if (signal.aborted) return { status: 'cancelled' };
      diagnostics?.stage('provider_selection');
      const selected = await resolveSelected();
      if (selected.status !== 'ready') {
        if (selected.status === 'selection-required')
          return { status: 'selection-required' };
        diagnostics?.unavailable('provider_selection');
        // A selection replaced during this Start says nothing about the model
        // that is selected now, so it keeps the general status.
        return {
          status:
            startSelection?.() === false ? 'unavailable' : 'model-unavailable',
        };
      }
      if (signal.aborted) return { status: 'cancelled' };
      const admission = createEncounterStartAdmission(selected, consent, stock);
      if (!admission.selectionCurrent()) return { status: 'unavailable' };
      return runEncounterOperation(
        signal,
        admission.selectionCurrent,
        async (executionSignal, confirm) => {
          diagnostics?.stage('session_begin');
          const { discovery } = await openEncounterReviewSessions(sourceId);
          if (signal.aborted) return { status: 'cancelled' };
          if (!(await confirm()) || !admission.selectionCurrent())
            return { status: 'unavailable' };
          let session: Awaited<ReturnType<typeof discovery.begin>>;
          try {
            session = await discovery.begin(executionSignal);
          } catch (error) {
            if (signal.aborted) return { status: 'cancelled' };
            if (executionSignal.aborted) return { status: 'unavailable' };
            throw error;
          }
          if (signal.aborted) return { status: 'cancelled' };
          if (executionSignal.aborted) return { status: 'unavailable' };
          const executionId = discovery.executionId(session);
          const model = composeEncounterModel(
            sourceId,
            executionId,
            selected,
            admission.consent,
          );
          diagnostics?.stage('graph_setup');
          const result = await runFreshShortEncounterProcessing(
            {
              sourceId,
              threadId: session.threadId,
              expectedTranscript,
              model,
              signal: executionSignal,
              onDiagnostic: diagnostics?.capture,
            },
            repo,
            confirm,
          );
          if (signal.aborted) return { status: 'cancelled' };
          if (!result) return { status: 'unavailable' };
          diagnostics?.stage('session_readback');
          if ((await discovery.read())?.threadId !== session.threadId) {
            diagnostics?.unavailable('session_readback');
            return { status: 'unavailable' };
          }
          if (!(await confirm()) || !admission.selectionCurrent())
            return { status: 'unavailable' };
          return admission.denied() ? { status: 'consent-denied' } : result;
        },
      );
    },
  };
}
export const encounterReviewService = createEncounterReviewService();
