import { restoreConversationTask } from '../conversationTaskVersions';
import { guidedLookupTools } from '../guidedLookupTask';
import {
  savingGuidance,
  versionUnderSavingGuidance,
  withSavingGuidance,
} from '../savingGuidanceTask';
import { ragConversationTask } from '../task';

test('a saved request replays the text it was sent with', () => {
  const identity = { taskType: 'rag_conversation', taskVersion: '89p1' };
  identity.taskType = ragConversationTask.taskType;
  const before = restoreConversationTask(identity)!;
  expect(before.systemPrompt).not.toContain(savingGuidance);
  const after = restoreConversationTask({
    ...identity,
    taskVersion: withSavingGuidance(before).taskVersion,
  })!;
  expect(after.systemPrompt).toBe(`${before.systemPrompt} ${savingGuidance}`);
  expect(versionUnderSavingGuidance(after.taskVersion)).toBe('89p1');
  expect(versionUnderSavingGuidance('89p1')).toBeUndefined();
  expect(
    restoreConversationTask({ ...identity, taskVersion: 'unknown-notes' }),
  ).toBeUndefined();
});

test('the guidance leaves the lookup contract of its task unchanged', () => {
  const task = restoreConversationTask({
    taskType: ragConversationTask.taskType,
    taskVersion: '86p1',
  })!;
  const tools = [{ id: 'synthetic', nativeToolIntegerMinimum: true }] as never;
  expect(guidedLookupTools(withSavingGuidance(task), tools)).toEqual(
    guidedLookupTools(task, tools),
  );
});
