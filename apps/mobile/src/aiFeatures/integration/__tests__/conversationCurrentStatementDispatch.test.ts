import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';
import { conversationMutationExecution } from '../conversationMutationExecution';
import { createConversationSummaryIntegration } from '../conversationSummaryIntegration';
import { resolveConversationSelection } from '../conversationVoiceSelection';
const statement = 'I keep a separate drawing journal for each project.';
const cue = statement + ' Please remember this.';
const oldCue =
  'The lilac project demo takes place each Friday. Please remember this.';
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
  const sidecar = jest.fn();
  const standing = jest.fn();
  const previousReport = { artifactId: 'old-report', lease: session, current };
  const confirm = jest.fn(async () => false);
  const save = jest.fn();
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
    bindOrdinaryMemorySidecar: sidecar,
    authorizeStandingAuthoredMemory: standing,
    confirmHistorySave: confirm,
    ...(kind === 'preceding-possibilities'
      ? {
          possibilityBookmark: {
            ...previousReport,
            createdAt: '2035-01-01T00:00:00Z',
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
        saveConversationHistory: save,
        recoverConversationHistoryResult: jest.fn(),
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
      standingAuthoredNote: true,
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
    diseaseRunner: reads,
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
    sidecar,
    standing,
    confirm,
    save,
  };
}
test.each(reportKind)(
  'a same-turn reminder cannot select the %s original or earlier user input',
  async kind => {
    const f = setup(kind);
    await f.sendRagMessage(
      cue,
      [{ role: 'assistant', content: 'Previous synthetic reply' }],
      signal,
      f.observer,
    );
    expect(f.forward).toHaveBeenCalledWith(
      cue,
      [],
      signal,
      expect.objectContaining({
        protectedLocalInput: true,
        reportBookmark: undefined,
        possibilityBookmark: undefined,
        archivedAnswerMemoryTarget: null,
      }),
    );
    const actions = f.observed[0] ?? [];
    expect(
      composedActions(f.compose(cue)).map(action => action.id),
    ).toEqual(['remember-current-user-statement']);
    expect(actions.map(action => action.id)).toEqual([
      'remember-current-user-statement',
    ]);
    expect(
      actions[0]?.parseInput({ statement: 'An older synthetic note.' }),
    ).toBeUndefined();
    await expect(actions[0]?.authorize({ statement }, signal)).resolves.toBe(
      false,
    );
    expect(f.confirm).toHaveBeenCalledWith(statement, signal);
    expect(
      [f.select, f.consent, f.reads, f.sidecar, f.standing, f.save].flatMap(
        method => method.mock.calls,
      ),
    ).toEqual([]);
  },
);
test('legacy source grammar retains ordinary report action assembly', () => {
  const f = setup('preceding-summary');
  const actions = composedActions(f.compose(oldCue));
  expect(actions.map(action => action.id)).toEqual(
    expect.arrayContaining([
      'remember-health-summary',
      'remember-prior-user-statement',
    ]),
  );
});
test('the new cue cannot dispatch to a remote owner or to a late changed selection', async () => {
  const f = setup('selected-summary', 'chatgpt-plan:synthetic');
  await expect(
    f.sendRagMessage(cue, [], signal, f.observer),
  ).resolves.toMatchObject({
    status: 'failure',
    kind: 'protected_memory_not_saved',
  });
  expect([
    ...f.forward.mock.calls,
    ...f.select.mock.calls,
    ...f.consent.mock.calls,
  ]).toEqual([]);
  expect(composedActions(f.compose(cue))).toEqual([]);
  await expect(
    resolveConversationSelection(
      { protectedLocalInput: true },
      async () => f.selected,
    ),
  ).resolves.toBeNull();
  expect(f.selected.provider.generate).not.toHaveBeenCalled();
});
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
