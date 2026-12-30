import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import type { SqlDatabase } from '@orot/storage';
import { markSettingsOnlyExecutionConsent } from '../../../agent/execution/settingsOnlyExecutionConsent';
import {
  conversationToolDeclarations,
  conversationToolIds as ids,
} from '../../../conversationTools/conversationToolDeclarations';
import { runRagConversationTurn } from '../../../ragConversation/service';
import type { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { confirmAuthoredMemoryTerminal } from '../../../storage/conversationAuthoredMemoryTerminal';
import { saveConversationHealthHistory } from '../../../storage/conversationHealthHistory';
import { recoverConversationHealthHistoryResult } from '../../../storage/recoverConversationHealthHistory';
import { createConversationSummaryIntegration } from '../conversationSummaryIntegration';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { AiFeatureLocalData } from '../localData';
import { createRagConversationService } from '../ragConversationService';
import { apple, localData } from './featureServiceFixtures';

const saves = new Set<string>(
  Object.values(conversationToolDeclarations)
    .filter(tool => tool.kind === 'action')
    .map(tool => tool.id),
);
export const modelReply = 'Untrusted claim that this was remembered.';

export type SaveCall = Readonly<{
  name: string;
  arguments: Readonly<Record<string, string>>;
}>;

/** The shipping integration and service over a test database, with a synthetic
 * model that proposes `statement` or makes `call` once it is offered, or only
 * replies without one. `calls` are made in order, one in each response. */
export function rememberingModel(input: {
  readonly providerId: string;
  readonly statement?: string;
  readonly call?: SaveCall;
  readonly calls?: readonly SaveCall[];
  /** Every save is listed from the first message on, so the model keeps its
   * call until `renewCall` marks the request it belongs to. */
  readonly holdCall?: boolean;
  /** Runs each time the model is asked, before it answers, with whether this
   * request lets the model choose an ordinary memory. */
  readonly onAsk?: (choosesMemory: boolean) => void | Promise<void>;
  /** Runs when the model makes its call with this ordinal. */
  readonly onCall?: (ordinal: number) => void;
  /** Local data beyond the saves, such as a repository that reads them back. */
  readonly data?: Partial<AiFeatureLocalData>;
  readonly consent?: false;
  /** This model cannot call tools; its answer itself marks the statement. */
  readonly marksInAnswer?: true;
  /** Answers the permission question before each request to the model. */
  readonly authorize?: () => Promise<'authorized'>;
  /** Permission comes only from Settings, as in the app; no turn ever asks. */
  readonly settingsConsent?: true;
  /** The model writes its answer in parts and stops here after the first one. */
  readonly onStreaming?: () => Promise<void>;
  readonly database: SqlDatabase;
  readonly storage: ReturnType<typeof createConversationArtifactStorage>;
}) {
  const { providerId, statement, database, storage } = input;
  const { calls = input.call ? [input.call] : [] } = input;
  const planned =
    !calls.length && statement
      ? [{ name: ids.currentStatement, arguments: { statement } }]
      : calls;
  let held = input.holdCall === true;
  let made = 0;
  const steps: string[] = [];
  const offered: string[][] = [];
  const generate = jest.fn(async (sent: LanguageModelRequest) => {
    steps.push('model');
    const names = (sent.tools ?? []).map(tool => tool.name);
    await input.onAsk?.(
      names.includes(ids.ordinaryMemory) ||
        JSON.stringify(sent).includes('rememberCurrentStatement'),
    );
    offered.push(names.filter(name => saves.has(name)).sort());
    const call = held ? undefined : planned[made];
    if (call && names.includes(call.name)) {
      made += 1;
      input.onCall?.(made);
      return providerSuccess({
        text: modelReply,
        finishReason: 'tool_calls' as const,
        toolCalls: [{ id: `save-call-${made}`, ...call }],
      });
    }
    return providerSuccess({
      text: JSON.stringify({
        type: 'result',
        value: {
          answerKind: 'conversation',
          answer: modelReply,
          ...(input.marksInAnswer && { rememberCurrentStatement: true }),
        },
        citations: [],
      }),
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
        const reply = await generate(sent);
        if (!reply.ok) throw new Error('This model always answers.');
        const { text } = reply.value;
        yield providerSuccess({
          type: 'text_delta' as const,
          text: text.slice(0, -4),
        });
        await onStreaming();
        yield providerSuccess({
          type: 'completed' as const,
          response: reply.value,
        });
      },
    }),
    capabilities: {
      ...apple.provider.capabilities,
      streaming: onStreaming !== undefined,
      toolCalling: !input.marksInAnswer,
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
    ...input.data,
    openConversationArtifactStorage: async () => storage,
    saveConversationHistory: (
      save: Parameters<typeof saveConversationHealthHistory>[1],
      signal: AbortSignal,
    ) => {
      steps.push('save');
      return saveConversationHealthHistory(database, save, signal);
    },
    recoverConversationHistoryResult: (
      save: Parameters<typeof recoverConversationHealthHistoryResult>[1],
      signal: AbortSignal,
      stoppedAfterWrite?: boolean,
    ) =>
      recoverConversationHealthHistoryResult(
        database,
        save,
        signal,
        stoppedAfterWrite,
      ),
    confirmAuthoredMemoryTerminal: (
      save: Parameters<typeof confirmAuthoredMemoryTerminal>[1],
      signal: AbortSignal,
    ) => confirmAuthoredMemoryTerminal(database, save, signal),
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
  /** Lets the model make its call, once more for a repeated request. */
  const renewCall = () => {
    held = false;
    made = 0;
  };
  return {
    sendRagMessage,
    generate,
    steps,
    offered,
    search,
    model,
    registry,
    renewCall,
  };
}
