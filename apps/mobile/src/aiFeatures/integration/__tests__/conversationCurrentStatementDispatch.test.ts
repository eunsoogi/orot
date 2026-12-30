import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';
import { conversationMutationExecution } from '../conversationMutationExecution';
import { createConversationSummaryIntegration } from '../conversationSummaryIntegration';
const statement = 'I keep a separate drawing journal for each project.';
const cue = statement + ' Please remember this.';
const session = { id: 'synthetic-memory-session', version: 3 };
const current = () => true;
const signal = new AbortController().signal;
const modelId = 'synthetic-apple-model';
const reportKind = [
  'selected-summary',
  'preceding-summary',
  'preceding-daily-report',
  'preceding-possibilities',
] as const;
type Mutation = Parameters<typeof conversationMutationExecution>[0];
function composedActions({
  execution,
}: ReturnType<typeof conversationMutationExecution>) {
  if (!('actions' in execution)) throw new Error('Expected text actions');
  return execution.actions;
}
function setup(
  kind: (typeof reportKind)[number],
  providerId: string = APPLE_PROVIDER_ID,
) {
  const select = jest.fn();
  const consent = jest.fn();
  const reads = jest.fn();
  const previousReport = { artifactId: 'old-report', lease: session, current };
  const proof = {
    providerId,
    modelId,
    current,
    recheck: async () => true,
    watch: () => () => {},
  };
  const observer: RagConversationObserver = {
    inputOrigin: 'composer',
    expectedConversationModel: { providerId, modelId, isCurrent: current },
    templateProposalOwner: proof,
    retentionSession: session,
    retentionRequestId: 'synthetic-current-source',
    ...(kind === 'preceding-possibilities'
      ? {
          possibilityBookmark: {
            ...previousReport,
            createdAt: '2035-01-01T00:00:00Z',
            sameTarget: () => true,
            confirmProtected: reads,
          },
        }
      : {
          reportBookmark: {
            ...previousReport,
            ...(kind === 'preceding-daily-report'
              ? { kind: 'daily-report' as const }
              : {}),
            ...(kind === 'selected-summary'
              ? {
                  section: {
                    revision: 'old',
                    signal,
                    current,
                    confirmProtected: reads,
                  },
                }
              : {}),
          },
        }),
  };
  const selected = {
    status: 'ready',
    provider: {
      id: providerId,
      capabilities: { toolCalling: true },
      generate: jest.fn(),
    },
    modelId,
    option: {},
    remoteProcessing: providerId !== APPLE_PROVIDER_ID,
  } as unknown as Mutation['selected'];
  const compose = (question: string, owner = observer) =>
    conversationMutationExecution({
      baseExecution: {
        execution: { operationRunId: 'current-request' },
      } as Mutation['baseExecution'],
      photo: undefined,
      photoEvidence: undefined,
      selected,
      data: {
        openConversationArtifactStorage: reads,
      } as unknown as Mutation['data'],
      registry: { resolve: reads } as unknown as Mutation['registry'],
      observer: owner,
      question,
      history: {
        references: [],
        priorTurns: [],
        protectedAuthoredSources: [
          {
            id: 'older-user-source',
            createdAt: '2034-12-31T00:00:00Z',
            question: 'An older synthetic note.',
          },
        ],
        historicalDialogueParents: [],
      } as unknown as Mutation['history'],
      remoteMemory: true,
    });
  const observed: ReturnType<typeof composedActions>[] = [];
  const forward = jest.fn(async (question, _history, _signal, owner) => {
    observed.push(composedActions(compose(question, owner)));
    return { status: 'answer', answer: 'Synthetic', citations: [] } as const;
  });
  const { sendRagMessage } = createConversationSummaryIntegration({
    consent: { authorize: consent },
    dependencies: {},
    loadData: reads,
    selectedAi: select,
    registry: { resolve: reads } as unknown as Mutation['registry'],
    sendRagMessage: forward as unknown as Parameters<
      typeof createConversationSummaryIntegration
    >[0]['sendRagMessage'],
    loadSavedVisitQuestions: reads,
  });
  return {
    sendRagMessage,
    observer,
    selected,
    forward,
    observed,
    compose,
    select,
    consent,
    reads,
  };
}
test.each(
  [APPLE_PROVIDER_ID, 'synthetic-tools'].flatMap(providerId =>
    reportKind.map(kind => [providerId, kind] as const),
  ),
)(
  'on %s a request to remember a statement reaches the model with every save, also after the %s original',
  async (providerId, kind) => {
    const f = setup(kind, providerId);
    const earlier = [
      { role: 'assistant' as const, content: 'Previous synthetic reply' },
    ];
    await f.sendRagMessage(cue, earlier, signal, f.observer);
    expect(f.forward).toHaveBeenCalledTimes(1);
    expect(f.forward).toHaveBeenCalledWith(
      cue,
      earlier,
      signal,
      expect.objectContaining({
        memoryCommand: true,
        suppressContextualOpening: true,
      }),
    );
    // The statement itself is kept from the answer, not by one of these.
    expect(f.observed[0]!.map(action => action.id)).toEqual(
      composedActions(f.compose('Which day is it today?')).map(
        action => action.id,
      ),
    );
    expect(f.reads).not.toHaveBeenCalled();
  },
);

test('a refused source cannot negotiate the selected Health Summary', async () => {
  const f = setup('selected-summary');
  await expect(
    f.sendRagMessage(
      'I do not want this saved. Please remember this.',
      [],
      signal,
      f.observer,
    ),
  ).resolves.toMatchObject({
    status: 'failure',
    kind: 'protected_memory_not_saved',
  });
  expect([
    ...f.forward.mock.calls,
    ...f.select.mock.calls,
    ...f.consent.mock.calls,
  ]).toEqual([]);
});
