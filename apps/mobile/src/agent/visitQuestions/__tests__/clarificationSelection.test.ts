import type { JsonValue } from '@orot/model-runtime';
import { createVisitQuestionTaskResponder } from '../taskContract';
import { clarificationQuestions } from '../clarificationQuestions';
import { validateVisitQuestionTaskResult } from '../taskValidation';
import {
  visitClarificationIds,
  expandVisitClarificationSelection,
} from '../clarificationSelection';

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
  expect(
    createVisitQuestionTaskResponder().validateResult(compact, input),
  ).toMatchObject({ status: 'valid' });
  expect(validateVisitQuestionTaskResult(expanded, input)).toMatchObject({
    status: 'valid',
  });
  expect(
    JSON.stringify(
      createVisitQuestionTaskResponder().createResultSchema(input),
    ),
  ).toContain('careOptions');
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
