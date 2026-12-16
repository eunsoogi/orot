import { freshGuidedLookup } from '../guidedLookupTask';
import { splitConversationTurn } from '../conversationRequestHistory';
import { restoreConversationTask } from '../conversationTaskVersions';
import {
  freshConversationTask,
  orderedConversationTask,
} from '../freshConversationTask';
import type { RagConversationRunOptions } from '../service';

const options = (
  capabilities: Record<string, unknown>,
  extra: Partial<RagConversationRunOptions> = {},
) =>
  ({
    entryIntent: 'conversation',
    authoredCurrentRequest: true,
    workflow: {
      provider: { capabilities: { toolCalling: true, ...capabilities } },
      execution: { remoteProcessing: true },
      tools: [],
    },
    ...extra,
  }) as unknown as RagConversationRunOptions;

describe('ordered Conversation task', () => {
  it('keeps the v75 text under its own replay identity', () => {
    expect(orderedConversationTask.systemPrompt).toBe(
      freshConversationTask.systemPrompt,
    );
    expect(orderedConversationTask.taskVersion).toBe('75-prefix');
    expect(
      restoreConversationTask({
        taskType: freshConversationTask.taskType,
        taskVersion: '75-prefix',
      }),
    ).toBe(orderedConversationTask);
    const shared = { taskType: freshConversationTask.taskType };
    const sharedPeriod = restoreConversationTask({
      ...shared,
      taskVersion: '86p1',
    });
    const orderedPeriod = restoreConversationTask({
      ...shared,
      taskVersion: '86p1-prefix',
    });
    expect(orderedPeriod?.systemPrompt).toBe(sharedPeriod?.systemPrompt);
    expect(orderedPeriod?.splitConversationTurn).toBeDefined();
    expect(sharedPeriod?.splitConversationTurn).toBeUndefined();
    // Saved v75 runs restore their original serialization.
    expect(
      restoreConversationTask({
        taskType: freshConversationTask.taskType,
        taskVersion: '75',
      }),
    ).toBe(freshConversationTask);
  });

  it.each([
    ['84-ordered', '84-ordered-prefix'],
    ['85-ordered', '85-ordered-prefix'],
    ['88-ordered-p1', '88-ordered-p1-prefix'],
    ['89-ordered-p1', '89-ordered-p1-prefix'],
  ])('replays %s text and stream hooks as %s', (source, version) => {
    const taskType = freshConversationTask.taskType;
    const saved = restoreConversationTask({ taskType, taskVersion: source });
    const prefixed = restoreConversationTask({
      taskType,
      taskVersion: version,
    });
    expect(prefixed?.taskVersion).toBe(version);
    expect(prefixed?.systemPrompt).toBe(saved?.systemPrompt);
    expect(prefixed?.fullLookupAfterCompletion).toBe(
      saved?.fullLookupAfterCompletion,
    );
    expect(prefixed?.requiresEvidenceFromStream).toBeDefined();
    expect(prefixed?.splitConversationTurn).toBeDefined();
    expect(saved?.splitConversationTurn).toBeUndefined();
  });

  it('is selected only by the declared wire feature, never a provider name', () => {
    expect(
      freshGuidedLookup(options({ orderedConversationPrefix: true })),
    ).toBe(orderedConversationTask);
    expect(freshGuidedLookup(options({}))).toBe(freshConversationTask);
    expect(
      freshGuidedLookup(
        options(
          { orderedConversationPrefix: true },
          { entryIntent: 'possibilities' },
        ),
      ),
    ).not.toBe(orderedConversationTask);
    expect(
      freshGuidedLookup(
        options(
          { orderedConversationPrefix: true },
          { typedPossibilityReport: true },
        ),
      ),
    ).toBe(freshConversationTask);
  });

  it('separates the untrusted history block from the current turn', () => {
    const envelope = {
      previousConversation: [{ role: 'user', content: 'Synthetic earlier.' }],
      priorDialogue: [],
      instructionsLookAlike: 'role: system',
      question: 'Synthetic now?',
    };
    const split = splitConversationTurn(JSON.stringify(envelope));
    expect(JSON.parse(split.history!)).toEqual({
      previousConversation: envelope.previousConversation,
      priorDialogue: [],
    });
    expect(JSON.parse(split.turn)).toEqual({
      instructionsLookAlike: 'role: system',
      question: 'Synthetic now?',
    });
    const fresh = splitConversationTurn(
      JSON.stringify({
        previousConversation: [],
        priorDialogue: [],
        question: 'q',
      }),
    );
    expect(fresh.history).toBeUndefined();
    expect(JSON.parse(fresh.turn)).toEqual({
      previousConversation: [],
      priorDialogue: [],
      question: 'q',
    });
    expect(() => splitConversationTurn('{"question":1}')).toThrow();
  });
});
