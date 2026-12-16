import { conversationTaskForRequest } from '../compactOrdinaryConversation';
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
    // Saved v75 runs restore their original serialization.
    expect(
      restoreConversationTask({
        taskType: freshConversationTask.taskType,
        taskVersion: '75',
      }),
    ).toBe(freshConversationTask);
  });

  it('is selected only by the declared wire feature, never a provider name', () => {
    expect(
      conversationTaskForRequest(options({ orderedConversationPrefix: true })),
    ).toBe(orderedConversationTask);
    expect(conversationTaskForRequest(options({}))).toBe(freshConversationTask);
    expect(
      conversationTaskForRequest(
        options(
          { orderedConversationPrefix: true },
          { entryIntent: 'possibilities' },
        ),
      ),
    ).not.toBe(orderedConversationTask);
    expect(
      conversationTaskForRequest(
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
