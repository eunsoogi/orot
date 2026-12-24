import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import {
  leaveWhileRemembering,
  preference,
} from '../testSupport/leaveWhileRemembering';

type Held = Awaited<ReturnType<typeof leaveWhileRemembering>>;

/** What happens after the answer while its memory waits for the unlock. */
const changes: readonly {
  readonly name: string;
  readonly change: (f: Held) => unknown;
}[] = [
  { name: 'the setting is off', change: f => f.setAutomatic(false) },
  {
    name: 'the setting is off and on again',
    async change(f) {
      await f.setAutomatic(false);
      await f.setAutomatic(true);
    },
  },
  { name: 'another model is chosen', change: f => f.replaceModel() },
  {
    name: 'another conversation is opened and left again',
    change: f => f.openAnotherAndReturn(),
  },
  {
    name: 'the conversation is stopped',
    change: f => f.conversations().cancel(f.session().id),
  },
];

/** The answer is on screen and its memory is not committed yet. */
const leave = (app: Held['os']) => app.leave();

const models = [APPLE_PROVIDER_ID, 'anthropic-api'];

async function heldMemory(
  providerId: string,
  input: Parameters<typeof leaveWhileRemembering>[1],
  check: (f: Held) => Promise<void>,
) {
  const f = await leaveWhileRemembering(providerId, input);
  try {
    await check(f);
  } finally {
    f.release();
    await f.close();
  }
}

describe.each(models)('%s', providerId => {
  test.each(changes)('nothing is saved when $name', ({ change }) =>
    heldMemory(providerId, { writing: leave }, async f => {
      expect(f.session().busy).toBe(false);
      await f.happens(f.os.lock);
      await f.happens(f.os.open);
      await f.happens(() => change(f));
      await f.happens(f.os.unlock);
      expect(await f.savedNotes()).toEqual([]);
    }),
  );

  test('without a change the same steps save once', () =>
    heldMemory(providerId, { writing: leave }, async f => {
      await f.happens(f.os.lock);
      await f.happens(f.os.open);
      expect(await f.savedNotes()).toEqual([]);
      // The person leaves again before the write could start.
      await f.happens(() => f.os.leave());
      await f.happens(f.os.comeBack);
      expect(await f.savedNotes()).toEqual([preference]);
      expect(f.settlements).toHaveLength(2);
    }));

  test('a spoken conversation that goes on without the person keeps the last two memories', () =>
    heldMemory(
      providerId,
      {
        spoken: true,
        marksInAnswer: true,
        answering: app => app.leave('inactive'),
      },
      async f => {
        const later = [
          '앞으로 설명은 자세하게 듣고 싶어요.',
          '앞으로는 한 번에 한 질문씩 듣고 싶어요.',
        ];
        for (const words of later)
          await f.happens(() => {
            f.say(words).catch(() => undefined);
          });
        expect(f.model.steps.length).toBeGreaterThan(2);
        expect(await f.savedNotes()).toEqual([]);
        await f.happens(f.os.comeBack);
        expect((await f.savedNotes()).sort()).toEqual([...later].sort());
      },
    ));

  test('an answer that iOS ended keeps nothing', () =>
    heldMemory(providerId, { answering: leave, heldAnswer: true }, async f => {
      expect(f.session().busy).toBe(true);
      await f.happens(f.os.lock);
      await f.happens(f.release);
      await f.happens(f.os.comeBack);
      await f.answered();
      expect(await f.savedNotes()).toEqual([]);
    }));

  test.each(['unknown', 'error'] as const)(
    'an unclear answer about the lock (%s) keeps the memory waiting',
    protection =>
      heldMemory(providerId, { writing: leave }, async f => {
        f.os.answerProtection(protection);
        await f.happens(f.os.open);
        expect(await f.savedNotes()).toEqual([]);
        expect(f.settlements).toHaveLength(1);
        f.os.answerProtection();
        await f.happens(f.os.unlock);
        expect(await f.savedNotes()).toEqual([preference]);
      }),
  );

  test('a failed save leaves the answer as it is', () =>
    heldMemory(providerId, { writing: leave, failingSave: true }, async f => {
      const answered = f.shown();
      await f.happens(f.os.comeBack);
      expect(f.shown()).toEqual(answered);
      expect(answered.error).toBeFalsy();
      expect(await f.savedNotes()).toEqual([]);
    }));
});

test('nothing is saved when the account is replaced', () =>
  heldMemory('anthropic-api', { writing: leave }, async f => {
    f.replaceAccount();
    await f.happens(f.os.comeBack);
    expect(await f.savedNotes()).toEqual([]);
  }));
