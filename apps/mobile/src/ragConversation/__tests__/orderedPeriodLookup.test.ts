import { runMultiAgentWorkflow } from '@orot/agent-runtime';
import { restoreConversationTask } from '../conversationTaskVersions';
import { guidedLookupTools } from '../guidedLookupTask';
import { routes } from '../testSupport/periodLookupTransport';
import {
  periodLookupWorkflow,
  proposal,
  question,
  rejected,
  relative,
} from '../testSupport/periodLookupWorkflow';
import { discarded } from '../testSupport/streamedEvidenceFixture';

// One question needs both independent policies: the early stop of an answer
// without evidence, and the shared period guidance with one correction.
const calls = [rejected, proposal(relative)];

test.each(routes)(
  '%s stops an ungrounded answer, then corrects one two-week read',
  async route => {
    const { run, wires, cancelled, search } = periodLookupWorkflow(
      route,
      calls,
      question,
      true,
    );
    // Only the on-device adapter declares the compact dialogue layout, and
    // only the API-key and ChatGPT wires declare the ordered request layout.
    expect(run.task.taskVersion).toBe(
      route === 'Apple Intelligence'
        ? '89-ordered-p1'
        : route === 'Private Cloud Compute'
          ? '88-ordered-p1'
          : '88-ordered-p1-prefix',
    );
    const result = await runMultiAgentWorkflow(run);
    expect(result).toMatchObject({
      status: 'result',
      value: { answerKind: 'grounded' },
      citations: [{ evidenceId: 'evidence' }],
      checkpoint: { modelCalls: 4, toolCalls: 1 },
    });
    expect(cancelled).toEqual([0]);
    expect(search).toHaveBeenCalledTimes(1);
    expect(search.mock.calls[0]?.[0].input).toEqual({
      days: 14,
      topics: ['sleep'],
      detail: 'daily',
    });
    const [opening, lookup, correction] = wires().map(wire =>
      JSON.stringify(wire),
    );
    expect(wires()).toHaveLength(4);
    expect(opening).toContain('answerKind before answer');
    expect(opening).toContain('positive integer count and unit');
    // The lookup after the stop carries no answer contract.
    expect(lookup).toContain(question);
    expect(lookup).not.toMatch(
      /responseSchema|responseJsonSchema|output_config|answerKind|a2uiFrames/u,
    );
    expect(correction).toContain('Invalid lookup arguments.');
    expect(correction).toContain(question);
    expect(JSON.stringify([result, wires().slice(1)])).not.toContain(discarded);
  },
);

test.each([
  '88-ordered-p1',
  '89-ordered-p1',
  '88-ordered-p1-prefix',
  '89-ordered-p1-prefix',
])('a run saved as %s reopens with both policies', version => {
  const { run } = periodLookupWorkflow('ChatGPT', calls, question, true);
  const saved = restoreConversationTask({
    taskType: run.task.taskType,
    taskVersion: version,
  })!;
  expect(saved.taskVersion).toBe(version);
  expect(restoreConversationTask(saved)).toBe(saved);
  expect(saved.systemPrompt).toContain('answerKind before answer');
  expect(saved.systemPrompt).toContain('positive integer count and unit');
  expect(saved.requiresEvidenceFromStream).toBeDefined();
  const [health] = guidedLookupTools(saved, run.tools ?? [], true);
  expect(health?.nativeArgumentCorrection).toBeDefined();
});

test.each([
  ['88-ordered', true, false],
  ['89-ordered', true, false],
  ['88p1', false, true],
  ['89p1', false, true],
  ['88', false, false],
  ['89', false, false],
] as const)(
  'a run saved as %s keeps its original prompt',
  (version, ordered, corrected) => {
    const { run } = periodLookupWorkflow('ChatGPT', calls);
    const saved = restoreConversationTask({
      taskType: run.task.taskType,
      taskVersion: version,
    })!;
    expect(saved.taskVersion).toBe(version);
    expect(saved.systemPrompt.includes('answerKind before answer')).toBe(
      ordered,
    );
    expect(saved.systemPrompt.includes('positive integer count and unit')).toBe(
      corrected,
    );
  },
);
