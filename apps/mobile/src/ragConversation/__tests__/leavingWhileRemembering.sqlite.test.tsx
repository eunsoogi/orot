import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import {
  leaveWhileRemembering,
  preference,
  type Moments,
} from '../testSupport/leaveWhileRemembering';

type Case = Moments & { readonly name: string; readonly spoken?: true };
const cases: readonly Case[] = [
  { name: 'while the answer is awaited', answering: app => app.leave() },
  { name: 'during the write', writing: app => app.leave() },
  {
    name: 'only not active for a moment',
    answering(app) {
      app.leave('inactive');
      app.open();
    },
  },
  {
    name: 'while a spoken answer is awaited',
    spoken: true,
    answering: app => app.leave(),
  },
];

describe.each([APPLE_PROVIDER_ID, 'anthropic-api'])('%s', providerId => {
  test.each(cases)(
    'leaving $name keeps one memory',
    async ({ name, ...at }) => {
      const f = await leaveWhileRemembering(providerId, at);
      const { os } = f;
      try {
        const shown = f.shown().messages;
        if (name !== 'only not active for a moment') {
          await f.happens(() => {});
          await f.happens(os.lock);
          await f.happens(os.open);
          await f.happens(() => os.leave());
          expect(f.shown().messages.slice(0, shown.length)).toEqual(shown);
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
      } finally {
        f.release();
        await f.close();
      }
    },
  );
});
