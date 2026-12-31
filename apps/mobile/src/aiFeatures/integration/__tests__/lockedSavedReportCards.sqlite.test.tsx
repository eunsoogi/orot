import '../../../../test-support/mocks/safeArea';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { t } from '../../../i18n';
import { openLocalAgentMemoryDatabase } from '../../../storage/secureDatabase';
import {
  ConversationReminderDayReport,
  ConversationSavedReportMessage,
} from '../ConversationSavedReportMessage';
import { withLockedDailyReport } from '../testSupport/withLockedDailyReport';
import { pairRows } from '../../../../test-support/pairRows';

jest.mock('../../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  openLocalStorage: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalRecordRepository: jest.fn(),
  readIsolatedOverview: {},
}));
jest.mock('../../../agent/execution/consentFingerprint', () => ({
  fingerprintConsentSnapshot: async (value: string) =>
    require('node:crypto').createHash('sha256').update(value).digest('hex'),
}));

// Each case opens the app over a real database.
jest.setTimeout(60_000);
afterEach(() => jest.restoreAllMocks());

const cards = ['report', 'reminder'] as const;
const models = ['on-device', 'cloud without documents'] as const;
const cases = pairRows(cards, models);

const tree = () => JSON.stringify(screen.toJSON());
const body = () => screen.queryByText(/Synthetic lunch/u);
const changed = () => screen.queryByText(t('dailyReport.sourceError'));
const failed = () => screen.queryByText(t('dailyReport.lookupError'));
const settle = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, 100));
  });

/** The stored trigger marks the day of the report as deleted. */
const deleteReport = async () =>
  (await openLocalAgentMemoryDatabase()).execute(
    'DELETE FROM symptom_summary_runs',
  );

type Run = Parameters<typeof withLockedDailyReport>[2];
type Fixture = Parameters<Run>[0];

const withCard = (
  card: (typeof cards)[number],
  model: (typeof models)[number],
  run: (
    f: Omit<Fixture, 'app'> & {
      show: (revision?: number) => ReturnType<typeof render>;
    },
  ) => Promise<void>,
) =>
  withLockedDailyReport('photo and meal', model, async ({ app, ...f }) => {
    // The card holds the report from before the lock or the restart.
    const { report } = await app();
    await run({
      ...f,
      async show(revision = report.revision) {
        const { dailyReport } = f.services();
        const props = { services: { dailyReport }, onOpenSource: jest.fn() };
        const { identity } = f;
        return render(
          card === 'report' ? (
            <ConversationSavedReportMessage
              {...props}
              target={{ identity, runId: report.runId, revision }}
            />
          ) : (
            <ConversationReminderDayReport {...props} identity={identity} />
          ),
        );
      },
    });
  });

test.each(cases)(
  'the card of a %s waits for the unlock and then shows itself: %s',
  (card, model) =>
    withCard(card, model, async ({ phone, show, restart }) => {
      for (const refusing of [false, true])
        for (const restarted of [false, true]) {
          if (restarted) restart();
          phone.refusing = refusing;
          await phone.lock();
          phone.reads = 0;
          const view = await show();
          await settle();
          expect(phone.reads).toBe(0);
          for (const text of [body, changed, failed]) expect(text()).toBeNull();
          await phone.unlock();
          await waitFor(() => expect(body()).toBeTruthy());
          for (const text of [changed, failed]) expect(text()).toBeNull();

          // The shown card reads nothing more, whatever the device does.
          const shown = tree();
          phone.reads = 0;
          await phone.comeBack();
          await phone.lock();
          expect(tree()).toBe(shown);
          await phone.unlock();
          await settle();
          expect(tree()).toBe(shown);
          expect(phone.reads).toBe(0);
          await view.unmount();
        }
    }),
);

test.each(cards)(
  'a lock during the read of the card of a %s is no answer about it',
  card =>
    withCard(card, 'on-device', async ({ phone, show }) => {
      phone.refusing = true;
      phone.reads = 0;
      phone.lockAtRead = 1;
      await show();
      await settle();
      expect(phone.lockAtRead).toBeUndefined();
      for (const text of [body, changed, failed]) expect(text()).toBeNull();
      await phone.unlock();
      await waitFor(() => expect(body()).toBeTruthy());
      for (const text of [changed, failed]) expect(text()).toBeNull();
    }),
);

test.each(cards)(
  'the card of a %s says that a read failed and reads again on return',
  card =>
    withCard(card, 'on-device', async ({ phone, show }) => {
      phone.failing = true;
      const first = await show();
      await waitFor(() => expect(failed()).toBeTruthy());
      expect(changed()).toBeNull();
      await phone.comeBack();
      await settle();
      expect(failed()).toBeTruthy();
      phone.failing = false;
      await phone.comeBack();
      await waitFor(() => expect(body()).toBeTruthy());
      expect(failed()).toBeNull();
      await first.unmount();

      phone.failing = true;
      const second = await show();
      await waitFor(() => expect(failed()).toBeTruthy());
      await second.unmount();
      phone.failing = false;
      await show();
      await waitFor(() => expect(body()).toBeTruthy());
    }),
);

const lock = 'a lock and its unlock';
test.each(cards)(
  'the card of a %s shows itself when its read fails only after the unlock',
  card =>
    withCard(card, 'on-device', async ({ phone, show }) => {
      phone.overAtRead = 1;
      const departure = 'a departure and the return';
      for (const over of [[lock], [lock, lock], [departure]] as const) {
        phone.over = [...over];
        const view = await show();
        await waitFor(() => expect(body()).toBeTruthy());
        expect(phone.over).toEqual([]);
        for (const text of [changed, failed]) expect(text()).toBeNull();
        phone.reads = 0;
        await settle();
        expect(phone.reads).toBe(0);
        await view.unmount();
      }

      // The second failure met no lock, so it is said and not read again.
      phone.over = [lock];
      phone.onOver = () => {
        phone.failing = true;
      };
      await show();
      await waitFor(() => expect(failed()).toBeTruthy());
      phone.reads = 0;
      await settle();
      expect(phone.reads).toBe(0);
    }),
);

test.each(cards)('the closed card of a %s reads nothing', card =>
  withCard(card, 'on-device', async ({ phone, show }) => {
    const listeners = phone.listeners();
    const answer = phone.holdAnswer();
    phone.overAtRead = 1;
    phone.over = [lock];
    const view = await show();
    await settle();
    expect(phone.over).toEqual([]);
    await view.unmount();
    phone.reads = 0;
    await act(async () => answer());
    await phone.lock();
    await phone.unlock();
    await settle();
    expect(phone.reads).toBe(0);
    expect(phone.listeners()).toBe(listeners);
  }),
);

test('a changed or deleted report still says so, also after an unlock', () =>
  withCard('report', 'on-device', async ({ phone, show }) => {
    const other = await show(99);
    await waitFor(() => expect(changed()).toBeTruthy());
    await other.unmount();
    await phone.lock();
    await show();
    await settle();
    expect(changed()).toBeNull();
    await deleteReport();
    await phone.unlock();
    await waitFor(() => expect(changed()).toBeTruthy());
    expect(body()).toBeNull();
  }));

test('a deleted summary leaves only the title of its reminder', () =>
  withCard('reminder', 'on-device', async ({ phone, show }) => {
    phone.failing = true;
    await show();
    await waitFor(() => expect(failed()).toBeTruthy());
    phone.failing = false;
    await deleteReport();
    await phone.comeBack();
    await waitFor(() => expect(failed()).toBeNull());
    for (const text of [body, changed]) expect(text()).toBeNull();
    expect(screen.toJSON()).not.toBeNull();
  }));
