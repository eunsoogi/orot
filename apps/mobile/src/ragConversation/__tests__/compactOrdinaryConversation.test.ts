import type { TaskResponderInput } from '@orot/agent-runtime';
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
