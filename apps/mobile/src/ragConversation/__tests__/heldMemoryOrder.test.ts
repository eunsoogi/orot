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

type Port = NonNullable<
  Parameters<typeof createConversationOrdinaryMemoryOwner>[0]
>;

/** Finished answers of one conversation while the app is away and locked.
 * `write` can fail, refuse or interrupt the save of one memory. */
function heldAnswers(
  write: (question: string) => boolean | Promise<boolean> = () => true,
  grant: (attempt: number) => Promise<boolean> = async () => true,
) {
  const app = departingApp();
  const saved: string[] = [];
  let open = 0;
  let attempts = 0;
  let session: Partial<ConversationSession> = {
    modelSelectionAdmissionRevision: 1,
  };
  const change = (next: Partial<ConversationSession>) => {
    session = { ...session, ...next };
  };
  const port: Port = {
    async capture(scope) {
      if (!(await grant((attempts += 1)))) return undefined;
      return {
        database: {} as SqlDatabase,
        deviceEpoch: 'a'.repeat(64),
        generation: 1,
        scope,
        isCurrent: () => true,
      };
    },
    async save(_captured, source, current) {
      open += 1;
      try {
        // However many memories are held, the store sees one write at a time.
        expect(open).toBe(1);
        const written = await write(source.question);
        await settle();
        if (!written || !current()) return false;
        saved.push(source.question);
        return true;
      } finally {
        open -= 1;
      }
    },
  };
  const owner = createConversationOrdinaryMemoryOwner(port, {
    execution: app.execution,
    activeSelection: () => 1,
    find: () => session as ConversationSession,
    update: (_id, next) => change(next),
  });
  app.leave();
  app.lock();
  const { signal } = new AbortController();
  return {
    app,
    owner,
    saved,
    change,
    held: () => session.memoryHeld,
    async released() {
      for (let turn = 0; turn < 60 && session.memoryHeld; turn += 1)
        await settle();
      expect(session.memoryHeld).toBe(false);
    },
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
test('every memory held during a long absence is saved once, in order', async () => {
  const { app, saved, answer, released } = heldAnswers();
  for (const question of questions) await answer(question);
  // One wait for the return stands for all of them.
  expect(app.waiting()).toBe(2);
  app.open();
  await settle();
  expect(saved).toEqual([]);
  app.unlock();
  await released();
  expect(saved).toEqual(questions);
  app.leave();
  app.comeBack();
  await settle();
  expect(saved).toEqual(questions);
  expect(app.waiting()).toBe(0);
});

test.each([
  ['fails', () => Promise.reject(new Error('Synthetic storage failure.'))],
  ['is refused', () => false],
])('a save that %s holds back no other memory', async (_, lost) => {
  const { app, saved, answer, released } = heldAnswers(question =>
    question === questions[0] ? lost() : true,
  );
  for (const question of questions) await answer(question);
  app.comeBack();
  await released();
  expect(saved).toEqual(questions.slice(1));
});

test('leaving during the second write keeps the order and saves each once', async () => {
  let left = false;
  const f = heldAnswers(question => {
    if (question === questions[1] && !left) {
      left = true;
      f.app.leave();
    }
    return true;
  });
  for (const question of questions) await f.answer(question);
  f.app.comeBack();
  for (let turn = 0; turn < 20; turn += 1) await settle();
  expect(f.saved).toEqual(questions.slice(0, 1));
  expect(f.held()).toBe(true);
  f.app.comeBack();
  await f.released();
  expect(f.saved).toEqual(questions);
});

test.each([
  { attempt: 1, on: true, setting: 'on', kept: questions },
  { attempt: 2, on: false, setting: 'off', kept: [questions[0], questions[2]] },
])(
  'a setting that is read late and is $setting keeps the others in order',
  async ({ attempt, on, kept }) => {
    let read = () => {};
    const reading = new Promise<void>(resolve => {
      read = resolve;
    });
    const { app, saved, answer, released } = heldAnswers(
      () => true,
      async current => {
        if (current !== attempt) return true;
        await reading;
        return on;
      },
    );
    for (const question of questions) await answer(question);
    read();
    await settle();
    app.comeBack();
    await released();
    expect(saved).toEqual(kept);
  },
);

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
