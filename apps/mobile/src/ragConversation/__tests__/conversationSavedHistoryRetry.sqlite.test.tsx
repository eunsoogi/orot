import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { modelReply } from '../../aiFeatures/integration/testSupport/rememberingModel';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { t } from '../../i18n';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import {
  leaveWhileRemembering,
  preference,
} from '../testSupport/leaveWhileRemembering';
import { submitPossibilityFixture as submit } from '../testSupport/semanticPossibilityBookmarkFixture';

/** A real mounted Conversation and SQLite display reader; only the transient
 * read failures and the selected models are synthetic. */
async function historyRetryFixture(providerId: string, heldAnswer: boolean) {
  let failures = 0;
  let reads = 0;
  const f = await leaveWhileRemembering(providerId, {
    heldAnswer: heldAnswer ? true : undefined,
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
          reads++;
          if (failures > 0) {
            failures--;
            throw new Error('Synthetic saved history read failure.');
          }
          return display(...page);
        },
      };
    },
  });
  return {
    ...f,
    readCount: () => reads,
    fail: (count: number) => {
      failures = count;
    },
    async removeHealth() {
      await f.happens(() =>
        notifyLocalSourceDeleted('healthkit', new Set(['synthetic-record'])),
      );
      await waitFor(() => expect(f.session().restoreFailed).toBe(true));
    },
  };
}

const providers = [APPLE_PROVIDER_ID, 'anthropic-api'];
const nextQuestion = '오늘은 산책 이야기를 해 볼까요?';

test.each(providers)(
  'a failed display read during an answer retries once when it ends (%s)',
  async providerId => {
    const f = await historyRetryFixture(providerId, true);
    try {
      expect(f.session().busy).toBe(true);
      const before = f.readCount();
      f.fail(1);
      await f.removeHealth();
      expect(f.readCount()).toBe(before + 1);
      expect(f.session().busy).toBe(true);
      await f.happens(f.release);
      await f.answered();
      await waitFor(() => expect(f.readCount()).toBe(before + 2));
      await waitFor(() => expect(f.session().restoreFailed).toBe(false));
      expect(await f.savedNotes()).toEqual([preference]);
      expect(f.session().savedHistoryDisplay?.map(item => item.row)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: 'answer',
            question: preference,
            answer: expect.stringContaining(modelReply),
          }),
        ]),
      );
      expect(screen.getAllByText(preference).length).toBeGreaterThan(0);
      expect(
        screen.getAllByText(new RegExp(modelReply)).length,
      ).toBeGreaterThan(0);
      await f.happens(() => {});
      expect(f.readCount()).toBe(before + 2);
    } finally {
      f.release();
      await f.close();
    }
  },
);

test.each(providers)(
  'after a failed automatic retry a new Send reads once before dispatch (%s)',
  async providerId => {
    const f = await historyRetryFixture(providerId, true);
    try {
      const before = f.readCount();
      f.fail(2);
      await f.removeHealth();
      await f.happens(f.release);
      await f.answered();
      await waitFor(() => expect(f.readCount()).toBe(before + 2));
      expect(f.session().restoreFailed).toBe(true);
      await f.happens(f.os.leave);
      await f.happens(f.os.lock);
      await f.happens(f.os.comeBack);
      expect(f.readCount()).toBe(before + 2);
      const finish = f.holdNextAnswer();
      await submit(nextQuestion);
      try {
        await waitFor(() => expect(f.session().busy).toBe(true));
        expect(f.readCount()).toBe(before + 3);
        expect(f.session().restoreFailed).toBe(false);
      } finally {
        await f.happens(finish);
        await f.answered();
      }
      expect(await f.savedNotes()).toEqual([preference]);
    } finally {
      f.release();
      await f.close();
    }
  },
);

test.each(providers)(
  'a failed idle history read is retried only by Send and preserves typed input on refusal (%s)',
  async providerId => {
    const f = await historyRetryFixture(providerId, false);
    try {
      await f.answered();
      const before = f.readCount();
      f.fail(2);
      await f.removeHealth();
      expect(f.readCount()).toBe(before + 1);
      const modelCalls = f.model.generate.mock.calls.length;
      await f.happens(() => {});
      expect(f.readCount()).toBe(before + 1);
      await submit(nextQuestion);
      await waitFor(() => expect(f.readCount()).toBe(before + 2));
      await waitFor(() =>
        expect(
          screen.getByText(t('ragConversation.preflight.failed')),
        ).toBeVisible(),
      );
      expect(f.model.generate).toHaveBeenCalledTimes(modelCalls);
      expect(f.session().draft).toBe(nextQuestion);
      expect(f.session().restoreFailed).toBe(true);
    } finally {
      f.release();
      await f.close();
    }
  },
);

test.each(providers)(
  'a manual transcript Retry after the failed automatic retry reads once without dispatch (%s)',
  async providerId => {
    const f = await historyRetryFixture(providerId, true);
    try {
      const before = f.readCount();
      f.fail(2);
      await f.removeHealth();
      await f.happens(f.release);
      await f.answered();
      await waitFor(() => expect(f.readCount()).toBe(before + 2));
      expect(f.session().restoreFailed).toBe(true);
      const calls = f.model.generate.mock.calls.length;
      const label = t('ragConversation.history.retryRestore');
      await fireEvent.press(screen.getByText(label));
      await waitFor(() => expect(f.session().restoreFailed).toBe(false));
      expect(f.readCount()).toBe(before + 3);
      expect(f.model.generate).toHaveBeenCalledTimes(calls);
      expect(await f.savedNotes()).toEqual([preference]);
    } finally {
      f.release();
      await f.close();
    }
  },
);
