/** The Conversation screen and the At a Glance tab when a daily reminder is
 * pressed. Summaries, models and the current day are synthetic. */
import { createDailyReportIdentity } from '@orot/domain';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { createDailyReminderConversation } from '../../appointmentReminders/dailyReminderConversation';
import { parseDailyReminderEntry } from '../../appointmentReminders/dailyReminderDelivery';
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
} from './joinedScreenFixture';

const zone = 'Asia/Seoul';
/** Today is 17 November 2023. A reminder arrives at 09:00 of its day. */
export const dayOf = (day: number) =>
  createDailyReportIdentity(`2023-11-${day}`, zone);
export const reminderOf = (day: number) =>
  parseDailyReminderEntry(
    {
      kind: 'daily_report',
      deliveryTimestamp: String(Date.UTC(2023, 10, day) / 1000),
    },
    zone,
  )!;
export const summary = (day: number) =>
  new RegExp(`Synthetic summary of ${day}`);
export const targetOf = (day: number) => ({
  identity: dayOf(day),
  runId: `run-${day}`,
  revision: 1,
});
const saved = (day: number) => ({
  ...savedDailyOverviewReport,
  ...targetOf(day),
  context: { ...savedDailyOverviewReport.context, identity: dayOf(day) },
  report: {
    ...savedDailyOverviewReport.report,
    supportedContext: [
      {
        ...savedDailyOverviewReport.report.supportedContext[0]!,
        text: `Synthetic summary of ${day}`,
      },
    ],
  },
});

export type ReminderInput = {
  model: typeof onDevice;
  day: number;
  /** The days that have a saved summary. */
  saved: readonly number[];
  /** The card is already in the loaded part of the conversation. */
  card?: 'with a result' | 'without a result';
  modelChanged?: boolean;
};

/** An earlier conversation with its own reminder card, then the current one. */
export async function reminderScreen(
  input: ReminderInput,
  check: (
    f: ReturnType<typeof joinedScreen> & {
      press: () => Promise<string>;
      start: jest.Mock;
      rows: (session: string) => Promise<unknown>;
    },
  ) => Promise<void>,
) {
  await withMigratedDatabase(async ({ database }) => {
    const other = input.model === cloud ? onDevice : cloud;
    const start = jest.fn();
    const f = joinedScreen(database, input.model, undefined, {
      dailyReport: {
        lookup: async (identity: { key: string }) =>
          input.saved.map(saved).find(x => x.identity.key === identity.key) ?? {
            status: 'missing',
          },
        preview: async () => ({ status: 'not_today' }),
        retain: () => () => {},
        active: () => null,
        start,
      },
      dailyReportSources: async () => ({ status: 'current', sources: [] }),
    } as unknown as AiFeatureServices);
    const writeCard = (sessionId: string, day: number, result: boolean) =>
      f.storage.writeTaskCard({
        sessionId,
        sessionVersion: 0,
        id: reminderOf(day).entryKey,
        createdAt: minute(sessionId === 'current' ? 22 : 1),
        expectedRevision: null,
        task: {
          kind: 'daily_report',
          identity: dayOf(day),
          reminder: true,
          ...(result ? { report: targetOf(day) } : {}),
        },
      });
    await selectModel(f.storage, other, 'earlier', minute(0));
    await saveTurn(f.storage, 'earlier', '0-0', minute(0));
    await writeCard('earlier', 10, true);
    await selectModel(f.storage, input.model, 'current', minute(20));
    for (const turn of [0, 1, 2])
      await saveTurn(f.storage, 'current', `1-${turn}`, minute(20 + turn));
    if (input.card)
      await writeCard('current', input.day, input.card === 'with a result');
    const view = await f.mount();
    await screen.findByText('Answer 1-2');
    const controller = createNavigationController<AppNavigationRoute>('root');
    const show = async (atAGlance: boolean) => {
      f.atAGlance(atAGlance);
      await view.rerender(f.screen());
    };
    try {
      await check({
        ...f,
        start,
        async press() {
          if (input.modelChanged) f.use(other);
          let root = false;
          await act(async () => {
            expect(
              await createDailyReminderConversation({
                controller,
                sessions: f.store(),
                retention: f.options.retention,
                canEnter: () => true,
                confirm: async () => 'approved',
                openRoot: () => (root = true),
              })(reminderOf(input.day)),
            ).toBe('opened');
          });
          await show(root);
          if (input.modelChanged)
            await act(() => f.store().synchronizeModel(true));
          return controller.getSnapshot().currentRoute.name;
        },
        rows: async session =>
          (
            await database.execute(
              'SELECT * FROM conversation_task_cards WHERE session_id = ?',
              [session],
            )
          ).rows.map(row => ({ ...row })),
      });
      expect(start).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
    }
  });
}
export const openedCard = () => screen.findByTestId('conversation-reply-focus');
/** The place of the card is known, so the request is used up. */
export async function layOutCard() {
  for (const testID of [
    'conversation-message-container',
    'conversation-reply-focus',
  ])
    await fireEvent(screen.getByTestId(testID), 'layout', {
      nativeEvent: { layout: { x: 0, y: 30, width: 390, height: 80 } },
    });
  expect(replyFocus.get()).toBeNull();
}
