import { pairRows } from '../../../test-support/pairRows';
import '../testSupport/hideConversationSavedRecaps';
import '../../../test-support/mocks/conversationExecution';
import { createDailyReportIdentity } from '@orot/domain';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { createDailyReminderConversation } from '../../appointmentReminders/dailyReminderConversation';
import { parseDailyReminderEntry } from '../../appointmentReminders/dailyReminderDelivery';
import { createNavigationController } from '../../navigation/navigationController';
import { replyFocus } from '../../replyNotifications/replyFocus';
import { createReplyOpen } from '../../replyNotifications/replyOpen';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import {
  minute,
  saveTurn,
} from '../../storage/testSupport/joinedConversationFixture';
import {
  cloud,
  joinedScreen,
  onDevice,
  selectModel,
} from '../testSupport/joinedScreenFixture';

const phase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = phase;
  const target = replyFocus.get();
  if (target) replyFocus.clear(target);
});

const models = [
  { from: 'on-device', first: onDevice, second: cloud },
  { from: 'cloud', first: cloud, second: onDevice },
];
const reminder = parseDailyReminderEntry(
  { kind: 'daily_report', deliveryTimestamp: '1700000000' },
  'Asia/Seoul',
)!;
const settle = () =>
  act(() => new Promise<void>(resolve => setTimeout(resolve, 80)));

/** 24 turns of the first model with a reminder card near the first one. */
async function stored(
  first: typeof onDevice,
  run: (
    f: ReturnType<typeof joinedScreen> & {
      /** Mounts away from Conversation, opens the notification, then enters. */
      enter: (
        open: (
          input: Parameters<typeof createReplyOpen>[0],
        ) => Promise<unknown>,
      ) => Promise<string>;
      cards: () => Promise<unknown[]>;
      sessionOf: (question: string) => Promise<unknown>;
    },
  ) => Promise<void>,
  turns = 24,
) {
  await withMigratedDatabase(async ({ database }) => {
    const f = joinedScreen(database, first);
    await selectModel(f.storage, first, 'earlier', minute(0));
    for (let turn = 0; turn < turns; turn++)
      await saveTurn(f.storage, 'earlier', `0-${turn}`, minute(turn));
    await f.storage.writeTaskCard({
      sessionId: 'earlier',
      sessionVersion: 0,
      id: reminder.entryKey,
      createdAt: minute(1),
      expectedRevision: null,
      task: {
        kind: 'daily_report',
        identity: createDailyReportIdentity('2023-11-15', 'Asia/Seoul'),
        reminder: true,
      },
    });
    let view: Awaited<ReturnType<typeof f.mount>> | undefined;
    try {
      await run({
        ...f,
        async enter(open) {
          f.leave(true);
          view = await f.mount();
          await settle();
          const controller =
            createNavigationController<AppNavigationRoute>('root');
          await act(async () => {
            expect(
              await open({
                controller,
                sessions: f.store(),
                retention: f.options.retention,
                read: async () => ({ createdAt: minute(2) }),
                canEnter: () => true,
                confirm: async () => 'approved',
              }),
            ).toBe('opened');
          });
          f.leave(false);
          await view.rerender(f.screen());
          return controller.getSnapshot().currentRoute.name;
        },
        cards: async () =>
          (
            await database.execute('SELECT * FROM conversation_task_cards')
          ).rows.map(row => ({ ...row })),
        sessionOf: async question =>
          (
            await database.execute(
              'SELECT session_id FROM conversation_requests WHERE question = ?',
              [question],
            )
          ).rows[0]?.session_id,
      });
    } finally {
      await view?.unmount();
    }
  });
}
const layout = (testID: string, y: number) =>
  fireEvent(screen.getByTestId(testID), 'layout', {
    nativeEvent: { layout: { x: 0, y, width: 390, height: 80 } },
  });
const send = async (text: string) => {
  await fireEvent.changeText(
    screen.getByTestId('rag-conversation-input'),
    text,
  );
  await fireEvent.press(screen.getByTestId('rag-conversation-send'));
  expect(await screen.findByText('Synthetic new reply')).toBeTruthy();
};

test.each(
  pairRows(
    models.flatMap(model =>
      [true, false].map(changed => ({ ...model, changed })),
    ),
    ['0-1', '0-23'],
  ).map(([row, target]) => ({ ...row, target })),
)(
  'a reply notification opens at $target, first model $from, model changed before the entry: $changed',
  async ({ first, second, target, changed }) => {
    await stored(first, async f => {
      if (changed) f.use(second);
      expect(
        await f.enter(input =>
          createReplyOpen(input)({
            requestId: target,
            sessionId: 'earlier',
            sessionVersion: 0,
            messageId: target,
          }),
        ),
      ).toBe('conversation-follow-up');
      const answer = await screen.findByText(
        `Answer ${target}`,
        {},
        { timeout: 4000 },
      );
      expect(screen.getByTestId('conversation-reply-focus')).toContainElement(
        answer,
      );
      await layout('conversation-message-container', 10);
      await layout('conversation-reply-focus', 30);
      // The place was reached, so the request is used up.
      expect(replyFocus.get()).toBeNull();
      await send('Synthetic typed question');
      const owner = await f.sessionOf('Synthetic typed question');
      expect(owner === 'earlier').toBe(!changed);
    });
  },
);

test.each(
  pairRows(models, [true, false]).map(([model, changed]) => ({
    ...model,
    changed,
  })),
)(
  'a daily reminder opens at a card above the newest page, first model $from, model changed before the entry: $changed',
  async ({ first, second, changed }) => {
    await stored(first, async f => {
      if (changed) f.use(second);
      const before = await f.cards();
      const openRoot = jest.fn(() => true);
      expect(
        await f.enter(input =>
          createDailyReminderConversation({ ...input, openRoot })({
            ...reminder,
            conversationOwner: {
              id: 'earlier',
              version: 0,
              createdAt: minute(0),
            },
          }),
        ),
      ).toBe('conversation-follow-up');
      expect(openRoot).not.toHaveBeenCalled();
      await waitFor(() =>
        expect(screen.getByTestId('conversation-reply-focus')).toBeTruthy(),
      );
      if (changed) await layout('conversation-message-container', 10);
      await layout('conversation-reply-focus', 30);
      expect(replyFocus.get()).toBeNull();
      expect(await f.cards()).toEqual(before);
    });
  },
);

test.each(models)(
  'one divider stands where the new conversation starts, first model $from',
  async ({ first, second }) => {
    await stored(
      first,
      async f => {
        const dividers = () => {
          const drawn = JSON.stringify(screen.toJSON());
          return {
            old: drawn.indexOf('Answer 0-2'),
            new: drawn.indexOf('Synthetic first question'),
            starts: drawn.split('conversation-session-start').length - 1,
            choices: drawn.split('conversation-choices-divider').length - 1,
            choicesAt: drawn.indexOf('conversation-quick-choices'),
          };
        };
        const view = await f.mount();
        await screen.findByText('Answer 0-2');
        f.use(second);
        await act(() => f.store().synchronizeModel(true));
        await screen.findByText('Answer 0-2');
        await send('Synthetic first question');
        const live = dividers();
        expect(live).toMatchObject({ starts: 1, choices: 0 });
        expect(screen.getByText(/^여기부터 새 세션이에요/u)).toBeTruthy();
        // The choices add no second line and no second name of what is above.
        expect(screen.queryByText('이전 대화')).toBeNull();
        expect(live.old).toBeGreaterThan(0);
        expect(live.choicesAt).toBeGreaterThan(live.old);
        expect(live.choicesAt).toBeLessThan(live.new);
        await view.unmount();
      },
      3,
    );
  },
);
