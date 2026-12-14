import type { JsonValue } from '@orot/model-runtime';
import { createVisitQuestionTaskResponder } from '../taskContract';
import {
  visitTaskBudget,
  withCompactVisitQuestionPrompt,
} from '../compactVisitQuestionPrompt';
import { clarificationQuestions } from '../clarificationQuestions';
import { validateVisitQuestionTaskResult } from '../taskValidation';
import {
  visitClarificationIds,
  expandVisitClarificationSelection,
} from '../clarificationSelection';

const advertisedWindow = 8192;
const legacy = createVisitQuestionTaskResponder();
const bounded = withCompactVisitQuestionPrompt(
  legacy,
  visitTaskBudget({ contextWindowTokens: advertisedWindow }, advertisedWindow),
  advertisedWindow,
);

const input = {
  request: '다음 진료 질문',
  evidence: { items: [], coverage: [], conflicts: [] },
};
function reply(id: string, extras: Record<string, JsonValue> = {}): JsonValue {
  return {
    status: 'suggestions',
    questions: [
      {
        kind: 'clarification',
        priority: 'routine',
        clarificationId: id,
        ...extras,
      },
    ],
  };
}

it('expands an offered identifier into the unchanged app pair and preserves old visible shape', () => {
  const compact = reply('careOptions');
  const expanded = expandVisitClarificationSelection(compact, input);
  expect(expanded).toEqual({
    status: 'suggestions',
    questions: [
      {
        kind: 'clarification',
        priority: 'routine',
        ...clarificationQuestions[0],
        evidenceIds: [],
      },
    ],
  });
  expect(bounded.validateResult(compact, input)).toMatchObject({
    status: 'valid',
  });
  expect(validateVisitQuestionTaskResult(expanded, input)).toMatchObject({
    status: 'valid',
  });
  expect(bounded.taskVersion).toBe('2');
  expect(bounded.createResultSchema).toBeDefined();
  expect(JSON.stringify(bounded.createResultSchema?.(input))).toContain(
    'careOptions',
  );
  expect(JSON.stringify(bounded.createResultSchema?.(input))).not.toContain(
    'testingPurpose',
  );
  expect(legacy.taskVersion).toBe('1');
  expect(legacy.validateResult(compact, input)).toMatchObject({
    status: 'invalid',
  });
  expect(legacy.validateResult(expanded, input)).toMatchObject({
    status: 'valid',
  });
});

it('rejects foreign, out-of-scope, and mixed authority IDs', () => {
  expect(visitClarificationIds(input)).not.toContain('testingPurpose');
  expect(
    expandVisitClarificationSelection(reply('testingPurpose'), input),
  ).toBeNull();
  expect(expandVisitClarificationSelection(reply('unknown'), input)).toBeNull();
  expect(
    expandVisitClarificationSelection(reply('conflictingRecords'), input),
  ).toBeNull();
  expect(
    expandVisitClarificationSelection(
      reply('careOptions', { evidenceIds: ['forged'] }),
      input,
    ),
  ).toBeNull();
  expect(
    expandVisitClarificationSelection(
      reply('careOptions', { questionText: 'forged' }),
      input,
    ),
  ).toBeNull();
  const testing = { ...input, request: '검사 필요성을 질문' };
  expect(visitClarificationIds(testing)).toContain('testingPurpose');
  expect(
    expandVisitClarificationSelection(reply('testingPurpose'), testing),
  ).not.toBeNull();
});
