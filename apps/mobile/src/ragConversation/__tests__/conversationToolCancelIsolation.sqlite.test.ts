import type { ConversationToolEvent } from '@orot/agent-runtime';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { t } from '../../i18n';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { createConversationSessions } from '../conversationSessions';

const baseEvent: ConversationToolEvent = {
  version: 1,
  operationRunId: 'synthetic-run',
  callId: 'tool-1',
  toolName: 'local-personal-records',
  order: 1,
  status: 'started',
  inputSummary: { sourceKind: 'personal_record' },
  sources: [],
};
const createdAt = '2026-11-06T00:00:00.000Z';

test('ignores late rejected callbacks after cancellation and preserves active warning if discard fails', async () => {
  const f = await healthContextFixture();
  let next = 0;
  let captures = 0;
  let completedCaptures = 0;
  let writes = 0;
  let completedWrites = 0;
  let discards = 0;
  let failDiscard = false;
  const storage = createConversationArtifactStorage(f.database);
  const adapter = {
    ...storage,
    appendToolEvent: (input: Parameters<typeof storage.appendToolEvent>[0]) => {
      writes += 1;
      if (input.event.status === 'completed') completedWrites += 1;
      return storage.appendToolEvent(input);
    },
    discardToolEvent: (
      input: Parameters<typeof storage.discardToolEvent>[0],
    ) => {
      discards += 1;
      if (failDiscard) throw new Error('Synthetic discard failure');
      return storage.discardToolEvent(input);
    },
  };
  const sessions = createConversationSessions({
    retention: createConversationSessionRetention({
      openStorage: async () => adapter,
      createId: () => `id-${++next}`,
      now: () => createdAt,
      captureToolSources: async incoming => {
        captures += 1;
        if (incoming.status === 'completed') completedCaptures += 1;
        return incoming.status !== 'completed'
          ? { event: incoming, dependencies: [] }
          : {
              event: {
                ...incoming,
                sources: [
                  {
                    sourceKind: 'personal_record',
                    sourceId: 'x'.repeat(201),
                    sourceRevision: '1',
                    evidenceId: 'e',
                    evidenceRevision: '2',
                  },
                ],
              },
              dependencies: [],
            };
      },
    }),
  });
  try {
    sessions.setDraft(1, 'First request');
    let started!: () => void;
    let release!: () => void;
    const ready = new Promise<void>(resolve => {
      started = resolve;
    });
    const done = new Promise<void>(resolve => {
      release = resolve;
    });
    const first = sessions.send(1, async (_q, _h, _s, observer) => {
      observer!.onToolEvent!(baseEvent);
      started();
      await done;
      observer!.onToolEvent!({ ...baseEvent, status: 'completed' });
      return { status: 'failure', kind: 'cancelled' };
    });
    await ready;
    sessions.cancel(1);
    release();
    await first;
    expect({
      captures,
      completedCaptures,
      writes,
      completedWrites,
      discards,
    }).toEqual({
      captures: 2,
      completedCaptures: 0,
      writes: 2,
      completedWrites: 0,
      discards: 0,
    });
    expect(sessions.getSnapshot().sessions[0]!.error).not.toBe(
      t('ragConversation.conversation.toolActivitySaveFailed'),
    );

    failDiscard = true;
    sessions.setDraft(1, 'Retry request');
    await sessions.send(1, async (_q, _h, _s, observer) => {
      const retryEvent = { ...baseEvent, operationRunId: 'run-2' };
      observer!.onToolEvent!(retryEvent);
      observer!.onToolEvent!({ ...retryEvent, status: 'completed' });
      return { status: 'answer', answer: 'Synthetic answer', citations: [] };
    });
    expect(sessions.getSnapshot().sessions[0]!.error).toBe(
      t('ragConversation.conversation.toolActivitySaveFailed'),
    );
  } finally {
    sessions.dispose();
    f.close();
  }
});
