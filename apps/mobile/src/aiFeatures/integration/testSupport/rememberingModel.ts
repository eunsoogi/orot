import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { markSettingsOnlyExecutionConsent } from '../../../agent/execution/settingsOnlyExecutionConsent';
import type { ProposedChangeFields } from '../../../conversationTools/changeDeclaration';
import { runRagConversationTurn } from '../../../ragConversation/service';
import type { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createConversationSummaryIntegration } from '../conversationSummaryIntegration';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { AiFeatureLocalData } from '../localData';
import { createRagConversationService } from '../ragConversationService';
import { apple, localData } from './featureServiceFixtures';

export const modelReply = 'Untrusted claim that this was remembered.';

export type ModelToolCall = Readonly<{
  name: string;
  arguments: Readonly<Record<string, string>>;
}>;

/** What a model proposes to keep of the person's own words. */
export const savedWords = (
  words: string,
  text = words,
): ProposedChangeFields => ({
  action: 'save',
  item: 'memory',
  target: '',
  from: words,
  text,
});

/** The shipping integration and service over a test database, with a synthetic
 * model. It makes `calls` in order, one in each response, and then answers with
 * the `changes` that it proposes when the request lets it propose any. */
export function rememberingModel(input: {
  readonly providerId: string;
  readonly changes?:
    | readonly ProposedChangeFields[]
    | ((sent: LanguageModelRequest) => readonly ProposedChangeFields[]);
  readonly calls?: readonly ModelToolCall[];
  readonly reply?: string | ((sent: LanguageModelRequest) => string);
  /** Runs each time the model is asked, before it answers, with whether this
   * request lets the model propose a change. */
  readonly onAsk?: (proposes: boolean) => void | Promise<void>;
  /** Runs when the model makes its call with this ordinal. */
  readonly onCall?: (ordinal: number) => void;
  /** Local data beyond the saves, such as a repository that reads them back. */
  readonly data?:
    Partial<AiFeatureLocalData> | (() => Partial<AiFeatureLocalData>);
  readonly consent?: false;
  /** This model cannot call tools. */
  readonly withoutTools?: true;
  /** Answers the permission question before each request to the model. */
  readonly authorize?: () => Promise<'authorized' | 'renewal_required'>;
  /** Permission comes only from Settings, as in the app; no turn ever asks. */
  readonly settingsConsent?: true;
  /** The model writes its answer in parts and stops here after the first one. */
  readonly onStreaming?: () => Promise<void>;
  /** Route the synthetic reply through a provider's real response adapter. */
  readonly receiveResponse?: (
    sent: LanguageModelRequest,
    text: string,
  ) => ReturnType<NonNullable<typeof apple.provider.generate>>;
  readonly storage: ReturnType<typeof createConversationArtifactStorage>;
}) {
  const { providerId, storage, calls = [], reply = modelReply } = input;
  let made = 0;
  const steps: string[] = [];
  /** For each request, whether it let the model propose a change. */
  const offered: boolean[] = [];
  const generate = jest.fn(async (sent: LanguageModelRequest) => {
    steps.push('model');
    const names = (sent.tools ?? []).map(tool => tool.name);
    const proposes = JSON.stringify(sent).includes('In changes, keep lasting');
    await input.onAsk?.(proposes);
    offered.push(proposes);
    const call = calls[made];
    if (call && names.includes(call.name)) {
      made += 1;
      input.onCall?.(made);
      return providerSuccess({
        text: '',
        finishReason: 'tool_calls' as const,
        toolCalls: [{ id: `call-${made}`, ...call }],
      });
    }
    const changes =
      typeof input.changes === 'function' ? input.changes(sent) : input.changes;
    const response = JSON.stringify({
      type: 'result',
      value: {
        answerKind: 'conversation',
        answer: typeof reply === 'function' ? reply(sent) : reply,
        ...(input.receiveResponse && { a2uiFrames: [] }),
        ...(proposes && changes?.length && { changes }),
      },
      citations: [],
    });
    if (proposes && input.receiveResponse)
      return input.receiveResponse(sent, response);
    return providerSuccess({
      text: response,
      finishReason: 'complete' as const,
      toolCalls: [],
    });
  });
  const onDevice = providerId === apple.provider.id;
  const { onStreaming } = input;
  const provider = {
    ...apple.provider,
    id: providerId,
    generate,
    ...(onStreaming && {
      async *stream(sent: LanguageModelRequest) {
        const sentBack = await generate(sent);
        if (!sentBack.ok) throw new Error('This model always answers.');
        const { text } = sentBack.value;
        yield providerSuccess({
          type: 'text_delta' as const,
          text: text.slice(0, -4),
        });
        await onStreaming();
        yield providerSuccess({
          type: 'completed' as const,
          response: sentBack.value,
        });
      },
    }),
    capabilities: {
      ...apple.provider.capabilities,
      streaming: onStreaming !== undefined,
      toolCalling: !input.withoutTools,
    },
  };
  const model = { providerId, modelId: apple.modelId };
  const consent = {
    authorize: async () =>
      input.consent === false
        ? ('renewal_required' as const)
        : ((await input.authorize?.()) ?? ('authorized' as const)),
  };
  if (input.settingsConsent) markSettingsOnlyExecutionConsent(consent);
  const search = jest.fn();
  const registry = new LocalEvidenceReferenceRegistry();
  const selectedAi = async () => ({
    status: 'ready' as const,
    selection: model,
    option: onDevice
      ? apple
      : {
          ...apple,
          provider,
          privacyBoundary: 'selected-context-remote' as const,
        },
    provider,
    modelId: model.modelId,
    recipient: 'Synthetic model',
    remoteProcessing: !onDevice,
  });
  const loadData = async () => ({
    ...localData([]).data,
    ...(typeof input.data === 'function' ? input.data() : input.data),
    openConversationArtifactStorage: async () => storage,
  });
  const { sendRagMessage } = createConversationSummaryIntegration({
    consent,
    dependencies: {},
    loadData: loadData as never,
    selectedAi,
    registry,
    loadSavedVisitQuestions: jest.fn(),
    sendRagMessage: createRagConversationService({
      selectedAi,
      consent,
      queryConsent: { authorize: async () => 'authorized' as const },
      externalEvidence: { search },
      registry,
      loadLocalData: loadData as never,
      ragRunner: runRagConversationTurn,
    }),
  });
  return {
    sendRagMessage,
    generate,
    steps,
    offered,
    search,
    model,
    registry,
  };
}
