import { pairRows } from '../../../test-support/pairRows';
import '../testSupport/hideConversationSavedRecaps';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { installDisplayTransitions } from '../../../test-support/displayTransitions';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { t } from '../../i18n';
import { replyFocus } from '../../replyNotifications/replyFocus';
import { conversationExecutionNative } from '../conversationExecutionNative';
import {
  dayOf,
  layOutCard,
  openedCard,
  reminderOf,
  reminderScreen,
  summary,
  targetOf,
  type ReminderInput,
} from '../testSupport/dailyReminderScreenFixture';
import { cloud, onDevice } from '../testSupport/joinedScreenFixture';

jest.mock('react-native-keychain', () =>
  require('../../../test-support/keychainMock').emptyWritableKeychainMock(),
);

const exerciseTransitions = installDisplayTransitions();
beforeEach(() => {
  jest.spyOn(today, 'todayIdentity').mockReturnValue(dayOf(17));
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe: () => () => {},
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  const target = replyFocus.get();
  if (target) replyFocus.clear(target);
});

const models = [
  { name: 'an on-device model', model: onDevice },
  { name: 'an external model', model: cloud },
];
const past: (Omit<ReminderInput, 'model'> & { row: string })[] = [
  { row: 'first press, today has a summary', day: 16, saved: [16, 17] },
  { row: 'first press, today has no summary', day: 16, saved: [16] },
  { row: 'loaded card', day: 15, saved: [15, 17], card: 'with a result' },
  {
    row: 'loaded card, model changed',
    day: 15,
    saved: [15, 17],
    card: 'with a result',
    modelChanged: true,
  },
  {
    row: 'loaded card without a result',
    day: 15,
    saved: [15, 17],
    card: 'without a result',
  },
];
test.each(pairRows(models, past).map(([model, row]) => ({ ...row, ...model })))(
  'a reminder of a past day opens at the card with the summary of its day: $row, $name',
  async input => {
    await reminderScreen(input, async f => {
      const earlier = await f.rows('earlier');
      expect(await f.press()).toBe('conversation-follow-up');
      const card = await openedCard();
      expect(
        await within(card).findByText(summary(input.day)),
      ).toBeOnTheScreen();
      expect(within(card).queryByText(summary(17))).toBeNull();
      await layOutCard();
      expect(screen.getByText(summary(input.day))).toBeOnTheScreen();
      expect(await f.rows('earlier')).toEqual(earlier);
      expect(await f.rows('current')).toMatchObject([
        { id: reminderOf(input.day).entryKey },
      ]);
      expect(f.send).not.toHaveBeenCalled();
    });
  },
  30_000,
);

test.each(
  pairRows(models, [
    undefined,
    'with a result',
    'without a result',
  ] as const).map(([model, card]) => ({ ...model, card })),
)(
  'a reminder of today opens At a Glance with the summary of today: card $card, $name',
  async ({ model, card }) => {
    await reminderScreen({ model, card, day: 17, saved: [16, 17] }, async f => {
      expect(await f.press()).toBe('root');
      expect(await screen.findByText(summary(17))).toBeOnTheScreen();
      expect(replyFocus.get()).toBeNull();
      expect(await f.rows('current')).toHaveLength(1);
      expect(f.send).not.toHaveBeenCalled();
    });
  },
  30_000,
);

test.each(models)(
  'without a saved summary the card of a past day offers what it offers now: $name',
  async ({ model }) => {
    await reminderScreen({ model, day: 16, saved: [17] }, async f => {
      expect(await f.press()).toBe('conversation-follow-up');
      const card = within(await openedCard());
      expect(
        await card.findByText(t('dailyReport.reminderZone')),
      ).toBeOnTheScreen();
      expect(card.getByTestId('daily-report-date')).toBeOnTheScreen();
      expect(card.queryAllByRole('button')).toHaveLength(0);
      await layOutCard();
      expect(f.send).not.toHaveBeenCalled();
    });
  },
);

test.each(models)(
  'a second press keeps one card, and typed text goes to the current conversation: $name',
  async ({ model }) => {
    await reminderScreen({ model, day: 16, saved: [16, 17] }, async f => {
      const active = f.store().getSnapshot().activeId;
      const earlier = await f.rows('earlier');
      expect(await f.press()).toBe('conversation-follow-up');
      await openedCard();
      await layOutCard();
      // The place of the drawn card is known, so this press reaches it at once.
      expect(await f.press()).toBe('conversation-follow-up');
      await waitFor(() => expect(replyFocus.get()).toBeNull());
      expect(await screen.findByText(summary(16))).toBeOnTheScreen();
      await fireEvent.changeText(
        screen.getByTestId('rag-conversation-input'),
        'Synthetic typed question',
      );
      await fireEvent.press(screen.getByTestId('rag-conversation-send'));
      expect(await screen.findByText('Synthetic new reply')).toBeOnTheScreen();
      expect(f.send.mock.calls[0]![3]?.retentionSession?.id).toBe('current');
      expect(f.store().getSnapshot().activeId).toBe(active);
      expect(await f.rows('current')).toHaveLength(1);
      expect(await f.rows('earlier')).toEqual(earlier);
    });
  },
);

test('the card stays when an answer on the screen already shows that summary', async () => {
  await reminderScreen(
    { model: onDevice, day: 16, saved: [16, 17] },
    async f => {
      f.send.mockResolvedValueOnce({
        status: 'answer',
        answer: 'Synthetic live summary',
        citations: [],
        dailyReport: targetOf(16),
      });
      await fireEvent.changeText(
        screen.getByTestId('rag-conversation-input'),
        'Synthetic request',
      );
      await fireEvent.press(screen.getByTestId('rag-conversation-send'));
      await screen.findByText('Synthetic live summary');
      expect(await f.press()).toBe('conversation-follow-up');
      expect(
        await within(await openedCard()).findByText(summary(16)),
      ).toBeOnTheScreen();
      await layOutCard();
      expect(screen.getByText(summary(16))).toBeOnTheScreen();
    },
  );
});

test('leaving the app, returning and locking keep the card and its place', async () => {
  await reminderScreen({ model: onDevice, day: 16, saved: [16] }, async f => {
    await f.press();
    await within(await openedCard()).findByText(summary(16));
    await layOutCard();
    await exerciseTransitions(() =>
      expect(screen.getByText(summary(16))).toBeOnTheScreen(),
    );
    expect(replyFocus.get()).toBeNull();
    expect(await f.rows('current')).toHaveLength(1);
  });
});
