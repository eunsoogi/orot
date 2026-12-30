import '../../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { t } from '../../../i18n';
import { DailyReportSourceLinks } from '../DailyReportSourceLinks';
import { EvidenceSourceDetailScreen } from '../EvidenceSourceDetailScreen';
import { calendarFixture } from '../testSupport/dailyReportCalendarTestFixture';
import {
  expectLockedPress,
  expectOpenSourceStays,
} from '../testSupport/expectLockedPress';
import {
  withLockedDailyReport,
  type DailyReportCites,
} from '../testSupport/withLockedDailyReport';
import { pairRows } from '../../../../test-support/pairRows';

jest.mock('../../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  openLocalStorage: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalRecordRepository: jest.fn(),
  readIsolatedOverview: {},
}));
let mockCalendar: ReturnType<typeof calendarFixture>;
jest.mock('../../../calendar/calendarBridge', () => ({
  createCalendarBridge: () => mockCalendar.bridge,
}));
jest.mock('../../../agent/execution/consentFingerprint', () => ({
  fingerprintConsentSnapshot: async (value: string) =>
    require('node:crypto').createHash('sha256').update(value).digest('hex'),
}));

// Each case opens the app over a real database twice.
jest.setTimeout(60_000);
const models = ['on-device', 'cloud without documents'] as const;
beforeEach(() => {
  mockCalendar = calendarFixture();
});
afterEach(() => jest.restoreAllMocks());

const reports = { 'photo and meal': 3, calendar: 2 };
const cases = pairRows(Object.keys(reports) as DailyReportCites[], models);
const { signal } = new AbortController();

const failed = () => screen.queryByText(t('aiFeatures.source.unavailable'));
const launcher = () => screen.queryByTestId('daily-sources');

test.each(cases)(
  'the links of a report that cites a %s wait for the unlock: %s',
  (cites, kind) =>
    withLockedDailyReport(cites, kind, async ({ phone, identity, app }) => {
      const { dailyReportSources, report } = await app();
      const open = jest.fn();
      const links = (
        <DailyReportSourceLinks
          identity={identity}
          runId={report.runId}
          revision={report.revision}
          resolve={dailyReportSources}
          onOpen={open}
          onStale={() => {
            throw new Error('The report did not change.');
          }}
          testIDPrefix="daily"
        />
      );
      const list = async () => {
        await fireEvent.press(launcher()!);
        await waitFor(() => expect(launcher()).toBeNull());
      };
      const select = () => fireEvent.press(screen.getAllByRole('button')[0]!);
      for (const refusing of [false, true]) {
        phone.refusing = refusing;
        const view = await render(links);
        await phone.lock();
        phone.reads = 0;
        await fireEvent.press(launcher()!);
        await waitFor(() => expect(failed()).toBeTruthy());
        expect(phone.reads).toBe(0);
        await phone.unlock();
        await list();
        expect(failed()).toBeNull();

        const shown = JSON.stringify(screen.toJSON());
        await phone.lock();
        expect(JSON.stringify(screen.toJSON())).toBe(shown);
        phone.reads = 0;
        await select();
        await waitFor(() => expect(failed()).toBeTruthy());
        expect(phone.reads).toBe(0);
        expect(open).not.toHaveBeenCalled();
        await phone.unlock();
        await list();
        await select();
        await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
        open.mockClear();
        await view.unmount();

        // The device locks while a press still reads.
        const again = await render(links);
        phone.reads = 0;
        phone.lockAtRead = 1;
        await fireEvent.press(launcher()!);
        await waitFor(() => expect(failed()).toBeTruthy());
        expect(phone.lockAtRead).toBeUndefined();
        await phone.unlock();
        await list();
        phone.reads = 0;
        phone.lockAtRead = 1;
        await select();
        await waitFor(() => expect(failed()).toBeTruthy());
        expect(phone.lockAtRead).toBeUndefined();
        expect(open).not.toHaveBeenCalled();
        await phone.unlock();
        await list();
        await select();
        await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
        open.mockClear();
        await again.unmount();
      }
    }),
);

test.each(cases)(
  'every source of a report that cites a %s stays closed while locked: %s',
  (cites, kind) =>
    withLockedDailyReport(
      cites,
      kind,
      async ({ phone, identity, app, restart }) => {
        const sources = async () => {
          const { dailyReportSources, readSource, report } = await app();
          const { runId, revision } = report;
          const found = await dailyReportSources!(
            identity,
            runId,
            revision,
            signal,
            'saved-source',
          );
          if (found.status !== 'current') throw new Error('No sources.');
          expect(found.sources).toHaveLength(reports[cites]);
          const opened = await Promise.all(
            found.sources.map(async reference => {
              const read = await readSource(reference, signal);
              const photo =
                read.status === 'available' &&
                read.document.sourceKind === 'conversation_evidence' &&
                !!read.document.photo;
              const source = (
                <EvidenceSourceDetailScreen
                  sheet
                  reference={reference}
                  readSource={readSource}
                  onBack={jest.fn()}
                />
              );
              return { source, photo };
            }),
          );
          expect(opened.filter(({ photo }) => photo)).toHaveLength(
            cites === 'calendar' ? 0 : 1,
          );
          return opened;
        };
        for (const { source, photo } of await sources()) {
          await expectOpenSourceStays(phone, source, photo);
          await expectLockedPress(phone, source, photo);
        }
        restart();
        for (const { source, photo } of await sources())
          await expectLockedPress(phone, source, photo);
      },
    ),
);

test('links that the report looks up without a press are not checked', () =>
  withLockedDailyReport(
    'photo and meal',
    'on-device',
    async ({ phone, identity, app }) => {
      const { dailyReportSources, report } = await app();
      await phone.lock();
      await expect(
        dailyReportSources!(
          identity,
          report.runId,
          report.revision,
          signal,
          'probe',
        ),
      ).resolves.toMatchObject({ status: 'current' });
    },
  ));
