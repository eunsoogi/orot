import { pairRows } from '../../../test-support/pairRows';
import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { noteSubject } from '../../memory/noteSubject';
import {
  leaveWhileRemembering,
  passingTime,
  preference,
} from '../testSupport/leaveWhileRemembering';

type Held = Awaited<ReturnType<typeof leaveWhileRemembering>>;

/** One subject each: a newer memory replaces an older one on its subject. */
const spoken = [
  preference,
  '앞으로는 한 번에 한 질문씩 듣고 싶어요.',
  '앞으로 답변은 한국어로 받고 싶어요.',
  '앞으로 설명은 표로 받고 싶어요.',
  '저는 매일 책을 읽어요.',
  '저는 매일 일기를 써요.',
  '저는 주말마다 그림을 그려요.',
  '저는 매일 피아노를 연습해요.',
  '저는 평일마다 기타를 연습해요.',
  '저는 매일 스페인어를 공부해요.',
];

/** Ten statements about four subjects, and what they leave. */
const repeated = [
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
const newest = [
  '앞으로는 한 번에 한 질문씩 듣고 싶어요.',
  '앞으로 설명은 표로 받고 싶어요.',
  '앞으로 답변은 영어로 듣고 싶어요.',
  '앞으로 설명은 간결하게 받고 싶어요.',
];

test('the statements of the long call are about ten subjects', () => {
  expect(new Set(spoken.map(noteSubject)).size).toBe(10);
  expect(new Set(repeated.map(noteSubject)).size).toBe(newest.length);
});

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

const models = [
  { model: 'on-device', providerId: APPLE_PROVIDER_ID },
  { model: 'cloud', providerId: 'anthropic-api' },
];
describe.each(models)('$model', ({ providerId }) => {
  test.each(
    pairRows([3, 10], models)
      .filter(([, own]) => own.providerId === providerId)
      .map(([row]) => row),
  )(
    'a call that finishes %i answers without the person keeps every memory',
    async answers => {
      const words = spoken.slice(0, answers);
      const f = await leaveWhileRemembering(providerId, {
        spoken: true,
        marksInAnswer: true,
        answering: app => app.leave('inactive'),
        routines: true,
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

  test('a long call that returns to a subject keeps its newest memory', async () => {
    const f = await leaveWhileRemembering(providerId, {
      spoken: true,
      marksInAnswer: true,
      answering: app => app.leave('inactive'),
      options: passingTime,
    });
    try {
      for (const next of repeated.slice(1))
        await f.happens(() => {
          f.say(next).catch(() => undefined);
        });
      expect(await written(f)).toEqual([]);
      await f.happens(f.os.comeBack);
      await f.happens(() => {});
      expect(await written(f)).toEqual(newest);
      expect(f.settlements).toHaveLength(repeated.length);
      expect(f.session().memoryHeld).toBe(false);
    } finally {
      await f.close();
    }
  });
});
