import type { SqlDatabase } from '@orot/storage';
import { createConversationOrdinaryMemoryOwner } from '../conversationOrdinaryMemoryOwner';
import type { ConversationSession } from '../conversationSessionTypes';
import { departingApp } from '../testSupport/departingApp';

const questions = [
  'For future replies, I prefer concise answers.',
  'For future replies, I prefer answers in Korean.',
  'For future replies, I prefer one question at a time.',
];

const settle = () => new Promise<void>(resolve => setImmediate(resolve));

/** Finished answers of one conversation while the app is away and locked. */
function heldAnswers() {
  const app = departingApp();
  const saved: string[] = [];
  let session: Partial<ConversationSession> = {
    modelSelectionAdmissionRevision: 1,
  };
  const change = (next: Partial<ConversationSession>) => {
    session = { ...session, ...next };
  };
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
    {
      execution: app.execution,
      activeSelection: () => 1,
      find: () => session as ConversationSession,
      update: (_id, next) => change(next),
    },
  );
  app.leave();
  app.lock();
  const { signal } = new AbortController();
  return {
    app,
    owner,
    saved,
    change,
    held: () => session.memoryHeld,
    async answer(question: string) {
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
    },
  };
}

/** A long spoken call can finish many answers while the app is away. */
test('memories held during a long absence keep the limit of two open saves', async () => {
  const { app, owner, saved, answer } = heldAnswers();
  for (const question of questions) await answer(question);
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

test.each<[string, Partial<ConversationSession>]>([
  ['was read again under a new lease', { modelSelectionAdmissionRevision: 2 }],
  ['is being removed', { quarantined: true }],
])('nothing is saved when the conversation %s', async (_, next) => {
  const { app, saved, change, answer, held } = heldAnswers();
  await answer(questions[0]!);
  expect(held()).toBe(true);
  change(next);
  app.comeBack();
  await settle();
  expect(saved).toEqual([]);
  expect(held()).toBe(false);
});

test('dropping a held memory ends its wait before the return', async () => {
  const { app, owner, saved, answer, held } = heldAnswers();
  await answer(questions[0]!);
  owner.discardRequest(1);
  await settle();
  expect(held()).toBe(true);
  owner.discard(1);
  await settle();
  expect(held()).toBe(false);
  app.comeBack();
  await settle();
  expect(saved).toEqual([]);
});
