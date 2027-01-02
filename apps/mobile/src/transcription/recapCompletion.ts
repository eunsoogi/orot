import {
  RecapInputSchema,
  recapSourceState,
  currentRecapQuestions,
} from '@orot/domain';
import type { RecapInput, TranscriptEvidenceSegment } from '@orot/domain';
import { extractTranscriptRecap } from '@orot/agent-runtime';
import type {
  ExecutionConsentPort,
  RecapExtractionOutcome,
} from '@orot/agent-runtime';
import { resolveSelectedAiProvider } from '../aiFeatures/integration/provider';
import type { SelectedAiResolution } from '../aiFeatures/integration/provider';
import { EVIDENCE_WORKFLOW_BUDGET } from '../agent/evidenceWorkflowBudget';
import { latestRecapTranscript } from './recapTranscriptSnapshot';
import { transcriptRecapPort } from '../providers/transcriptRecap';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import { openRecordingReviewData } from '../conversationTools/recordingReviewData';
import { prepareRecordingReviewTools } from '../conversationTools/recordingReviewTools';

export type RecapCompletionOutcome =
  RecapExtractionOutcome | { status: 'not_linked' | 'selection_required' };

export interface RecapCompletionPorts {
  /** Only the trusted visit association owner can supply this; no date-based or model-inferred visit matching. */
  loadInput: (
    sourceId: string,
    segments: readonly TranscriptEvidenceSegment[],
  ) => Promise<RecapInput | null>;
  loadCurrent: (sourceId: string) => Promise<RecapInput | null>;
  consent: ExecutionConsentPort;
  resolveSelected?: () => Promise<SelectedAiResolution>;
  /** The local data the shared tools read. Defaults to the app's own. */
  localData?: () => Promise<AiFeatureLocalData>;
  /** Downstream automatic saving owns its atomic freshness guard; this callback never requests content approval. */
  onOutcome: (
    outcome: RecapCompletionOutcome,
    signal: AbortSignal,
  ) => Promise<void>;
}

/** Stop waiting when cancelled while still observing late rejections from preparation. */
function observePreparation<T>(work: () => Promise<T>, signal: AbortSignal) {
  return new Promise<{ cancelled: true } | { cancelled: false; value: T }>(
    (resolve, reject) => {
      if (signal.aborted) return resolve({ cancelled: true });
      const abort = () => resolve({ cancelled: true });
      signal.addEventListener('abort', abort, { once: true });
      Promise.resolve()
        .then(() => {
          if (signal.aborted) return;
          return work().then(
            value => {
              signal.removeEventListener('abort', abort);
              resolve(
                signal.aborted
                  ? { cancelled: true }
                  : { cancelled: false, value },
              );
            },
            error => {
              signal.removeEventListener('abort', abort);
              reject(error);
            },
          );
        })
        .catch(error => {
          signal.removeEventListener('abort', abort);
          reject(error);
        });
    },
  );
}

/** The shared list for a recap: the bound transcript read, and every other
 * offered tool with the result it declares. */
function recapTools(
  input: Omit<Parameters<typeof prepareRecordingReviewTools>[0], 'feature'>,
) {
  const { tools, declaredResultTools } = prepareRecordingReviewTools({
    feature: 'recording-recap',
    ...input,
  });
  return { tools, declaredResultTools };
}

/** Compose this with transcription completion after the visit association is known. Failures remain explicit outcomes. */
export function createRecapCompletion(ports: RecapCompletionPorts) {
  return async (
    sourceId: string,
    segments: readonly TranscriptEvidenceSegment[],
    signal: AbortSignal,
  ) => {
    let outcome: RecapCompletionOutcome;
    const loaded = await observePreparation(
      () =>
        ports.loadInput(sourceId, latestRecapTranscript(sourceId, segments)),
      signal,
    );
    if (loaded.cancelled || signal.aborted) outcome = { status: 'cancelled' };
    else if (!loaded.value) outcome = { status: 'not_linked' };
    else {
      const parsed = RecapInputSchema.safeParse(loaded.value);
      const selected =
        !parsed.success ||
        parsed.data.recordingSourceId !== sourceId ||
        !parsed.data.questions.length
          ? null
          : await observePreparation(
              ports.resolveSelected ?? resolveSelectedAiProvider,
              signal,
            );
      if (signal.aborted || selected?.cancelled)
        outcome = { status: 'cancelled' };
      else if (!parsed.success || parsed.data.recordingSourceId !== sourceId)
        outcome = { status: 'invalid_input' };
      else if (!parsed.data.questions.length)
        outcome = { status: 'no_questions' };
      else if (!selected || selected.cancelled)
        outcome = { status: 'cancelled' };
      else if (selected.value.status === 'selection-required')
        outcome = { status: 'selection_required' };
      else if (selected.value.status !== 'ready')
        outcome = { status: 'unavailable', errorCode: 'provider_unavailable' };
      else {
        const port = transcriptRecapPort(selected.value);
        const ready = selected.value;
        let input = parsed.data;
        const readCurrentInput = async () => {
          if (ready.onDeviceSelectionWitness?.isCurrent() === false)
            return null;
          const current = RecapInputSchema.safeParse(
            await ports.loadCurrent(sourceId),
          );
          return current.success ? current.data : null;
        };
        const isCurrent = async (snapshot: RecapInput) => {
          const current = await readCurrentInput();
          return (
            current !== null &&
            recapSourceState(snapshot, current) === 'current'
          );
        };
        const scope = {
          sourceKinds: ['personal_record' as const],
          sourceIds: [sourceId],
        };
        // The shared builder decides the tools, as for every AI feature
        // (#3937). Only this recording's transcript can be read; the recap
        // runs without a prompt and offers no save.
        const data = port.errorCode
          ? undefined
          : await observePreparation(
              ports.localData ?? openRecordingReviewData,
              signal,
            );
        if (port.errorCode)
          outcome = { status: 'unavailable', errorCode: port.errorCode };
        else if (!data || data.cancelled || signal.aborted)
          outcome = { status: 'cancelled' };
        else
          for (;;) {
            outcome = await extractTranscriptRecap({
              ...port,
              ...recapTools({
                toolCalling: port.provider.capabilities.toolCalling === true,
                data: data.value,
                recording: {
                  sourceId,
                  current: () => !signal.aborted,
                  isCurrent: () => isCurrent(input),
                },
              }),
              input,
              consent: ports.consent,
              signal,
              execution: {
                operationRunId: `recap:${sourceId}`,
                providerId: ready.provider.id,
                modelId: ready.modelId,
                recipient: ready.recipient,
                remoteProcessing: ready.remoteProcessing,
                allowedScope: scope,
                // Chunking controls each extraction request, not the total transcript admitted.
                budget: EVIDENCE_WORKFLOW_BUDGET,
                consentScope: {
                  purpose: 'visit_recap',
                  dataCategories: [
                    'selected_recording_transcript',
                    'prepared_visit_questions',
                  ],
                  policyVersion: 'transcript-recap-v1',
                },
              },
              isCurrent,
              readCurrentInput,
            });
            if (signal.aborted) {
              outcome = { status: 'cancelled' };
              break;
            }
            if (
              !['stale_source', 'result', 'no_questions'].includes(
                outcome.status,
              )
            )
              break;
            const observed = await observePreparation(
              readCurrentInput,
              signal,
            ).catch(() => null);
            if (!observed || observed.cancelled || !observed.value) {
              if (outcome.status === 'result')
                outcome = {
                  status: signal.aborted ? 'cancelled' : 'stale_source',
                };
              break;
            }
            const current = observed.value;
            const state = recapSourceState(input, current);
            // Only a verified correction or a wholly replaced question set starts
            // another attempt. Each new payload uses the same selected model and
            // its own consent; a generic refusal is never reinterpreted.
            if (
              state === 'corrected' ||
              (state === 'current' &&
                outcome.status === 'no_questions' &&
                current.questions.length > 0 &&
                currentRecapQuestions(input.questions, current.questions)
                  .length === 0)
            ) {
              input = current;
              continue;
            }
            if (state === 'lost' && outcome.status === 'result')
              outcome = { status: 'stale_source' };
            break;
          }
      }
    }
    await ports.onOutcome(outcome, signal);
    return outcome;
  };
}
