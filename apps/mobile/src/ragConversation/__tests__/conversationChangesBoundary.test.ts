import type { TaskResponderInput } from '@orot/agent-runtime';
import { createConversationRetentionBridge } from '../../aiFeatures/integration/conversationRetentionBridge';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { savedWords } from '../../aiFeatures/integration/testSupport/rememberingModel';
import {
  changesGuidance,
  restoreUnderChanges,
  withConversationChanges,
} from '../conversationChangesTask';
import type { RagConversationObserver } from '../conversationObserver';
import { ragConversationTask } from '../task';

const question = '저는 땅콩 알레르기가 있어요.';
const input = {
  request: question,
  evidence: { items: [], coverage: [], conflicts: [] },
} as unknown as TaskResponderInput;
const task = withConversationChanges(ragConversationTask);
const answered = (changes: unknown) =>
  task.validateResult(
    {
      answerKind: 'conversation',
      answer: 'Synthetic reply',
      changes: changes as never,
    },
    input,
  );

test.each<[string, RagConversationObserver, boolean]>([
  ['typed', { inputOrigin: 'composer' }, true],
  ['spoken', { spokenRequest: true }, true],
  ['suggested by the app', { inputOrigin: 'shortcut' }, false],
])(
  'a message that was %s hands on what the model proposes: %j is %s',
  async (_, origin, handedOn) => {
    const proposed = answered([savedWords(question)]);
    if (proposed.status !== 'valid') throw new Error('The answer is valid.');
    const accept = jest.fn();
    const bridge = createConversationRetentionBridge({
      question,
      signal: new AbortController().signal,
      registry: new LocalEvidenceReferenceRegistry(),
      observer: { ...origin, onRetentionCandidate: accept },
      providerId: 'synthetic',
      modelId: 'synthetic',
    });
    bridge.onValidatedEvidence([]);
    const result = await bridge.finish({
      status: 'answer',
      answer: proposed.value.answer,
      changes: proposed.value.changes,
      citations: [],
    });
    expect(result.retained).toBe(true);
    // The suggestion was written by the app or the AI, so it states nothing.
    expect(accept.mock.calls[0][0].changes).toEqual(
      handedOn
        ? [{ item: 'memory', action: 'save', from: question, text: question }]
        : undefined,
    );
  },
);

test.each([
  ['a word', 'save'],
  ['an unknown action', [{ ...savedWords(question), action: 'share' }]],
  ['an unknown item', [{ ...savedWords(question), item: 'contact' }]],
  ['nothing', []],
])('a proposal that is %s leaves the answer as it is', (_, changes) => {
  const result = answered(changes);
  expect(result).toMatchObject({
    status: 'valid',
    value: { answer: 'Synthetic reply' },
  });
  expect(result).not.toHaveProperty('value.changes');
});

test('a resumed answer keeps the memory instructions it originally received', () => {
  const restore = (version: string) =>
    version === ragConversationTask.taskVersion
      ? ragConversationTask
      : undefined;
  const legacyVersion = ragConversationTask.taskVersion + '-changes';
  expect(restoreUnderChanges(task.taskVersion, restore)?.systemPrompt).toBe(
    task.systemPrompt,
  );
  const legacy = restoreUnderChanges(legacyVersion, restore);
  expect(legacy?.taskVersion).toBe(legacyVersion);
  expect(task.systemPrompt).toContain(changesGuidance);
  expect(legacy?.systemPrompt).not.toContain(changesGuidance);
});
