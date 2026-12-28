import '../../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import { t } from '../../../i18n';
import { DailyReportConversationSourceLinks } from '../DailyReportConversationSourceLinks';
import { DailyReportSourceSheetScopeProvider } from '../DailyReportSourceSheetScope';
import { withLockedDailyReport } from '../testSupport/withLockedDailyReport';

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

// Each case opens the app over a real database twice.
jest.setTimeout(60_000);
afterEach(() => jest.restoreAllMocks());

type Resolve = NonNullable<
  ComponentProps<typeof DailyReportConversationSourceLinks>['resolve']
>;
const owner = Object.assign(() => true, {
  route: { isCurrent: () => true, subscribe: () => () => {} },
});
const sheet = () =>
  screen.queryByTestId('conversation-daily-report-source-sheet');
const unavailable = () =>
  screen.queryByText(t('aiFeatures.source.unavailable'));
const changed = () => screen.queryByText(t('dailyReport.sourceError'));
const tree = () => JSON.stringify(screen.toJSON());
const links = () =>
  within(sheet()!)
    .queryAllByRole('button')
    .filter(link => link.props.testID !== 'conversation-personal-source-close');
const pressReport = () => fireEvent.press(screen.getByTestId('daily-sources'));
const list = async () => {
  await pressReport();
  await waitFor(() => expect(links()).not.toHaveLength(0));
};
/** iOS opens the source after the sheet has gone. */
const select = async (index: number) => {
  const { onDismiss } = sheet()!.props;
  await fireEvent.press(links()[index]!);
  await act(async () => onDismiss());
};

async function showReport(
  resolve: Resolve,
  report: Pick<
    ComponentProps<typeof DailyReportConversationSourceLinks>,
    'identity' | 'runId' | 'revision'
  >,
) {
  const open = jest.fn();
  const view = await render(
    <DailyReportSourceSheetScopeProvider owner={owner}>
      <DailyReportConversationSourceLinks
        {...report}
        resolve={resolve}
        onOpen={open}
        onStale={() => {
          throw new Error('The report did not change.');
        }}
        testIDPrefix="daily"
      />
    </DailyReportSourceSheetScopeProvider>,
  );
  return { open, view };
}

const withSheet = (
  kind: 'on-device' | 'cloud without documents',
  run: (
    f: Awaited<ReturnType<typeof showReport>> & {
      phone: Parameters<
        Parameters<typeof withLockedDailyReport>[2]
      >[0]['phone'];
    },
  ) => Promise<void>,
) =>
  withLockedDailyReport(
    'photo and meal',
    kind,
    async ({ phone, identity, app, restart }) => {
      for (const again of [false, true]) {
        if (again) restart();
        const { dailyReportSources, report } = await app();
        const { runId, revision } = report;
        const shown = await showReport(dailyReportSources!, {
          identity,
          runId,
          revision,
        });
        for (const refusing of [false, true]) {
          phone.refusing = refusing;
          await run({ ...shown, phone });
        }
        await shown.view.unmount();
      }
    },
  );
const models = ['on-device', 'cloud without documents'] as const;

test.each(models)(
  'the source sheet of a report in Conversation opens after the unlock: %s',
  kind =>
    withSheet(kind, async ({ phone, open }) => {
      for (const during of [false, true]) {
        if (!during) await phone.lock();
        phone.reads = 0;
        if (during) phone.lockAtRead = 1;
        await pressReport();
        await waitFor(() => expect(unavailable()).toBeTruthy());
        expect(changed()).toBeNull();
        expect(links()).toHaveLength(0);
        if (during) expect(phone.lockAtRead).toBeUndefined();
        else expect(phone.reads).toBe(0);

        await phone.unlock();
        await fireEvent.press(
          screen.getByTestId('conversation-personal-source-close'),
        );
      }
      await list();
      expect(unavailable()).toBeNull();
      await select(0);
      await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
      open.mockClear();
    }),
);

test.each(models)(
  'a link in the open sheet opens only after the unlock: %s',
  kind =>
    withSheet(kind, async ({ phone, open }) => {
      await list();
      const count = links().length;
      const shown = tree();
      await phone.lock();
      expect(tree()).toBe(shown);
      await phone.unlock();
      expect(tree()).toBe(shown);
      await fireEvent.press(
        screen.getByTestId('conversation-personal-source-close'),
      );

      for (let press = 0; press < 2 * count; press++) {
        const index = press % count;
        const during = press >= count;
        await list();
        if (!during) await phone.lock();
        phone.reads = 0;
        if (during) phone.lockAtRead = 1;
        await select(index);
        await waitFor(() => expect(unavailable() ?? changed()).toBeTruthy());
        expect(changed()).toBeNull();
        expect(unavailable()).toBeTruthy();
        if (during) expect(phone.lockAtRead).toBeUndefined();
        else expect(phone.reads).toBe(0);
        expect(open).not.toHaveBeenCalled();

        await phone.unlock();
        await list();
        expect(unavailable()).toBeNull();
        await select(index);
        await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
        open.mockClear();
      }
    }),
);

test('a selected source that is no longer in the list keeps its own text', () =>
  withLockedDailyReport(
    'photo and meal',
    'on-device',
    async ({ identity, app }) => {
      const { dailyReportSources, report } = await app();
      const resolve: Resolve = async (...request) => {
        const result = await dailyReportSources!(...request);
        return request[4] === 'saved-source' && result.status === 'current'
          ? { ...result, sources: [] }
          : result;
      };
      const { runId, revision } = report;
      const { open, view } = await showReport(resolve, {
        identity,
        runId,
        revision,
      });
      await list();
      await select(0);
      await waitFor(() => expect(changed()).toBeTruthy());
      expect(unavailable()).toBeNull();
      expect(open).not.toHaveBeenCalled();
      await view.unmount();
    },
  ));

test('a read of the selected source that throws shows the unavailable text', () =>
  withLockedDailyReport(
    'photo and meal',
    'on-device',
    async ({ identity, app }) => {
      const { dailyReportSources, report } = await app();
      const resolve: Resolve = async (...request) => {
        if (request[4] === 'saved-source') throw new Error('Synthetic.');
        return dailyReportSources!(...request);
      };
      const { runId, revision } = report;
      const { open, view } = await showReport(resolve, {
        identity,
        runId,
        revision,
      });
      await list();
      await select(0);
      await waitFor(() => expect(unavailable()).toBeTruthy());
      expect(changed()).toBeNull();
      expect(open).not.toHaveBeenCalled();
      await view.unmount();
    },
  ));
