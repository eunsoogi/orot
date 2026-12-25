import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import {
  leaveWhileRemembering,
  preference,
} from '../testSupport/leaveWhileRemembering';

type Held = Awaited<ReturnType<typeof leaveWhileRemembering>>;

const spoken = [
  preference,
  '앞으로 설명은 자세하게 듣고 싶어요.',
  '앞으로는 한 번에 한 질문씩 듣고 싶어요.',
  '앞으로 답변은 한국어로 받고 싶어요.',
  '앞으로 답변은 간결하게 받고 싶어요.',
  '앞으로 설명은 표로 받고 싶어요.',
  '앞으로 답변은 영어로 듣고 싶어요.',
  '앞으로 자세한 설명을 선호해요.',
  '앞으로 짧은 답변을 선호해요.',
  '앞으로 설명은 간결하게 받고 싶어요.',
];

/** The saved words in the order in which they were written. */
const written = async (f: Held) =>
  (
    await f.database.execute(
      "SELECT json_extract(payload_json, '$.details') AS words " +
        'FROM manual_history_entries ORDER BY rowid',
    )
  ).rows.map(row => row.words);

/** Everything the app could do for the held memories. */
const activity = async (f: Held) => ({
  ...(await f.activity()),
  modelCalls: f.model.generate.mock.calls.length,
  searches: f.model.search.mock.calls.length,
  modelChecks: f.modelCheck.mock.calls.length,
});

describe.each([
  { model: 'on-device', providerId: APPLE_PROVIDER_ID },
  { model: 'cloud', providerId: 'anthropic-api' },
])('$model', ({ providerId }) => {
  test.each([3, 10])(
    'a call that finishes %i answers without the person keeps every memory',
    async answers => {
      const words = spoken.slice(0, answers);
      const f = await leaveWhileRemembering(providerId, {
        spoken: true,
        marksInAnswer: true,
        answering: app => app.leave('inactive'),
      });
      try {
        for (const next of words.slice(1))
          await f.happens(() => {
            f.say(next).catch(() => undefined);
          });
        expect(f.session()).toMatchObject({ busy: false, memoryHeld: true });
        const shown = f.shown();
        expect(shown.messages).toEqual(expect.arrayContaining(words));
        const away = await activity(f);
        expect(away.saves).toBe(0);
        // In front again before iOS reports the unlock, and away once more.
        for (const change of [
          () => f.os.leave(),
          f.os.lock,
          f.os.open,
          () => f.os.leave(),
          f.os.unlock,
        ]) {
          await f.happens(change);
          expect(await activity(f)).toEqual(away);
          expect(f.shown()).toEqual(shown);
        }
        await f.happens(f.os.comeBack);
        await f.happens(() => {});
        expect(await written(f)).toEqual(words);
        const saved = await activity(f);
        expect(saved).toMatchObject({
          saves: answers,
          modelCalls: away.modelCalls,
        });
        expect(f.session().memoryHeld).toBe(false);
        await f.happens(() => f.os.leave());
        await f.happens(f.os.lock);
        await f.happens(f.os.comeBack);
        expect(await activity(f)).toEqual(saved);
        expect(f.shown()).toEqual(shown);
      } finally {
        await f.close();
      }
    },
  );
});
