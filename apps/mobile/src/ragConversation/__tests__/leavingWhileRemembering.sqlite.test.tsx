import { pairRows } from '../../../test-support/pairRows';
import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import {
  leaveWhileRemembering,
  preference,
  type Moments,
} from '../testSupport/leaveWhileRemembering';

type Case = Moments & {
  readonly name: string;
  readonly spoken?: true;
  readonly marksInAnswer?: true;
};
const leave: NonNullable<Moments['asked']> = app => app.leave();

const cases: readonly Case[] = [
  { name: 'while the model makes the call', called: leave },
  { name: 'after the choice, before the next request', chosen: leave },
  { name: 'while the answer finishes', answering: leave },
  { name: 'during the write', writing: leave },
  {
    name: 'only not active for a moment',
    called(app) {
      app.leave('inactive');
      app.open();
    },
  },
  { name: 'before the model chooses', asked: leave },
  { name: 'while a spoken answer finishes', spoken: true, answering: leave },
  {
    name: 'while a model without tools answers',
    marksInAnswer: true,
    answering: leave,
  },
  {
    name: 'before the answer of a model without tools is complete',
    marksInAnswer: true,
    answering: app => app.leave('inactive'),
  },
  {
    name: 'before a spoken answer is complete',
    spoken: true,
    marksInAnswer: true,
    answering: app => app.leave('inactive'),
  },
];

const models = [APPLE_PROVIDER_ID, 'anthropic-api'];
describe.each(models)('%s', providerId => {
  const run = async (
    input: Parameters<typeof leaveWhileRemembering>[1],
    check: (
      f: Awaited<ReturnType<typeof leaveWhileRemembering>>,
    ) => Promise<void>,
  ) => {
    const f = await leaveWhileRemembering(providerId, input);
    try {
      await check(f);
    } finally {
      f.release();
      await f.close();
    }
  };

  test.each(
    pairRows(cases, models)
      .filter(([, own]) => own === providerId)
      .map(([row]) => row),
  )('leaving $name keeps one memory', async ({ name, ...at }) =>
    run(at, async f => {
      const { os } = f;
      const momentary = name === 'only not active for a moment';
      if (!momentary) {
        expect(await f.savedNotes()).toEqual([]);
        const away = await f.activity();
        const shown = f.shown();
        await f.happens(() => {});
        expect(await f.activity()).toEqual(away);
        await f.happens(os.lock);
        expect(await f.activity()).toEqual(away);
        // In front again before iOS reports the unlock.
        await f.happens(os.open);
        expect(await f.savedNotes()).toEqual([]);
        expect((await f.activity()).saves).toBe(away.saves);
        await f.happens(() => os.leave());
        expect(f.shown().messages.slice(0, shown.messages.length)).toEqual(
          shown.messages,
        );
        await f.happens(os.comeBack);
      }
      await f.goOn();
      await f.answered();
      expect(await f.savedNotes()).toEqual([preference]);
      const answered = f.shown();
      expect(answered.error).toBeFalsy();
      await f.happens(() => os.leave());
      await f.happens(os.lock);
      await f.happens(os.comeBack);
      expect(await f.savedNotes()).toEqual([preference]);
      expect(f.shown()).toEqual(answered);
    }),
  );
});
