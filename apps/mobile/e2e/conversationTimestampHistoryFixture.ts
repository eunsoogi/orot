import { installConversationMessageTimestampFixture } from '../src/ragConversation/conversationMessageTimestamp';
import type { SavedHistoryDisplayRow } from '../src/ragConversation/conversationSavedHistoryDisplay';
import type { ConversationSessionOptions } from '../src/ragConversation/conversationSessionTypes';
import { conversationVisualToolSourceSessionOptions } from './conversationVisualFixture';

const sessionId = 'synthetic-history-timestamps';
const version = 0;

/** Supply only the archive projection, so the native History route cannot replay a saved turn. */
export function createConversationTimestampHistoryFixture(): ConversationSessionOptions {
  // Use fixed Gregorian wall times in the device's own zone, matching the
  // native fixture locale without requiring a specific simulator time zone.
  // Only these four original instants use the frozen recency clock.
  const local = (day: number, hour: number, minute: number) =>
    new Date(2035, 0, day, hour, minute).toISOString();
  const saved: readonly SavedHistoryDisplayRow[] = [
    {
      kind: 'answer',
      id: 'older-turn',
      createdAt: local(2, 9, 15),
      answerCreatedAt: local(3, 9, 25),
      question: 'Older saved question',
      answer: 'Older saved answer',
      delivery: { submittedAt: local(2, 9, 15), acceptedAt: local(2, 9, 15) },
    },
    {
      kind: 'answer',
      id: 'recent-turn',
      createdAt: local(6, 9, 15),
      answerCreatedAt: local(6, 9, 25),
      question: 'Recent saved question',
      answer: 'Recent saved answer',
      delivery: { submittedAt: local(6, 9, 15), acceptedAt: local(6, 9, 15) },
    },
  ];
  const timestamps = new Set(
    saved.flatMap(row =>
      row.kind === 'answer' ? [row.createdAt, row.answerCreatedAt] : [],
    ),
  );
  const updatedAt = local(6, 9, 25);
  const now = new Date(2035, 0, 6, 12).getTime();
  installConversationMessageTimestampFixture({
    identifyMessages: true,
    capture: () => undefined,
    displayNow: timestamp => (timestamps.has(timestamp) ? now : undefined),
  });

  let localId: number | undefined;
  const noReplay = async () => {
    throw new Error('Synthetic read-only history must not replay a turn.');
  };
  return {
    // The read-only History shows the active conversation.
    continuousSession: async () => ({
      id: sessionId,
      version,
      updatedAt,
      model: { providerId: 'synthetic-local', modelId: 'synthetic-model' },
    }),
    retention: {
      ...conversationVisualToolSourceSessionOptions.retention!,
      activeIdentity: id => (id === localId ? sessionId : null),
      activeLease: id => (id === localId ? { id: sessionId, version } : null),
      async attachExisting(id, durableId, expectedVersion) {
        if (durableId !== sessionId || expectedVersion !== version)
          throw new Error('Unexpected synthetic history lease.');
        localId = id;
      },
      beginTurn: noReplay,
    },
    restoreSession: noReplay,
    restoreSessionPage: noReplay,
    async readSavedHistoryDisplay(id, expectedVersion, signal, cursor) {
      if (
        id !== sessionId ||
        expectedVersion !== version ||
        signal.aborted ||
        cursor
      )
        throw new Error('Unexpected synthetic history page.');
      return { rows: saved, nextCursor: null };
    },
  };
}
