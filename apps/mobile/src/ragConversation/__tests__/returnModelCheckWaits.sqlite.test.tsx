import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import {
  leaveWhileRemembering,
  preference,
} from '../testSupport/leaveWhileRemembering';
import { submitPossibilityFixture as submit } from '../testSupport/semanticPossibilityBookmarkFixture';

/** The model is still answering while Health records are removed, so the app
 * reads the shown history again. That read has not finished, or has failed,
 * when the person returns, and the screen wants to check the saved model. */
async function healthRemovedWhileAway(
  providerId: string,
  read: 'unfinished' | 'failed',
  check: (
    f: Awaited<ReturnType<typeof leaveWhileRemembering>>,
    finishRead: () => void,
  ) => Promise<void>,
) {
  let reread: 'normal' | 'unfinished' | 'failed' = 'normal';
  let finishRead = () => {};
  const held = new Promise<void>(resolve => {
    finishRead = resolve;
  });
  let left = false;
  const f = await leaveWhileRemembering(providerId, {
    // Only the first message is left; the next one is sent and answered in front.
    answering: app => {
      if (!left) app.leave();
      left = true;
    },
    heldAnswer: true,
    options: ({ storage }) => {
      const display = conversationSavedHistoryDisplayOption(
        async () => storage,
      );
      return {
        useProtectedPromptHistory: true,
        restoreSessionPage: async () => ({
          turns: [],
          taskCards: [],
          nextCursor: null,
        }),
        async readSavedHistoryDisplay(...page) {
          if (reread === 'unfinished') await held;
          if (reread === 'failed') throw new Error('Synthetic read failure.');
          return display(...page);
        },
      };
    },
  });
  try {
    expect(f.session().busy).toBe(true);
    reread = read;
    await f.happens(() =>
      notifyLocalSourceDeleted('healthkit', new Set(['synthetic-record'])),
    );
    await check(f, () => {
      reread = 'normal';
      finishRead();
    });
  } finally {
    finishRead();
    f.release();
    await f.close();
  }
}

const cases = [APPLE_PROVIDER_ID, 'anthropic-api'].flatMap(providerId =>
  (['unfinished', 'failed'] as const).map(read => ({ providerId, read })),
);

test.each(cases)(
  'the check after a return waits for the answer ($providerId, history read $read)',
  ({ providerId, read }) =>
    healthRemovedWhileAway(providerId, read, async (f, finishRead) => {
      const checks = f.modelCheck.mock.calls.length;
      await f.cover(false);
      await f.happens(f.os.comeBack);
      await f.cover(false);
      await f.happens(() => {});
      expect(f.modelCheck).toHaveBeenCalledTimes(checks);
      expect(f.session().busy).toBe(true);
      finishRead();
      await f.happens(f.release);
      await f.answered();
      expect(await f.savedNotes()).toEqual([preference]);
      expect(f.modelCheck).toHaveBeenCalledTimes(checks + 1);
      // The check happened once; another visit starts no late second one.
      await f.happens(() => f.os.leave());
      await f.cover(false);
      await f.happens(f.os.comeBack);
      expect(f.modelCheck).toHaveBeenCalledTimes(checks + 1);
      expect(await f.savedNotes()).toEqual([preference]);
      // A failed history read takes no message until the person retries it.
      if (read === 'failed') return;
      // The next message checks the model for itself, and its end checks nothing.
      const finishNext = f.holdNextAnswer();
      await submit('오늘은 산책 이야기를 해 볼까요?');
      await f.happens(() => {});
      expect(f.session().busy).toBe(true);
      await f.happens(finishNext);
      await f.answered();
      expect(f.modelCheck).toHaveBeenCalledTimes(checks + 2);
    }),
);

test.each([APPLE_PROVIDER_ID, 'anthropic-api'])(
  'the check after a return waits for a held memory (%s)',
  async providerId => {
    const f = await leaveWhileRemembering(providerId, {
      writing: app => app.leave(),
    });
    try {
      const checks = f.modelCheck.mock.calls.length;
      expect(f.session()).toMatchObject({ busy: false, memoryHeld: true });
      await f.happens(f.os.lock);
      await f.happens(f.os.open);
      await f.cover(true);
      await f.happens(() => {});
      await f.cover(false);
      await f.happens(() => {});
      expect(f.modelCheck).toHaveBeenCalledTimes(checks);
      await f.happens(f.os.unlock);
      expect(await f.savedNotes()).toEqual([preference]);
      expect(f.modelCheck).toHaveBeenCalledTimes(checks + 1);
    } finally {
      await f.close();
    }
  },
);

test.each(cases)(
  'a model that the person changed is checked at once ($providerId, history read $read)',
  ({ providerId, read }) =>
    healthRemovedWhileAway(providerId, read, async (f, finishRead) => {
      const checks = f.modelCheck.mock.calls.length;
      await f.cover(false);
      await f.happens(() => f.replaceModel());
      await f.happens(f.os.comeBack);
      await f.cover(false);
      await f.happens(() => {});
      expect(f.modelCheck.mock.calls.length).toBeGreaterThan(checks);
      finishRead();
      await f.happens(f.release);
      expect(await f.savedNotes()).toEqual([]);
    }),
);

test.each([APPLE_PROVIDER_ID, 'anthropic-api'])(
  'covering the conversation with another screen keeps the memory (%s)',
  async providerId => {
    const f = await leaveWhileRemembering(providerId, { heldAnswer: true });
    try {
      const checks = f.modelCheck.mock.calls.length;
      await f.cover(true);
      await f.happens(() => {});
      await f.cover(false);
      await f.happens(() => {});
      expect(f.modelCheck).toHaveBeenCalledTimes(checks);
      await f.happens(f.release);
      await f.answered();
      expect(await f.savedNotes()).toEqual([preference]);
      expect(f.modelCheck).toHaveBeenCalledTimes(checks + 1);
    } finally {
      f.release();
      await f.close();
    }
  },
);
