import {
  displayedOriginal,
  storedSaveOriginal,
  type StoredSaveOriginal,
} from '../../../storage/testSupport/storedSaveOriginals';
import { providerSuccess } from '@orot/model-runtime';
import {
  generatedSaveDeclarations,
  type GeneratedSaveToolId,
} from '../../../conversationTools/generatedSaveDeclarations';
import { retainedHistoryTurns } from '../../../ragConversation/conversationHistoryPayload';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';
import { captureGeneratedBookmarks } from '../../../ragConversation/semanticReportBookmarkSender';
import { runRagConversationTurn } from '../../../ragConversation/service';
import type { departingApp } from '../../../ragConversation/testSupport/departingApp';
import { requestInDepartingApp } from '../../../ragConversation/testSupport/requestInDepartingApp';
import { speakOverConversation } from '../../../voiceConversation/testSupport/speakOverConversation';
import { createConversationSummaryIntegration } from '../conversationSummaryIntegration';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createRagConversationService } from '../ragConversationService';
import { currentModelOwner } from './currentModelOwner';
import { apple, localData } from './featureServiceFixtures';

const question = 'Could you keep the preceding one for next time?';

/** A typed or spoken request through the shipping integration and service, with a
 * synthetic model that only names the save and its opaque target. */
export async function typedGeneratedSave(
  tool: GeneratedSaveToolId,
  providerId: string,
  options: {
    request?: string;
    nothingStored?: boolean;
    /** Runs after the save was offered and before it is written. */
    meanwhile?: (
      original: StoredSaveOriginal,
      view: ReturnType<typeof displayedOriginal>,
      retireRun: () => void,
    ) => unknown;
    /** Runs while the model still answers, before it makes the call. */
    whileModelAnswers?: () => void;
    /** Runs the request under the leases of this app. */
    app?: ReturnType<typeof departingApp>;
    approve?: boolean;
    spoken?: true;
    /** The proof an already mounted conversation gave this send. */
    owner?: RagConversationObserver['templateProposalOwner'];
  } = {},
) {
  const original = await storedSaveOriginal(tool);
  const { storage, session } = original;
  try {
    const view = displayedOriginal(original);
    if (options.nothingStored) view.show([]);
    const request = {
      id: 'current-request',
      question: options.request ?? question,
      createdAt: '2035-02-01T00:00:00.000Z',
    };
    await storage.startRequest({
      ...request,
      sessionId: session.id,
      sessionVersion: session.version,
    });
    const { parameters } = generatedSaveDeclarations.find(
      ({ name }) => name === tool,
    )!;
    let ownsRun = true;
    const meanwhile = () =>
      options.meanwhile?.(original, view, () => {
        ownsRun = false;
      });
    // The visit questions link asks nothing on a typed request; there its original
    // changes while the model answers instead of during the confirmation.
    const asks = options.spoken || tool !== 'remember-visit-questions';
    const generate = jest.fn(async () => {
      options.whileModelAnswers?.();
      if (!asks) await meanwhile();
      return providerSuccess({
        text: 'Untrusted provider prose.',
        finishReason: 'tool_calls' as const,
        toolCalls: [
          {
            id: 'save-call',
            name: tool,
            arguments: { target: parameters.properties.target.enum[0] },
          },
        ],
      });
    });
    const provider = {
      ...apple.provider,
      id: providerId,
      generate,
      capabilities: {
        ...apple.provider.capabilities,
        streaming: false,
        toolCalling: true,
      },
    };
    const { modelId } = apple;
    const model = { providerId, modelId };
    const confirm = jest.fn(async () => {
      await meanwhile();
      return options.approve ?? true;
    });
    const held =
      options.app &&
      (await requestInDepartingApp(
        options.app,
        original.database,
        request.question,
      ));
    const signal = held?.signal ?? new AbortController().signal;
    const base: RagConversationObserver = {
      ...(options.spoken ? {} : { inputOrigin: 'composer' as const }),
      suppressContextualOpening: true,
      retentionSession: session,
      retentionRequestId: request.id,
      retainedHistory: retainedHistoryTurns(
        options.nothingStored ? [] : original.messages,
        '',
      ),
      expectedConversationModel: { ...model, isCurrent: () => true },
      templateProposalOwner:
        'owner' in options
          ? options.owner
          : {
              ...currentModelOwner(model),
              current: () => ownsRun,
              recheck: async () => ownsRun,
            },
      confirmHistorySave: confirm,
      ...held?.observer,
    };
    const consent = { authorize: async () => 'authorized' as const };
    const onDevice = providerId === apple.provider.id;
    const registry = new LocalEvidenceReferenceRegistry();
    const selectedAi = async () => ({
      status: 'ready' as const,
      selection: model,
      option: {
        ...apple,
        provider,
        // Shortening history for a small window rereads sources that are not
        // connected here, and is not under test.
        contextWindowTokens: undefined,
        privacyBoundary: onDevice
          ? ('on-device' as const)
          : ('selected-context-remote' as const),
      },
      provider,
      modelId,
      recipient: 'Synthetic service',
      remoteProcessing: !onDevice,
    });
    const loadLocalData = async () => ({
      ...localData([]).data,
      openConversationArtifactStorage: async () => storage,
    });
    const { sendRagMessage } = createConversationSummaryIntegration({
      consent,
      dependencies: {},
      loadData: loadLocalData,
      selectedAi,
      registry,
      loadSavedVisitQuestions: jest.fn(),
      sendRagMessage: createRagConversationService({
        selectedAi,
        consent,
        queryConsent: consent,
        externalEvidence: { search: jest.fn() },
        registry,
        loadLocalData,
        createOperationRunId: () => 'synthetic-typed-save',
        ragRunner: runRagConversationTurn,
      }),
    });
    const type = async () => {
      const capture = captureGeneratedBookmarks(view.store, 1, undefined);
      const observer = capture?.bind(base, signal) ?? base;
      const { question: words } = request;
      const outcome = await sendRagMessage(words, [], signal, observer);
      capture?.close();
      return { outcome, answer: undefined };
    };
    const result = options.spoken
      ? await speakOverConversation({
          store: view.store,
          words: request.question,
          model,
          observer: base,
          signal,
          onSend: sendRagMessage,
        })
      : await type();
    await held?.settle();
    return {
      ...result,
      confirm,
      generate,
      id: original.id,
      saved: await original.saved(),
    };
  } finally {
    original.close();
  }
}
