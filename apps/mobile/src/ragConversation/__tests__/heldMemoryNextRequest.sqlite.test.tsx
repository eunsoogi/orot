import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { apple } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { chatGPTCredentialMutation } from '../../providers/chatGPTConsentIdentity';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import {
  leaveWhileRemembering,
  preference,
} from '../testSupport/leaveWhileRemembering';

jest.mock('../../providers/selection/warmAccountSelection', () => ({
  warmAccountSelection: async (_model: unknown, current: () => boolean) => ({
    current,
    assertCurrent() {
      if (!current()) throw new Error('Synthetic account change.');
    },
  }),
}));

type Held = Awaited<ReturnType<typeof leaveWhileRemembering>>;
type Input = Parameters<typeof leaveWhileRemembering>[1];

// Another subject than the first memory: a newer one on the same subject
// replaces the older one (#4483).
const second = '앞으로 답변은 한국어로 받고 싶어요.';
const sameSubject = '앞으로 설명은 자세하게 듣고 싶어요.';
const smallTalk = '오늘은 산책 이야기를 해 볼까요?';
const plan = `chatgpt-plan:owner:${apple.modelId}`;
const models = [
  { model: 'on-device', providerId: APPLE_PROVIDER_ID },
  { model: 'API key', providerId: 'anthropic-api' },
  { model: 'ChatGPT plan', providerId: plan },
];

/** The first spoken answer finishes just after the app is left, so its memory
 * is held. The call goes on without the person. */
const call: Input = {
  spoken: true,
  marksInAnswer: true,
  answering: app => app.leave('inactive'),
};

/** Each request gets a later time, as in the app. */
const passingTime: Input['options'] = f => {
  let turn = 0;
  return {
    retention: createConversationSessionRetention({
      openStorage: async () => f.storage,
      createId: () => `later-${++turn}`,
      now: () => new Date(Date.UTC(2026, 10, 16, 0, 0, ++turn)).toISOString(),
    }),
  };
};

async function duringCall(
  providerId: string,
  check: (f: Held) => Promise<void>,
  input = call,
) {
  const f = await leaveWhileRemembering(providerId, input);
  try {
    expect(f.session()).toMatchObject({ busy: false, memoryHeld: true });
    await check(f);
  } finally {
    f.release();
    await f.close();
  }
}

const say = (f: Held, words: string) =>
  f.happens(() => {
    f.say(words).catch(() => undefined);
  });

/** The ways in which the request after the finished answer can end. */
const ends: readonly {
  readonly how: string;
  readonly end: (f: Held) => unknown;
}[] = [
  {
    how: 'the person stops it',
    end: f => f.conversations().cancel(f.session().id),
  },
  { how: 'the person speaks over it', end: f => f.endSpeech() },
  { how: 'iOS ends it because of a lock', end: f => f.os.lock() },
];

describe.each(models)('$model', ({ providerId }) => {
  test('the memory of each answer of the call is saved once', () =>
    duringCall(providerId, async f => {
      await say(f, second);
      expect(await f.savedNotes()).toEqual([]);
      await f.happens(f.os.comeBack);
      expect((await f.savedNotes()).sort()).toEqual(
        [preference, second].sort(),
      );
      expect(f.session().memoryHeld).toBe(false);
    }));

  test('two held memories on one subject leave the newer one', () =>
    duringCall(
      providerId,
      async f => {
        await say(f, sameSubject);
        expect(await f.savedNotes()).toEqual([]);
        await f.happens(f.os.comeBack);
        expect(await f.savedNotes()).toEqual([sameSubject]);
        expect(f.session().memoryHeld).toBe(false);
      },
      { ...call, options: passingTime },
    ));

  test('a memory chosen with the save tool outlives a later answer without one', () =>
    duringCall(
      providerId,
      async f => {
        await say(f, smallTalk);
        await f.happens(f.os.comeBack);
        expect(await f.savedNotes()).toEqual([preference]);
      },
      { ...call, marksInAnswer: undefined },
    ));

  test.each(ends)('the next request ends and $how', ({ end }) =>
    duringCall(providerId, async f => {
      const release = f.holdNextAnswer();
      await say(f, second);
      expect(f.session().busy).toBe(true);
      await f.happens(() => end(f));
      expect(f.session()).toMatchObject({ busy: false, memoryHeld: true });
      // The late answer of the ended request changes nothing.
      await f.happens(release);
      expect(await f.savedNotes()).toEqual([]);
      await f.happens(f.os.comeBack);
      expect(await f.savedNotes()).toEqual([preference]);
      await f.happens(() => f.os.leave());
      await f.happens(f.os.comeBack);
      expect(await f.savedNotes()).toEqual([preference]);
    }),
  );

  test('steering the next request drops only the memory of that request', () =>
    duringCall(providerId, async f => {
      const release = f.holdNextAnswer();
      await say(f, second);
      await f.happens(() => f.conversations().steer(f.session().id));
      await f.happens(release);
      expect(f.session()).toMatchObject({ busy: false, memoryHeld: true });
      await f.happens(f.os.comeBack);
      expect(await f.savedNotes()).toEqual([preference]);
    }));

  test('a stop before the next request is sent keeps the memory', () =>
    duringCall(providerId, async f => {
      f.modelCheck.mockImplementationOnce(() => new Promise(() => {}));
      await say(f, second);
      expect(f.session().preparingSend).toBe(true);
      await f.happens(() => f.conversations().cancel(f.session().id));
      expect(f.session().preparingSend).toBe(false);
      await f.happens(f.os.comeBack);
      expect(await f.savedNotes()).toEqual([preference]);
    }));

  test('an answer that also began while the app was away keeps its memory', () =>
    duringCall(providerId, async f => {
      await say(f, second);
      f.holdNextAnswer();
      await say(f, smallTalk);
      expect(f.session().busy).toBe(true);
      await f.happens(f.os.lock);
      expect(f.session().busy).toBe(false);
      await f.happens(f.os.comeBack);
      expect((await f.savedNotes()).sort()).toEqual(
        [preference, second].sort(),
      );
    }));

  test('another model drops the memories of the whole call', () =>
    duringCall(providerId, async f => {
      await say(f, second);
      await f.happens(() => f.replaceModel());
      await f.happens(f.os.comeBack);
      expect(await f.savedNotes()).toEqual([]);
      expect(f.session().memoryHeld).toBe(false);
    }));

  test('another conversation drops the memories of the whole call', () =>
    duringCall(providerId, async f => {
      await say(f, second);
      await f.happens(() => f.openAnotherAndReturn());
      await f.happens(f.os.comeBack);
      expect(await f.savedNotes()).toEqual([]);
    }));
});

test.each([
  {
    account: 'API key',
    providerId: 'anthropic-api',
    replace: (f: Held) => f.replaceAccount(),
  },
  {
    account: 'ChatGPT account',
    providerId: plan,
    replace: () => chatGPTCredentialMutation.begin()(),
  },
])(
  'another $account drops the memories of the whole call',
  ({ providerId, replace }) =>
    duringCall(providerId, async f => {
      await say(f, second);
      await f.happens(() => replace(f));
      await f.happens(f.os.comeBack);
      expect(await f.savedNotes()).toEqual([]);
    }),
);
