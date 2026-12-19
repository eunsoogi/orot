import { isProvenEmptyPastHistoryAction } from '../pastHistoryActionCandidates';
import { conversationHistoryActionFixture as fixture } from '../testSupport/conversationHistoryActionFixture';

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

test('only the exact existing binder can prove there is no selectable write', async () => {
  const empty = fixture('그 내용을 건강 기록에 저장해줘', []);
  const ambiguous = fixture(undefined, [
    '예전에 수술했어요.',
    '예전에 수술했어요.',
  ]);
  expect(isProvenEmptyPastHistoryAction(empty.action)).toBe(true);
  expect(isProvenEmptyPastHistoryAction(ambiguous.action)).toBe(true);
  expect(isProvenEmptyPastHistoryAction({ ...empty.action })).toBe(false);

  const prior = fixture();
  expect(isProvenEmptyPastHistoryAction(prior.action)).toBe(false);
  expect(prior.confirmHistorySave).not.toHaveBeenCalled();
  expect(prior.saveConversationHistory).not.toHaveBeenCalled();
  const input = { userMessage: prior.source };
  expect(await prior.action.authorize(input, signal)).toBe(true);
  await prior.action.execute(request(input));
  expect(prior.confirmHistorySave).toHaveBeenCalledTimes(1);
  expect(prior.saveConversationHistory).toHaveBeenCalledTimes(1);
});
