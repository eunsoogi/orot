import { restoreConversationTask } from '../conversationTaskVersions';
import {
  conversationTaskV26,
  conversationTaskV27,
  ragConversationTask,
} from '../task';

const routine = 'I practice the guitar every Monday.';
const preference = 'For future replies, I prefer concise answers.';
const input = {
  request: `내 최근 기록 알려 줘. ${routine} ${preference}`,
  evidence: { items: [], coverage: [], conflicts: [] },
};

test('restores the exact v26 schema rather than retroactively admitting new advice', () => {
  const restored = restoreConversationTask({
    taskType: ragConversationTask.taskType,
    taskVersion: '26',
  });
  expect(restored).toBe(conversationTaskV26);
  expect(restored?.createResultSchema?.(input)).toEqual(
    ragConversationTask.createResultSchema?.(input),
  );
});

test('preserves exact v27 while fresh authored possibilities follow-ups expose the span', () => {
  const restored = restoreConversationTask({
    taskType: ragConversationTask.taskType,
    taskVersion: '27',
  });
  const context = { intent: 'possibilities', authoredCurrentRequest: true };
  const followUp = { ...input, context };
  expect(restored).toBe(conversationTaskV27);
  expect(
    restored?.createResultSchema?.(followUp).properties,
  ).not.toHaveProperty('authoredMemorySpan');
  expect(
    ragConversationTask.createResultSchema?.(followUp).properties,
  ).toHaveProperty('authoredMemorySpan');
  const fences: ReadonlyArray<Record<string, boolean | string>> = [
    { authoredCurrentRequest: false },
    { explicitPossibilityChoice: true },
    { typedPossibilityReport: true },
    { photoAttachment: true },
    { targetEvidenceId: 'synthetic-visit' },
    { intent: 'health-summary' },
  ];
  for (const fence of fences) {
    expect(
      ragConversationTask.createResultSchema?.({
        ...followUp,
        context: { ...context, ...fence },
      }).properties,
    ).not.toHaveProperty('authoredMemorySpan');
  }
});
