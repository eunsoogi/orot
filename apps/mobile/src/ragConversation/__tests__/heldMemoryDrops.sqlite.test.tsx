import { pairRows } from '../../../test-support/pairRows';
import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import {
  notifyLocalDataCleared,
  notifyLocalSourceDeleted,
} from '../../storage/localDataClearEvents';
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
];

/** Changes that remove what the person said while its memory waits. */
const removals: readonly {
  readonly name: string;
  readonly remove: (f: Held) => unknown;
}[] = [
  {
    name: 'the conversation is deleted',
    remove: f => f.conversations().remove(f.session().id),
  },
  {
    name: 'a source is deleted',
    remove: () => notifyLocalSourceDeleted('local'),
  },
  { name: 'all data is cleared', remove: () => notifyLocalDataCleared() },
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
  describe.each([
    { choice: 'called a tool', marksInAnswer: undefined },
    { choice: 'marked its answer', marksInAnswer: true as const },
  ])('the model $choice', ({ marksInAnswer }) => {
    test.each(
      pairRows(
        changes,
        models.flatMap(model =>
          [undefined, true].map(marks => [model, marks] as const),
        ),
      )
        .filter(([, own]) => own[0] === providerId && own[1] === marksInAnswer)
        .map(([row]) => row),
    )('nothing is saved when $name', ({ change }) =>
      heldMemory(providerId, { marksInAnswer, writing: leave }, async f => {
        expect(f.session().busy).toBe(false);
        await f.happens(f.os.lock);
        await f.happens(f.os.open);
        await f.happens(() => change(f));
        await f.happens(f.os.unlock);
        expect(await f.savedNotes()).toEqual([]);
      }),
    );
  });

  test('nothing is saved when the answer is stopped', () =>
    heldMemory(providerId, { answering: leave, heldAnswer: true }, async f => {
      expect(f.session().busy).toBe(true);
      await f.happens(() => f.conversations().cancel(f.session().id));
      await f.happens(f.release);
      await f.happens(f.os.comeBack);
      expect(await f.savedNotes()).toEqual([]);
      expect(f.session().memoryHeld).toBeFalsy();
    }));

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

  test.each(
    [...pairRows([2, 3], models), [3, APPLE_PROVIDER_ID] as const]
      .filter(([, own]) => own === providerId)
      .map(([row]) => row),
  )('of %i spoken answers without the person, none loses its memory', answers =>
    heldMemory(
      providerId,
      {
        spoken: true,
        marksInAnswer: true,
        answering: app => app.leave('inactive'),
      },
      async f => {
        const spoken = [
          preference,
          // One subject each: a newer memory replaces one on the same subject.
          '앞으로 답변은 한국어로 받고 싶어요.',
          '앞으로는 한 번에 한 질문씩 듣고 싶어요.',
        ].slice(0, answers);
        for (const words of spoken.slice(1))
          await f.happens(() => {
            f.say(words).catch(() => undefined);
          });
        expect(await f.savedNotes()).toEqual([]);
        await f.happens(f.os.comeBack);
        expect((await f.savedNotes()).sort()).toEqual(spoken.sort());
        expect(f.settlements).toHaveLength(answers);
      },
    ),
  );

  test.each(
    pairRows(removals, models)
      .filter(([, own]) => own === providerId)
      .map(([row]) => row),
  )('nothing is held or saved after $name', ({ remove }) =>
    heldMemory(
      providerId,
      {
        spoken: true,
        marksInAnswer: true,
        answering: app => app.leave('inactive'),
      },
      async f => {
        await f.happens(() => {
          f.say('앞으로 답변은 한국어로 받고 싶어요.').catch(() => undefined);
        });
        expect(f.session().memoryHeld).toBe(true);
        const held = f.os.waiting();
        await f.happens(() => remove(f));
        // Both memories are dropped at once, not only refused at the return.
        expect(f.os.waiting()).toBeLessThan(held);
        expect(f.session().memoryHeld).toBeFalsy();
        await f.happens(f.os.comeBack);
        expect(await f.savedNotes()).toEqual([]);
        expect(f.settlements).toHaveLength(0);
      },
    ),
  );

  test('an answer that iOS ended keeps nothing', () =>
    heldMemory(providerId, { answering: leave, heldAnswer: true }, async f => {
      expect(f.session().busy).toBe(true);
      await f.happens(f.os.lock);
      await f.happens(f.release);
      await f.happens(f.os.comeBack);
      await f.answered();
      expect(await f.savedNotes()).toEqual([]);
    }));

  test.each(
    pairRows(['unknown', 'error'] as const, models)
      .filter(([, own]) => own === providerId)
      .map(([row]) => row),
  )(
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
