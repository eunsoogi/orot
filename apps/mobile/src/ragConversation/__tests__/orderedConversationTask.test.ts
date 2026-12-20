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
    const [header, exchange, ...rest] = split.history!.map(block =>
      JSON.parse(block),
    );
    expect(header.historyLayout).toContain('one earlier exchange per block');
    expect(exchange).toEqual({
      previousConversation: {
        startIndex: 0,
        messages: envelope.previousConversation,
      },
    });
    expect(rest).toEqual([]);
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

  it('only appends history blocks from one turn to the next', () => {
    const turns = [
      ['첫 질문', '첫 답변'],
      ['둘째 질문', '둘째 답변'],
      ['셋째 질문', '셋째 답변'],
    ];
    // The fresh writer stores each question once in previousConversation and
    // references it from priorDialogue.
    const envelope = (count: number) =>
      JSON.stringify({
        priorDialogueQuestionReferences: 'Synthetic reference note.',
        previousConversation: turns.slice(0, count).flatMap(([question]) => [
          { role: 'user', content: question },
          { role: 'assistant', content: '' },
        ]),
        priorDialogue: turns.slice(0, count).map(([, answer], index) => ({
          questionFromPreviousConversation: index * 2,
          answer,
        })),
        priorDialogueOmitted: false,
        question: 'Synthetic now?',
      });
    const second = splitConversationTurn(envelope(2)).history!;
    const third = splitConversationTurn(envelope(3)).history!;
    expect(second).toHaveLength(3);
    expect(third).toHaveLength(4);
    expect(third.slice(0, second.length)).toEqual(second);
    expect(JSON.parse(third[3]!)).toEqual({
      previousConversation: {
        startIndex: 4,
        messages: [
          { role: 'user', content: '셋째 질문' },
          { role: 'assistant', content: '' },
        ],
      },
      priorDialogue: {
        indexes: [2],
        entries: [{ questionFromPreviousConversation: 4, answer: '셋째 답변' }],
      },
    });
    // Dialogue without stored messages appends one block per entry.
    const dialogueOnly = (count: number) =>
      splitConversationTurn(
        JSON.stringify({
          previousConversation: [],
          priorDialogue: turns
            .slice(0, count)
            .map(([question, answer]) => ({ question, answer })),
          question: 'q',
        }),
      ).history!;
    expect(dialogueOnly(3).slice(0, 3)).toEqual(dialogueOnly(2));
  });
});
