import {
  bindOwnedLiveFinalizedRequest,
  runOwnedLiveGraphTool,
} from '@orot/agent-runtime';
import { ragConversationTask } from '../../../ragConversation/task';
import { executionOptions } from '../featureServiceExecution';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';
import { conversationHistoryAction } from '../conversationHistoryAction';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { AiFeatureLocalData } from '../localData';

function fixture(
  question = '그 내용을 건강 기록에 저장해줘',
  prior?: string[],
) {
  const saveConversationHistory = jest.fn(async () => 'saved');
  const recoverConversationHistory = jest.fn<
    Promise<string | undefined>,
    unknown[]
  >(async () => 'saved');
  const confirmHistorySave = jest.fn(async () => true);
  const source = '몇 년 전 수술을 받았던 것 같아요.';
  const entry = {
    id: 'evidence',
    sourceEntryId: 'saved',
    kind: 'note',
    text: source,
    effectiveDate: { status: 'unknown' },
    recordedAt: '2026-11-14T00:00:00Z',
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
  };
  const getEvidence = jest.fn(async () => entry);
  const data = {
    saveConversationHistory,
    recoverConversationHistory,
    recoverConversationHistoryResult: async () => {
      const evidence = JSON.parse(JSON.stringify(entry));
      const id = await recoverConversationHistory();
      return id ? { id, evidence } : undefined;
    },
    manualHistory: { getEvidence },
  } as unknown as AiFeatureLocalData;
  const observer = {
    retentionSession: { id: 'session', version: 1 },
    retentionRequestId: 'request',
    retainedHistory: (prior ?? [source]).map((priorQuestion, i) => ({
      id: i ? `prior-${i}` : 'prior',
      question: priorQuestion,
    })),
    confirmHistorySave,
  };
  const registry = new LocalEvidenceReferenceRegistry();
  const [action] = conversationHistoryAction({
    data,
    observer,
    registry,
    question,
    admittedQuestions: prior ?? [source],
  });
  return {
    entry,
    registry,
    getEvidence,
    action,
    source,
    confirmHistorySave,
    saveConversationHistory,
    recoverConversationHistory,
  };
}
const signal = new AbortController().signal;
const request = (input: { userMessage: string }) => ({
  input,
  signal,
  operationRunId: 'run',
  operationKey: 'tool:1',
});

test('model selection of an admitted prior user message saves only after local confirmation', async () => {
  const { action, source, confirmHistorySave, saveConversationHistory } =
    fixture();
  const input = { userMessage: source };
  expect(action.parseInput(input)).toEqual(input);
  expect(await action.authorize(input, signal)).toBe(true);
  expect(confirmHistorySave).toHaveBeenCalledWith(source, signal);
  expect((await action.execute(request(input))).items).toHaveLength(1);
  expect(saveConversationHistory).toHaveBeenCalledWith(
    expect.objectContaining({
      requestId: 'request',
      approvedSource: { requestId: 'prior', text: source },
    }),
    signal,
  );
  await expect(action.execute(request(input))).rejects.toThrow(
    'fresh user decision',
  );
});

test('does not infer or strip the source of an explicit command', async () => {
  const question = '과거 건강 기록으로 저장해: 작년에 수술했어요.';
  const { action, confirmHistorySave, saveConversationHistory } =
    fixture(question);
  const input = { userMessage: question };
  expect(action.parseInput(input)).toBeUndefined();
  expect(await action.authorize(input, signal)).toBe(false);
  expect(confirmHistorySave).not.toHaveBeenCalled();
  expect(saveConversationHistory).not.toHaveBeenCalled();
});

test('rejects invented text, partial quotes, assistant answers, denial and cancelled grants', async () => {
  const { action, source, confirmHistorySave, saveConversationHistory } =
    fixture();
  for (const userMessage of [
    '수술을 받았어요.',
    'AI thinks this is a diagnosis.',
    source.slice(5),
  ])
    expect(action.parseInput({ userMessage })).toBeUndefined();
  confirmHistorySave.mockResolvedValue(false);
  expect(await action.authorize({ userMessage: source }, signal)).toBe(false);
  await expect(
    action.execute(request({ userMessage: source })),
  ).rejects.toThrow();
  const controller = new AbortController();
  controller.abort();
  expect(
    await action.authorize({ userMessage: source }, controller.signal),
  ).toBe(false);
  expect(saveConversationHistory).not.toHaveBeenCalled();
});

test('current full source wins over identical prior messages after confirmation', async () => {
  const question = '작년에 수술했어요.';
  const { action, confirmHistorySave, saveConversationHistory } = fixture(
    question,
    [question, question],
  );
  const input = { userMessage: question };
  expect(action.parseInput(input)).toEqual(input);
  expect(await action.authorize(input, signal)).toBe(true);
  await action.execute(request(input));
  expect(confirmHistorySave).toHaveBeenCalledWith(question, signal);
  expect(saveConversationHistory).toHaveBeenCalledWith(
    expect.objectContaining({
      approvedSource: { requestId: 'request', text: '작년에 수술했어요.' },
    }),
    signal,
  );
});

test('ambiguous repeated prior wording and referential commands cannot be stored as facts', async () => {
  const { action: ambiguousAction } = fixture(undefined, [
    '예전에 수술했어요.',
    '예전에 수술했어요.',
  ]);
  expect(
    ambiguousAction.parseInput({ userMessage: '예전에 수술했어요.' }),
  ).toBeUndefined();
  for (const question of [
    '그 내용을 건강 기록에 저장해줘',
    '이 내용을 기억해줘',
    '그것을 기억해 줘',
    '과거 건강 기록으로 저장해: 이거',
  ]) {
    const { action, saveConversationHistory } = fixture(question);
    expect(action.parseInput({ userMessage: question })).toBeUndefined();
    expect(await action.authorize({ userMessage: question }, signal)).toBe(
      false,
    );
    expect(saveConversationHistory).not.toHaveBeenCalled();
  }
});

test('recovery without original evidence never executes a write', async () => {
  const f = fixture();
  const input = { userMessage: f.source };
  const recovery = { ...request(input), evidenceReferences: [] };
  expect(await f.action.recover!(recovery)).toBeUndefined();
  expect(f.recoverConversationHistory).not.toHaveBeenCalled();
  expect(await f.action.authorize(input, signal)).toBe(true);
  expect(await f.action.recover!(recovery)).toBeUndefined();
  expect(f.recoverConversationHistory).toHaveBeenCalledTimes(1);
  expect(f.saveConversationHistory).not.toHaveBeenCalled();
});

test('pending result recovery requires fresh consent and cannot dispatch or reuse its grant', async () => {
  const f = fixture();
  const input = { userMessage: f.source };
  expect(await f.action!.recoverResult!(request(input))).toBeUndefined();
  expect(f.recoverConversationHistory).not.toHaveBeenCalled();
  expect(await f.action!.authorize(input, signal)).toBe(true);
  expect((await f.action!.recoverResult!(request(input)))?.items).toHaveLength(
    1,
  );
  expect(f.recoverConversationHistory).toHaveBeenCalledTimes(1);
  expect(await f.action!.recoverResult!(request(input))).toBeUndefined();
  expect(f.saveConversationHistory).not.toHaveBeenCalled();
});

test.each(['changed', 'deleted'] as const)(
  'pending result recovery refuses evidence %s after receipt validation',
  async mode => {
    const f = fixture();
    const input = { userMessage: f.source };
    f.recoverConversationHistory.mockImplementation(async () => {
      if (mode === 'changed') f.entry.text = 'Different synthetic private text';
      else f.getEvidence.mockResolvedValue(undefined as never);
      return 'saved';
    });
    expect(await f.action!.authorize(input, signal)).toBe(true);
    await expect(f.action!.recoverResult!(request(input))).rejects.toThrow(
      'Saved history is no longer the approved result.',
    );
    expect(f.saveConversationHistory).not.toHaveBeenCalled();
    expect(await f.action!.recoverResult!(request(input))).toBeUndefined();
  },
);

test('a useful ordinary source still requires fresh approval and excludes the rendered shortcut', async () => {
  const project = '라일락 프로젝트의 데모는 금요일이에요.';
  const { action, confirmHistorySave, saveConversationHistory } = fixture(
    '오늘의 보고서',
    [project, '오늘의 보고서'],
  );
  expect(action.parseInput({ userMessage: '오늘의 보고서' })).toBeUndefined();
  const selected = { userMessage: project };
  expect(action.parseInput(selected)).toEqual(selected);
  confirmHistorySave.mockResolvedValue(false);
  expect(await action.authorize(selected, signal)).toBe(false);
  expect(confirmHistorySave).toHaveBeenCalledWith(project, signal);
  expect(saveConversationHistory).not.toHaveBeenCalled();
});

test.each([
  'confirmed',
  'caption',
  'unissued',
  'model-substitution',
  'different-turn',
  'denied',
  'replaced-during-approval',
  'cancelled-during-approval',
] as const)(
  'the existing history action requires the exact app-confirmed Live request: %s',
  async mode => {
    const question = '몇 년 전 수술을 받았던 것 같아요.';
    const f = fixture(question, []);
    const { selected, consent } = publicEvidenceFixture();
    const generate = jest.fn();
    const provider = {
      ...selected.provider,
      generate,
      capabilities: { ...selected.provider.capabilities, toolCalling: true },
    };
    const controller = new AbortController();
    const owner = {
      callId: 'call',
      sessionId: 'live',
      delegationId: 'round',
      responseId: 'response',
    };
    let current = true;
    const action = f.action!;
    f.confirmHistorySave.mockImplementation(async () => {
      if (mode === 'replaced-during-approval') current = false;
      if (mode === 'cancelled-during-approval') controller.abort();
      return mode !== 'denied';
    });
    const kind =
      mode === 'caption'
        ? ('partial-caption' as 'confirmed-user-request')
        : 'confirmed-user-request';
    const receipt = bindOwnedLiveFinalizedRequest({
      kind,
      owner,
      request: question,
      signal: controller.signal,
      current: () => current,
    });
    const utterance =
      mode === 'unissued'
        ? { ...receipt! }
        : (receipt ?? { kind: 'context-free' as const, current: () => true });
    const activeOwner =
      mode === 'different-turn'
        ? { ...owner, responseId: 'replacement' }
        : owner;
    const call = {
      ...activeOwner,
      challengeId: 'challenge',
      toolCallId: 'function',
      name: action.id,
      args: JSON.stringify({
        userMessage:
          mode === 'model-substitution'
            ? 'Unconfirmed generated text'
            : question,
      }),
    };
    const select = jest.fn(async () => ({ owner: activeOwner, calls: [call] }));
    const options = {
      workflow: {
        ...executionOptions({
          selected: { ...selected, provider },
          operationRunId: 'run',
          consent,
          registry: f.registry,
          tools: [],
          consentPurpose: 'record_conversation',
        }),
        task: ragConversationTask,
        request: question,
        initialEvidence: { items: [], coverage: [], conflicts: [] },
        actions: [action],
      },
      owner: activeOwner,
      signal: controller.signal,
      utterance,
      current: () => true,
      nativeChallengeCurrent: () => true,
      select,
    };
    const result = await runOwnedLiveGraphTool(options);
    const eligible = [
      'confirmed',
      'denied',
      'replaced-during-approval',
      'cancelled-during-approval',
    ].includes(mode);
    expect(f.confirmHistorySave).toHaveBeenCalledTimes(eligible ? 1 : 0);
    if (eligible)
      expect(f.confirmHistorySave).toHaveBeenCalledWith(
        question,
        expect.anything(),
      );
    expect(f.saveConversationHistory).toHaveBeenCalledTimes(
      mode === 'confirmed' ? 1 : 0,
    );
    if (mode === 'confirmed')
      expect(result).toEqual({ status: 'local_action', call });
    else expect(result).toBeUndefined();
    if (eligible) {
      expect(await runOwnedLiveGraphTool(options)).toBeUndefined();
      expect(f.confirmHistorySave).toHaveBeenCalledTimes(1);
    }
    expect(generate).not.toHaveBeenCalled();
  },
);
