import { pairRows } from '../../../test-support/pairRows';
import '../testSupport/hideConversationSavedRecaps';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import { createDailyReportIdentity } from '@orot/domain';
import { act, screen, waitFor, within } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { createDailyReminderConversation } from '../../appointmentReminders/dailyReminderConversation';
import { parseDailyReminderEntry } from '../../appointmentReminders/dailyReminderDelivery';
import { t } from '../../i18n';
import { createNavigationController } from '../../navigation/navigationController';
import { replyFocus } from '../../replyNotifications/replyFocus';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import { savedDailyOverviewReport } from '../../routes/overview/testSupport/savedDailyOverviewReport';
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

jest.mock('react-native-keychain', () =>
  require('../../../test-support/keychainMock').emptyWritableKeychainMock(),
);

const phase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = phase;
  const target = replyFocus.get();
  if (target) replyFocus.clear(target);
});

const reminder = parseDailyReminderEntry(
  { kind: 'daily_report', deliveryTimestamp: '1700000000' },
  'Asia/Seoul',
)!;
const identity = createDailyReportIdentity('2023-11-15', 'Asia/Seoul');
const summary = 'Synthetic summary made again';
/** The day has a second summary. The first one, which a card can hold, is closed. */
const madeAgain = {
  ...savedDailyOverviewReport,
  runId: 'second-run',
  revision: 2,
  context: { ...savedDailyOverviewReport.context, identity },
  report: {
    ...savedDailyOverviewReport.report,
    supportedContext: [
      {
        ...savedDailyOverviewReport.report.supportedContext[0]!,
        text: summary,
      },
    ],
  },
};
const first = { identity, runId: 'first-run', revision: 1 };
const cards = {
  'a replaced result': { reminder: true as const, report: first },
  // Saving a result into the card leaves the mark of the reminder out.
  'a replaced result without the mark': { report: first },
  'no result': { reminder: true as const },
};

/** The card is above the loaded part of the first conversation. */
async function openReminder(
  input: {
    place: 'current' | 'earlier';
    card: keyof typeof cards;
    model?: typeof onDevice;
    found?: unknown;
  },
  check: (f: {
    card: () => ReturnType<typeof within>;
    rows: () => Promise<unknown>;
    before: unknown;
    start: jest.Mock;
  }) => Promise<void>,
) {
  await withMigratedDatabase(async ({ database }) => {
    const start = jest.fn();
    const services = {
      dailyReport: {
        lookup: jest.fn(async () => input.found ?? madeAgain),
        preview: jest.fn(async () => ({ status: 'not_today' })),
        retain: () => () => {},
        active: () => null,
        start,
      },
      dailyReportSources: async () => ({ status: 'current', sources: [] }),
    } as unknown as AiFeatureServices;
    const model = input.model ?? onDevice;
    const other = model === cloud ? onDevice : cloud;
    const earlier = input.place === 'earlier';
    const f = joinedScreen(database, model, undefined, services);
    await selectModel(
      f.storage,
      earlier ? other : model,
      'holds-card',
      minute(0),
    );
    for (let turn = 0; turn < 14; turn++)
      await saveTurn(f.storage, 'holds-card', `0-${turn}`, minute(turn));
    await f.storage.writeTaskCard({
      sessionId: 'holds-card',
      sessionVersion: 0,
      id: reminder.entryKey,
      createdAt: minute(1),
      expectedRevision: null,
      task: { kind: 'daily_report', identity, ...cards[input.card] },
    });
    if (earlier) {
      await selectModel(f.storage, model, 'current', minute(20));
      await saveTurn(f.storage, 'current', '1-0', minute(20));
    }
    const rows = async () =>
      (
        await database.execute('SELECT * FROM conversation_task_cards')
      ).rows.map(row => ({ ...row }));
    const before = await rows();
    const view = await f.mount();
    await screen.findByText(earlier ? 'Answer 1-0' : 'Answer 0-13');
    try {
      await act(async () => {
        expect(
          await createDailyReminderConversation({
            controller: createNavigationController<AppNavigationRoute>('root'),
            sessions: f.store(),
            retention: f.options.retention,
            canEnter: () => true,
            confirm: async () => 'approved',
            openRoot: () => true,
          })({
            ...reminder,
            conversationOwner: {
              id: 'holds-card',
              version: 0,
              createdAt: minute(0),
            },
          }),
        ).toBe('opened');
      });
      // Older pages load until the card is on screen.
      await waitFor(() =>
        expect(screen.getByTestId('conversation-reply-focus')).toBeTruthy(),
      );
      await check({
        card: () => within(screen.getByTestId('conversation-reply-focus')),
        rows,
        before,
        start,
      });
    } finally {
      await view.unmount();
    }
  });
}

const places = ['current', 'earlier'] as const;
const kinds = Object.keys(cards) as (keyof typeof cards)[];
const models = [
  ['an on-device model', onDevice],
  ['a cloud model', cloud],
] as const;
test.each(
  pairRows(
    places.flatMap(place => kinds.map(card => [place, card] as const)),
    models,
  ).map(
    ([[place, card], [name, model]]) => [place, card, name, model] as const,
  ),
)(
  'a reminder whose card is in the %s conversation with %s shows the summary saved for its day (%s)',
  async (place, card, _name, model) => {
    await openReminder({ place, card, model }, async f => {
      expect(await screen.findByText(new RegExp(summary))).toBeTruthy();
      expect(screen.queryByText(t('dailyReport.useLatestSaved'))).toBeNull();
      expect(screen.queryByText(t('dailyReport.sourceError'))).toBeNull();
      expect(f.start).not.toHaveBeenCalled();
      // Only a card without a result in the current conversation takes it over.
      if (place === 'earlier' || card !== 'no result')
        expect(await f.rows()).toEqual(f.before);
    });
  },
  30_000,
);

test.each(['missing', 'deleted'])(
  'without a saved summary (%s), an earlier card keeps its title and has no action',
  async status => {
    for (const card of kinds)
      await openReminder(
        { place: 'earlier', card, found: { status } },
        async f => {
          expect(await screen.findByTestId('daily-report-date')).toBeTruthy();
          expect(screen.queryByText(t('dailyReport.sourceError'))).toBeNull();
          expect(f.card().queryAllByRole('button')).toHaveLength(0);
          expect(await f.rows()).toEqual(f.before);
        },
      );
  },
  60_000,
);

test('a summary whose sources cannot be confirmed still says so', async () => {
  await openReminder(
    {
      place: 'earlier',
      card: 'a replaced result',
      found: { status: 'stale', runId: 'second-run', revision: 2 },
    },
    async () => {
      expect(
        await screen.findByText(t('dailyReport.sourceError')),
      ).toBeTruthy();
      expect(screen.queryByText(new RegExp(summary))).toBeNull();
    },
  );
}, 30_000);
