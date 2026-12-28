import '../../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { t } from '../../../i18n';
import * as archiveDb from '../../../storage/secureConversationArchiveDatabase';
import * as reportTx from '../../../storage/reportCalendarTransactionTiming';
import * as secure from '../../../storage/secureDatabase';
import { DailyReportSourceLinks } from '../DailyReportSourceLinks';
import { EvidenceSourceDetailScreen } from '../EvidenceSourceDetailScreen';
import { calendarFixture } from '../testSupport/dailyReportCalendarTestFixture';
import { withLockedDailyReport } from '../testSupport/withLockedDailyReport';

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

jest.setTimeout(60_000);
const models = ['on-device', 'cloud without documents'] as const;
const { signal } = new AbortController();
const unavailable = () =>
  screen.queryByText(t('aiFeatures.source.unavailable'));
const opened = () => screen.queryByTestId('ai-feature-source-content');

beforeEach(() => {
  mockCalendar = calendarFixture();
});
afterEach(() => jest.restoreAllMocks());

/** Daily Report supplemental photo/meal links: DB failure during open, report reload,
 * or source listing shows unavailable with retry/re-press recovery across models. */
test.each(models)(
  'daily report supplemental photo and meal failures show unavailable and recover: %s',
  kind =>
    withLockedDailyReport('photo and meal', kind, async ({ identity, app }) => {
      const { dailyReport, dailyReportSources, readSource, report } =
        await app();
      const found = await dailyReportSources!(
        identity,
        report.runId,
        report.revision,
        signal,
        'saved-source',
      );
      if (found.status !== 'current') throw new Error('Expected sources');
      const [photoRef, mealRef] = found.sources.slice(-2);

      // 1) Open failure on photo (archive open) and meal (memory DB open), plus report reload error.
      for (const [ref, inject] of [
        [
          photoRef!,
          () => {
            const spy = jest
              .spyOn(archiveDb, 'openLocalConversationArchiveDatabase')
              .mockRejectedValueOnce(new Error('SQLITE_IOERR'));
            return () => spy.mockRestore();
          },
        ],
        [
          mealRef!,
          () => {
            jest
              .mocked(secure.openLocalAgentMemoryDatabase)
              .mockRejectedValueOnce(new Error('SQLITE_BUSY'));
            return () => {};
          },
        ],
        [
          mealRef!,
          () => {
            const spy = jest
              .spyOn(dailyReport!, 'lookup')
              .mockResolvedValueOnce({ status: 'error' });
            return () => spy.mockRestore();
          },
        ],
      ] as const) {
        const restore = inject();
        const view = await render(
          <EvidenceSourceDetailScreen
            sheet
            reference={ref}
            readSource={readSource}
            onBack={jest.fn()}
          />,
        );
        await waitFor(() =>
          expect(
            unavailable() ??
              screen.queryByTestId('ai-feature-source-missing') ??
              screen.queryByTestId('ai-feature-source-changed'),
          ).toBeTruthy(),
        );
        expect(unavailable()).toBeTruthy();
        expect(screen.queryByTestId('ai-feature-source-missing')).toBeNull();
        restore();
        await fireEvent.press(screen.getByTestId('ai-feature-source-retry'));
        await waitFor(() => expect(opened()).toBeTruthy());
        await view.unmount();
      }

      // 2) Listing failure during presentation must report unavailable instead of omitting links.
      const listSpy = jest
        .spyOn(archiveDb, 'openLocalConversationArchiveDatabase')
        .mockRejectedValueOnce(new Error('SQLITE_BUSY'));
      const view = await render(
        <DailyReportSourceLinks
          identity={identity}
          runId={report.runId}
          revision={report.revision}
          resolve={dailyReportSources}
          onOpen={jest.fn()}
          onStale={() => {
            throw new Error('Report did not change');
          }}
          testIDPrefix="daily"
        />,
      );
      await fireEvent.press(screen.getByTestId('daily-sources'));
      await waitFor(() => expect(unavailable()).toBeTruthy());
      listSpy.mockRestore();
      await fireEvent.press(screen.getByTestId('daily-sources'));
      await waitFor(() =>
        expect(screen.queryByTestId('daily-sources')).toBeNull(),
      );
      expect(unavailable()).toBeNull();
      await view.unmount();
    }),
);

/** With Calendar permission revoked, a failed saved-report lookup shows unavailable (not changed),
 * and retry/re-press opens the saved Calendar citation with zero native Calendar reads. */
test.each(models)(
  'revoked calendar citation reports unavailable on DB failure and opens on retry: %s',
  kind =>
    withLockedDailyReport('calendar', kind, async ({ identity, app }) => {
      mockCalendar.revoke();
      const calendarCalls = jest.spyOn(
        mockCalendar.bridge,
        'listEventsInRange',
      );
      const { dailyReportSources, readSource, report } = await app();
      const found = await dailyReportSources!(
        identity,
        report.runId,
        report.revision,
        signal,
        'saved-source',
      );
      if (found.status !== 'current')
        throw new Error('Expected calendar source');
      const calendarRef = found.sources.find(
        ref => ref.sourceKind === 'generated_artifact',
      )!;

      for (const failAt of [1, 2]) {
        let txCount = 0;
        const origTx = reportTx.reportCalendarTransaction;
        const spy = jest
          .spyOn(reportTx, 'reportCalendarTransaction')
          .mockImplementation((database, label, work) => {
            txCount += 1;
            if (txCount === failAt)
              return Promise.reject(new Error('SQLITE_BUSY'));
            return origTx(database, label, work);
          });
        const view = await render(
          <EvidenceSourceDetailScreen
            sheet
            reference={calendarRef}
            readSource={readSource}
            onBack={jest.fn()}
          />,
        );
        await waitFor(() =>
          expect(
            unavailable() ??
              screen.queryByTestId('ai-feature-source-changed') ??
              screen.queryByTestId('ai-feature-source-missing'),
          ).toBeTruthy(),
        );
        expect(unavailable()).toBeTruthy();
        expect(screen.queryByTestId('ai-feature-source-changed')).toBeNull();
        spy.mockRestore();

        await fireEvent.press(screen.getByTestId('ai-feature-source-retry'));
        await waitFor(() => expect(opened()).toBeTruthy());
        await view.unmount();
      }
      expect(calendarCalls).not.toHaveBeenCalled();
    }),
);
