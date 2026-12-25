import {
  runOwnedLiveGraphTool,
  type LiveToolCall,
  type OwnedLiveGraphToolOptions,
} from '@orot/agent-runtime';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import { executionOptions } from '../aiFeatures/integration/featureServiceExecution';
import { prepareConversationMutation } from '../aiFeatures/integration/prepareConversationMutation';
import { conversationToolIds as ids } from '../conversationTools/conversationToolDeclarations';
import type { confirmHistorySave } from '../ragConversation/confirmHistorySave';
import type { RagConversationObserver } from '../ragConversation/conversationObserver';
import type { GroundedRagAnswer } from '../ragConversation/task';
import { UnwrittenSaveError } from '../storage/unwrittenSave';
import {
  liveGeneratedTargets,
  type LiveConversation,
} from './liveGeneratedTargets';
import type { LiveCallSaves } from './liveCallSaves';
import type { LiveSaveOutcome } from './liveSaveCatalog';
import { bindLiveSaveConfirmation } from './liveSaveConfirmation';
import { runLiveHeardAnswerSave } from './runLiveHeardAnswerSave';

/** One admitted save call and the store the app opened for it. */
export type LiveStoredSave = Readonly<{
  call: LiveToolCall;
  data: AiFeatureLocalData;
}>;

export type LiveStoredSaveResult = Readonly<{
  status: 'stored_save';
  call: LiveToolCall;
  outcome: LiveSaveOutcome;
}>;

/** The stored original this tool can save, from the displayed conversation
 * alone. The model's arguments never choose it. */
function storedOriginal(toolId: string, observer: RagConversationObserver) {
  const { reportBookmark: report, archivedAnswerMemoryTarget: archived } =
    observer;
  const daily = report?.kind === 'daily-report';
  switch (toolId) {
    case ids.answer:
      return archived === undefined
        ? observer.retainedHistory?.at(-1)?.id
        : archived?.id;
    case ids.dailyReport:
      return daily ? report.artifactId : undefined;
    case ids.healthSummary:
      return daily ? undefined : report?.artifactId;
    case ids.possibilities:
      return observer.possibilityBookmark?.artifactId;
    case ids.visitQuestions:
      return observer.visitQuestionsBookmark?.artifactId;
  }
}

const receipts = new Set<string>([
  'saved',
  'already_saved',
  'generated-report',
]);

/** Save the original a call refers to: the answer just heard, or a stored one
 * through the same action, proof and terminal receipt as a typed request. The app resolves the original, the
 * user approves it on screen, and every path reports what really happened. */
export async function runLiveStoredSave(input: {
  readonly graph: OwnedLiveGraphToolOptions<GroundedRagAnswer>;
  readonly save: LiveStoredSave;
  readonly confirm?: typeof confirmHistorySave;
  readonly conversation?: LiveConversation;
  readonly protectedDataAvailable: () => Promise<boolean>;
  readonly saves: LiveCallSaves;
}): Promise<LiveStoredSaveResult> {
  const { graph, conversation, confirm, saves } = input;
  const { uncertain } = saves;
  const { call, data } = input.save;
  const { workflow, signal } = graph;
  const settled = (outcome: LiveSaveOutcome) =>
    ({ status: 'stored_save', call, outcome }) as const;
  // Every save reads the request, so the words around it never count as an
  // answer. Only the answer save can mean what was just heard.
  const answer = await saves.answerAtRequest();
  if (call.name === ids.answer && answer.kind !== 'stored')
    return settled(
      answer.kind === 'heard'
        ? await runLiveHeardAnswerSave({ ...input, answer })
        : 'nothing_to_save',
    );
  const lease = conversation?.store.savedReportLease(conversation.sessionId);
  if (!conversation || !confirm) return settled('not_saved');
  if (!lease) return settled('nothing_to_save');
  const { provider, execution } = workflow;
  const { modelId, recipient, remoteProcessing } = execution;
  const model = { providerId: provider.id, modelId };
  const approval = bindLiveSaveConfirmation({
    signal,
    current: () => graph.current() && graph.utterance.current(),
    confirm,
    protectedDataAvailable: input.protectedDataAvailable,
  });
  let targets: ReturnType<typeof liveGeneratedTargets> | undefined;
  let prepared:
    Awaited<ReturnType<typeof prepareConversationMutation>> | undefined;
  let dispatched = false;
  let committed = false;
  let original: string | undefined;
  try {
    if (!(await approval.reprove())) return settled('not_saved');
    targets = liveGeneratedTargets(
      conversation,
      {
        retentionSession: lease,
        // A call has no retained request; its challenge identifies the save.
        retentionRequestId: 'live-save:' + call.challengeId,
        expectedVoiceSelection: model,
        confirmHistorySave: approval.confirmHistorySave,
        templateProposalOwner: {
          ...model,
          current: approval.current,
          recheck: async check => !check.aborted && (await approval.reprove()),
          watch(retire) {
            const aborted = () => retire();
            signal.addEventListener('abort', aborted, { once: true });
            return () => signal.removeEventListener('abort', aborted);
          },
        },
      },
      signal,
      approval.current,
    );
    const { observer } = targets;
    const id = storedOriginal(call.name, observer);
    if (!id)
      return settled(approval.current() ? 'nothing_to_save' : 'not_saved');
    original = JSON.stringify([call.name, id]);
    if (uncertain.has(original)) return settled('unknown');
    const registry = new LocalEvidenceReferenceRegistry();
    const selected = {
      status: 'ready',
      selection: model,
      option: {
        provider,
        modelId,
        displayName: provider.displayName,
        privacyBoundary: 'selected-context-remote',
        availability: { status: 'available' },
      },
      provider,
      modelId,
      recipient,
      remoteProcessing,
    } as const;
    prepared = await prepareConversationMutation(signal, {
      baseExecution: executionOptions({
        selected,
        operationRunId: execution.operationRunId,
        consent: workflow.consent,
        registry,
        tools: [],
        consentPurpose: 'record_conversation',
      }),
      photo: undefined,
      photoEvidence: undefined,
      selected,
      data,
      registry,
      observer,
      question: '',
      history: {
        messages: [],
        reports: [],
        references: [],
        sources: [],
        priorTurns: [],
        // Admits the displayed original only; storage reopens and proves it.
        historicalDialogueParents: [{ id, createdAt: '' }],
        omitted: false,
        excludedQuestions: [],
      },
    });
    const { execution: bound } = prepared;
    if (!('actions' in bound)) return settled('not_saved');
    const action = bound.actions.find(item => item.id === call.name);
    if (!action || !approval.current()) return settled('not_saved');
    await runOwnedLiveGraphTool({
      ...graph,
      current: approval.current,
      workflow: {
        ...workflow,
        confirmTerminalLocalAction: bound.confirmTerminalLocalAction,
        actions: [
          {
            ...action,
            async execute(operation) {
              dispatched = true;
              try {
                const batch = await action.execute(operation);
                committed = true;
                return batch;
              } catch (error) {
                if (error instanceof UnwrittenSaveError) dispatched = false;
                throw error;
              }
            },
          },
        ],
        beforeLocalAction: approval.guard(workflow.beforeLocalAction),
      },
    });
  } catch {
    // The receipt below, not the failure, decides what may be claimed.
  } finally {
    prepared?.disposeAnswerMemory();
    targets?.close();
    approval.dispose();
  }
  if (prepared && receipts.has(prepared.memorySaved())) return settled('saved');
  // An interruption skips the final readback, but the writer returned only
  // after its commit, so the original is stored.
  if (committed && signal.aborted) return settled('saved');
  if (!dispatched || !original) return settled('not_saved');
  uncertain.add(original);
  return settled('unknown');
}
