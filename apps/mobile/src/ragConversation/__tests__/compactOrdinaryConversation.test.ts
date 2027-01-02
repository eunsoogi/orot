import {
  nativeToolParameterSchema,
  type TaskResponderInput,
} from '@orot/agent-runtime';
import {
  compactOrdinaryConversationTask,
  conversationTaskForRequest,
  freshCompactOrdinaryConversationTask,
} from '../compactOrdinaryConversation';
import { restoreConversationTask } from '../conversationTaskVersions';
import { freshConversationTask } from '../freshConversationTask';
import type { RagConversationRunOptions } from '../service';
import { ragConversationTask } from '../task';
import { isObject } from '../taskHistory';
import { freshScopedConversationTask } from '../scopedConversationSelection';
import { serializeAppleRequest } from '../../providers/apple/serializeRequest';

const evidence = { items: [], coverage: [], conflicts: [] };
const input: TaskResponderInput = {
  request: '고마워요',
  context: { intent: 'conversation' },
  evidence,
};

function withoutFrameGuidance(task: typeof ragConversationTask) {
  const schema = task.createResultSchema!(input);
  const { properties } = schema;
  if (!isObject(properties))
    throw new Error('Expected ordinary response properties');
  const { a2uiFrames, ...remainder } = properties;
  if (!isObject(a2uiFrames)) throw new Error('Expected optional layout schema');
  const { description, ...frames } = a2uiFrames;
  return {
    description,
    shape: { ...schema, properties: { ...remainder, a2uiFrames: frames } },
  };
}

test('shrinks only optional frame guidance while keeping the existing result contract', () => {
  const original = withoutFrameGuidance(ragConversationTask);
  const compact = withoutFrameGuidance(compactOrdinaryConversationTask);
  expect(compact.shape).toEqual(original.shape);
  expect(String(compact.description).length).toBeLessThan(
    String(original.description).length,
  );
  expect(compactOrdinaryConversationTask.validateResult).toBe(
    ragConversationTask.validateResult,
  );
  expect(compactOrdinaryConversationTask.systemPrompt).toBe(
    ragConversationTask.systemPrompt,
  );
  expect(restoreConversationTask(ragConversationTask)).toBe(
    ragConversationTask,
  );
  expect(restoreConversationTask(compactOrdinaryConversationTask)).toBe(
    compactOrdinaryConversationTask,
  );
});

test.each([false, true])(
  'only the declared capability selects the smaller prompt (remote: %s)',
  remoteProcessing => {
    const select = (capabilities: object) =>
      conversationTaskForRequest({
        entryIntent: 'conversation',
        authoredCurrentRequest: true,
        workflow: {
          provider: { capabilities },
          execution: { remoteProcessing },
        },
      } as unknown as RagConversationRunOptions);
    expect(select({ compactConversationPrompt: true })).toBe(
      freshCompactOrdinaryConversationTask,
    );
    expect(select({})).toBe(freshConversationTask);
  },
);

test('stages only whole recent dialogue and labels an omitted prefix', () => {
  const old = '오래된 대화'.repeat(400);
  const body = compactOrdinaryConversationTask
    .createMessages({
      ...input,
      context: {
        intent: 'conversation',
        history: [
          { role: 'user', content: old },
          { role: 'user', content: '최근 질문' },
        ],
        priorDialogue: [
          { question: old, answer: '이전 답변' },
          { question: '최근 질문', answer: '최근 답변' },
        ],
      },
    })
    .find(message => message.role === 'user');
  if (body?.role !== 'user' || typeof body.content !== 'string')
    throw new Error('Expected the projected user request body');
  expect(JSON.parse(body.content)).toMatchObject({
    question: input.request,
    previousConversation: [{ role: 'user', content: '최근 질문' }],
    priorDialogue: [
      { questionFromPreviousConversation: 0, answer: '최근 답변' },
    ],
    priorDialogueOmitted: true,
  });
});

test('restore keeps v74 separate from the fresh compact policy', () => {
  expect(compactOrdinaryConversationTask.taskVersion).toBe('74');
  expect(freshCompactOrdinaryConversationTask.taskVersion).toBe('76');
  expect(compactOrdinaryConversationTask.systemPrompt).not.toContain(
    'without comparing the sources or questioning record validity',
  );
  expect(freshCompactOrdinaryConversationTask.systemPrompt).toContain(
    'without comparing the sources or questioning record validity',
  );
  expect(restoreConversationTask(freshCompactOrdinaryConversationTask)).toBe(
    freshCompactOrdinaryConversationTask,
  );
  expect(withoutFrameGuidance(freshCompactOrdinaryConversationTask)).toEqual(
    withoutFrameGuidance(compactOrdinaryConversationTask),
  );
});

test('keeps dialogue that a route budget already admitted whole and unflagged', () => {
  const long = '최근 답변'.repeat(200);
  const body = freshCompactOrdinaryConversationTask
    .createMessages({
      ...input,
      context: {
        intent: 'conversation',
        priorDialogueBudgeted: true,
        history: [
          { role: 'user', content: '첫 질문' },
          { role: 'user', content: '둘째 질문' },
        ],
        priorDialogue: [
          { question: '첫 질문', answer: long },
          { question: '둘째 질문', answer: long },
        ],
      },
    })
    .find(message => message.role === 'user');
  if (body?.role !== 'user' || typeof body.content !== 'string')
    throw new Error('Expected the projected user request body');
  const projected = JSON.parse(body.content);
  expect(projected.priorDialogue).toHaveLength(2);
  expect(projected.priorDialogueOmitted).toBe(false);
  // The local marker never crosses the model boundary.
  expect(body.content).not.toContain('priorDialogueBudgeted');
});

test('normalizes only fresh untagged owner-bound ordinary presentation, including replay', () => {
  const options = {
    authoredCurrentRequest: true,
    ordinaryEvidenceIntent: 'record-aggregate',
    workflow: {
      provider: { capabilities: {} },
      execution: { allowedScope: { sourceKinds: [] } },
      tools: [],
    },
  } as unknown as RagConversationRunOptions;
  const previous = freshScopedConversationTask(
    { ...options, entryIntent: 'conversation' },
    evidence,
  );
  const task = freshScopedConversationTask(options, evidence);
  expect(previous.taskVersion).toMatch(/:citation-correction$/u);
  expect(task.taskVersion).toBe(
    previous.taskVersion.replace(
      /:citation-correction$/u,
      ':compact-presentation:citation-correction',
    ),
  );
  expect(task.systemPrompt).toBe(previous.systemPrompt);
  expect(task.validateResult).toBe(previous.validateResult);
  expect(task.createMessages(input)).toEqual(previous.createMessages(input));
  expect(withoutFrameGuidance(task).shape).toEqual(
    withoutFrameGuidance(previous).shape,
  );
  const wire = (t: typeof task) =>
    serializeAppleRequest({
      messages: [
        { role: 'system', content: t.systemPrompt },
        ...t.createMessages(input),
      ],
      responseFormat: {
        name: 'task_response',
        schema: nativeToolParameterSchema(t.createResultSchema!(input)),
      },
    });
  const originalSchema = JSON.stringify(wire(previous).nativeResponseSchema);
  const compactSchema = JSON.stringify(wire(task).nativeResponseSchema);
  expect(compactSchema.length).toBeLessThan(originalSchema.length);
  console.log(
    JSON.stringify({
      schemaCharsBefore: originalSchema.length,
      schemaCharsAfter: compactSchema.length,
    }),
  );
  const restored = restoreConversationTask(task)!;
  expect(wire(restored)).toEqual(wire(task));
  expect(wire(restoreConversationTask(previous)!)).toEqual(wire(previous));
  // Fresh retained turns have their pause/continue owner before the first call.
  // This is not a restored task: protected replays use their saved version.
  expect(
    freshScopedConversationTask(
      { ...options, continuation: {} } as RagConversationRunOptions,
      evidence,
    ).taskVersion,
  ).toBe(task.taskVersion);
  // These are not new compact-presentation identities.
  for (const excluded of [
    { authoredCurrentRequest: false },
    { ordinaryEvidenceIntent: 'uncertain' as const },
    { ordinaryEvidenceIntent: undefined },
    { suppressA2UIPresentation: true },
    { selectedSource: true },
    { selectedFileEvidence: [{}] },
    { targetVisitEvidence: {} },
    { dailyReportEvidence: [{}] },
    { photoEvidence: [{}] },
    { workflow: { ...options.workflow, photoInput: {} } },
    { fixedOverviewPossibility: true },
    { entryIntent: 'possibilities' as const },
  ])
    expect(
      freshScopedConversationTask(
        { ...options, ...excluded } as RagConversationRunOptions,
        evidence,
      ).taskVersion,
    ).not.toContain(':compact-presentation');
});
