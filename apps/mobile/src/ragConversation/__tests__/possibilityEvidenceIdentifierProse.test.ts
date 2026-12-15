import { restoreColdRagConversationFactory } from '../../aiFeatures/integration/restoreColdRagConversationFactory';
import { coldRagFactoryFixture } from '../../aiFeatures/integration/testSupport/coldRagFactoryFixture';
import { continuationInput } from '../../storage/conversationWorkflowContinuationIdentity';
import { runRagConversationTurn } from '../service';
import { restoreConversationTask } from '../conversationTaskVersions';
import { freshConversationTask } from '../freshConversationTask';
import { fixture, response } from '../testSupport/conversationEnvelopeFixtures';
import {
  answer,
  input,
  record,
} from '../testSupport/structuredPossibilityReportFixture';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: async () => ({
    listDeletedSourceReferenceIds: async () => [],
    get: async () => null,
    hasStoredRecordId: async () => true,
  }),
}));

test.each([
  ['synthetic-evidence는 내부 참조예요.', true],
  ['근거 `synthetic-evidence`를 보세요.', true],
  ['다른 식별자 synthetic-evidence-extra는 이 요청의 참조가 아니에요.', false],
  ['“synthetic-evidence”는 이 출처에서 인용한 문구가 아니에요.', true],
] as const)(
  'routed report checks exact current handle in %s',
  async (observations, leaks) => {
    const f = fixture();
    const envelope = (body: typeof answer) =>
      response({
        type: 'result',
        value: { answerKind: 'grounded', answer: body },
        citations: ['synthetic-evidence'],
      });
    f.generate
      .mockReset()
      .mockResolvedValueOnce(envelope({ ...answer, observations }))
      .mockResolvedValueOnce(envelope(answer));
    const result = await runRagConversationTurn({
      ...f.options,
      question: input.request,
      entryIntent: 'possibilities',
      explicitPossibilityChoice: true,
    });
    expect(f.generate).toHaveBeenCalledTimes(leaks ? 2 : 1);
    if (result.status !== 'answer') throw new Error('Expected report');
    expect(result.citations.map(ref => ref.evidenceId)).toEqual([
      'synthetic-evidence',
    ]);
    expect(result.answer).toContain(leaks ? answer.observations : observations);
    if (leaks) expect(result.answer).not.toContain(observations);
  },
);

test('repeating a leaked identifier cannot produce a visible report', async () => {
  const f = fixture();
  f.generate.mockReset().mockResolvedValue(
    response({
      type: 'result',
      value: {
        answerKind: 'grounded',
        answer: { ...answer, evidence: 'synthetic-evidence' },
      },
      citations: ['synthetic-evidence'],
    }),
  );
  const result = await runRagConversationTurn({
    ...f.options,
    question: input.request,
    entryIntent: 'possibilities',
    typedPossibilityReport: true,
    authoredCurrentRequest: true,
  });
  expect(f.generate).toHaveBeenCalledTimes(2);
  expect(result.status).not.toBe('answer');
});

test('a verified exact quotation may include the same string as a current handle', async () => {
  const f = fixture();
  const literal = 'The source genuinely uses synthetic-evidence as a label.';
  const load = f.options.loadCurrentEvidence;
  f.generate.mockReset().mockResolvedValue(
    response({
      type: 'result',
      value: {
        answerKind: 'grounded',
        answer: { ...answer, observations: `“${literal}”` },
      },
      citations: ['synthetic-evidence'],
    }),
  );
  if (!load) throw new Error('Expected synthetic reader.');
  const result = await runRagConversationTurn({
    ...f.options,
    question: input.request,
    entryIntent: 'possibilities',
    explicitPossibilityChoice: true,
    loadCurrentEvidence: async (...args) => {
      const evidence = await load(...args);
      if (!evidence) throw new Error('Expected synthetic evidence.');
      return {
        ...evidence,
        batch: {
          ...evidence.batch,
          items: evidence.batch.items.map(item => ({
            ...item,
            content: literal,
          })),
        },
      };
    },
  });
  expect(f.generate).toHaveBeenCalledTimes(1);
  if (result.status !== 'answer') throw new Error('Expected report');
  expect(result.answer).toContain(literal);
  expect(result.citations.map(item => item.evidenceId)).toEqual([
    'synthetic-evidence',
  ]);
});

test('restoring historical task identity never guesses or masks old prose handles', () => {
  const historic = restoreConversationTask({
    taskType: freshConversationTask.taskType,
    taskVersion: '75',
  });
  expect(historic).toBe(freshConversationTask);
  const value = {
    answerKind: 'grounded',
    answer: { ...answer, observations: 'Old saved body contained record-1.' },
  };
  const result = historic!.validateResult(value, input, [record]);
  expect(result.status).toBe('valid');
  if (result.status !== 'valid') throw new Error('Expected old report');
  expect(result.value.answer).toContain(value.answer.observations);
  const current = restoreConversationTask({
    taskType: historic!.taskType,
    taskVersion: '77',
  });
  expect(current!.validateResult(value, input, [record]).status).toBe(
    'invalid',
  );
});

test.each(['71', '72', '73', '74', '75', '76', '77', '78'])(
  'cold factory keeps the byte-exact saved invocation for v%s',
  async taskVersion => {
    const f = await coldRagFactoryFixture();
    const task = restoreConversationTask({
      taskType: freshConversationTask.taskType,
      taskVersion,
    })!;
    const context = {
      ...f.options.context,
      intent: 'possibilities',
      explicitPossibilityChoice: true,
    };
    f.descriptor.reconstruction = {
      ...f.descriptor.reconstruction,
      invocation: {
        ...(f.descriptor.reconstruction.invocation as object),
        context,
        task,
      } as never,
    };
    f.descriptor.exactInput = continuationInput({
      ...f.options,
      context,
      task,
    });
    const restored = await restoreColdRagConversationFactory({
      descriptor: f.descriptor,
      dependencies: f.dependencies,
      signal: f.controller.signal,
      readKnownCallIds: async () => [],
    });
    expect(continuationInput(restored.options)).toBe(f.descriptor.exactInput);
    expect(restored.options.task.taskVersion).toBe(taskVersion);
    expect(f.authorize).not.toHaveBeenCalled();
    expect(f.search).not.toHaveBeenCalled();
  },
);
