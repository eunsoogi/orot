import type { SqlDatabase } from '@orot/storage';
import { createConversationOrdinaryMemoryOwner } from '../conversationOrdinaryMemoryOwner';
import { departingApp } from '../testSupport/departingApp';

const questions = [
  'For future replies, I prefer concise answers.',
  'For future replies, I prefer answers in Korean.',
  'For future replies, I prefer one question at a time.',
];

const settle = () => new Promise<void>(resolve => setImmediate(resolve));

/** A long spoken call can finish many answers while the app is away. */
test('memories held during a long absence keep the limit of two open saves', async () => {
  const app = departingApp();
  const saved: string[] = [];
  const owner = createConversationOrdinaryMemoryOwner(
    {
      capture: async scope => ({
        database: {} as SqlDatabase,
        deviceEpoch: 'a'.repeat(64),
        generation: 1,
        scope,
        isCurrent: () => true,
      }),
      async save(_captured, source, current) {
        if (!current()) return false;
        saved.push(source.question);
        return true;
      },
    },
    { execution: app.execution },
  );
  app.leave();
  app.lock();
  const { signal } = new AbortController();
  for (const question of questions) {
    const memory = owner.begin(1, question, signal, 'spoken')!;
    const observer = memory.wrap(
      {
        ordinaryMemorySource: () => ({
          requestId: question,
          sessionId: 'synthetic-call',
          sessionVersion: 0,
          question,
          createdAt: '2026-11-22T00:00:00.000Z',
        }),
      },
      {},
    );
    await observer.onRetentionCandidate(
      {
        question,
        answer: 'Synthetic answer.',
        proactiveMemory: true,
        providerId: 'synthetic',
        modelId: 'synthetic',
        sources: [],
        citations: [],
      },
      signal,
    );
    memory.show();
    await settle();
  }
  expect(saved).toEqual([]);
  app.open();
  await settle();
  expect(saved).toEqual([]);
  app.unlock();
  await settle();
  expect([...saved].sort()).toEqual([questions[1], questions[2]].sort());
  app.leave();
  app.comeBack();
  await settle();
  expect(saved).toHaveLength(2);
  owner.dispose();
});
