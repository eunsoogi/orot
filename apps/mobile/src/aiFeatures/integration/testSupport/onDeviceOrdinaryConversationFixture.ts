import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { t } from '../../../i18n';
import { createAiFeatureServices } from '../featureServices';
import { localData, selectionStore } from './featureServiceFixtures';
import { onDeviceModel, type longSession } from './onDeviceConversationFixture';

/**
 * Drives an ordinary composer send (explicit ordinary conversation entry)
 * through the real answer serializer with a stub model, so a test can read
 * the final provider messages and the user-facing omission notice. Summary
 * requests are told apart by their fixed instruction. Synthetic data only.
 */
export const omissionNotice = t(
  'ragConversation.conversation.priorDialogueOmitted',
);

const isSummaryRequest = (request: LanguageModelRequest) =>
  JSON.stringify(request.messages).includes('You condense the earlier');

const answerResult = JSON.stringify({
  type: 'result',
  value: { answerKind: 'conversation', answer: '천만에요!', a2uiFrames: [] },
  citations: [],
});

export function ordinaryConversation(
  target: Awaited<ReturnType<typeof longSession>>,
  options: {
    readonly window?: number;
    /** Summary text for a summary request; a short fixed text by default. */
    readonly summary?: (request: LanguageModelRequest) => string;
    /** Selected option override, for example Private Cloud Compute. */
    readonly select?: (
      base: ReturnType<typeof onDeviceModel>['option'],
    ) => ReturnType<typeof onDeviceModel>['option'];
  } = {},
) {
  const model = onDeviceModel(options.window);
  const answers: LanguageModelRequest[] = [];
  const summaries: LanguageModelRequest[] = [];
  model.modelGenerate.mockImplementation(
    async (request: LanguageModelRequest) => {
      const summary = isSummaryRequest(request);
      (summary ? summaries : answers).push(request);
      return providerSuccess({
        text: summary
          ? (options.summary?.(request) ?? 'Synthetic covered summary.')
          : answerResult,
        finishReason: 'complete',
        toolCalls: [],
      });
    },
  );
  const option = options.select?.(model.option) ?? model.option;
  const authorize = jest.fn(async () => 'authorized' as const);
  const services = createAiFeatureServices(
    { authorize },
    {
      selectedAi: {
        selectionStore: selectionStore({
          providerId: option.provider.id,
          modelId: option.modelId,
        }),
        loadAppleOption: async () => model.option,
        loadPccOption: async () => option as never,
      },
      loadLocalData: async () => ({
        ...localData([]).data,
        openConversationArtifactStorage: async () => target.storage,
      }),
      externalQueryConsent: { authorize: async () => 'denied' },
      externalEvidence: { search: async () => ({ status: 'empty' }) },
    },
  );
  return {
    authorize,
    summaries,
    answers,
    model,
    async send() {
      const before = summaries.length;
      const outcome = await services.sendRagMessage(
        '고마워요.',
        [],
        new AbortController().signal,
        {
          inputOrigin: 'composer',
          suppressContextualOpening: true,
          retentionSession: target.session,
        },
        { intent: 'conversation', entryKey: 'ordinary' },
      );
      return {
        outcome,
        /** Final answer-request messages as JSON text. */
        wire: JSON.stringify(answers.at(-1)?.messages ?? []),
        calls: summaries.length - before,
        notice:
          outcome.status === 'answer' &&
          outcome.answer.includes(omissionNotice),
      };
    },
  };
}
