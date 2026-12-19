import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import '../testSupport/mockDocumentReader';
import '../testSupport/mockRecentSourceReader';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { act, screen, waitFor, within } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { readCommittedRecentSourcePage } from '../../storage/committedRecentSourcePage';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { openInterleavableRecentSourceDatabase } from '../../storage/testSupport/interleavableRecentSourceDatabase';
import type { RecentMaterialRow } from '../../generatedReports/catalog';
import { loadRecentMaterial } from '../../generatedReports/recentMaterialReader';
import { AppButton } from '../../layout/AppButton';
import { medicalDocumentImportService } from '../../medicalDocuments/medicalDocumentImportService';
import { createNavigationController } from '../../navigation/navigationController';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { AppNavigationRoute } from '../appNavigationRoute';
import * as recentCursor from '../useRecentSavedMaterial';
import {
  loadRecentSourceMaterial,
  readSelectedRecentRecording,
} from '../recentSourceReader';
import {
  holdRecentTestPage,
  pendingVisitReports,
  seedIndexedRecentSources,
  recentRouteProps,
  recentTestExecution,
  renderRecords,
} from '../testSupport/recentRecordsRouteTestSupport';

jest.mock('../../generatedReports/recentMaterialReader', () => ({
  loadRecentMaterial: jest.fn(),
}));

const timestamp = '2026-11-22T09:30:00.000Z';

beforeEach(() => {
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue(recentTestExecution);
});

test('built-in Records keeps the first committed photo when later reports move above it', async () => {
  const f = openInterleavableRecentSourceDatabase();
  const reports = holdRecentTestPage<RecentMaterialRow[]>();
  const olderReports = holdRecentTestPage<RecentMaterialRow[]>();
  const reportPages = pendingVisitReports().map((report, index) => ({
    ...report,
    // The optional stream straddles the imported photo and hides a newer report on page two.
    createdAt:
      index < 12 ? '2026-11-22T18:32:00.000+09:00' : '2026-11-22T09:30:30.000Z',
  }));
  try {
    await prepareBorrowedDatabase(f.database);
    const records = createRecordRepository(f.database);
    const app = recentRouteProps();
    await seedIndexedRecentSources(records, app.recordings[0]!, timestamp);
    const page = jest.mocked(loadRecentSourceMaterial);
    page
      .mockClear()
      .mockImplementation(async before =>
        (
          await readCommittedRecentSourcePage(
            f.database,
            before && { id: before.key, createdAt: before.createdAt },
          )
        ).map(row => ({ ...row, key: row.id })),
      );
    const reportRead = jest.mocked(loadRecentMaterial);
    reportRead
      .mockClear()
      .mockImplementation(before =>
        before ? olderReports.promise : reports.promise,
      );
    jest
      .mocked(medicalDocumentImportService.getDocument)
      .mockImplementation(async id => {
        const selected = await records.transaction(tx =>
          tx.get('source_record', id),
        );
        return selected?.sourceKind === 'medical_document'
          ? { ...selected, evidenceSpans: [] }
          : null;
      });
    const readAudio = jest.mocked(readSelectedRecentRecording);
    readAudio.mockClear().mockImplementation(async id => {
      const selected = await records.transaction(tx =>
        tx.get('source_record', id),
      );
      return selected?.sourceKind === 'audio_recording' ? selected : null;
    });
    const controller = createNavigationController<AppNavigationRoute>('root');
    await renderRecords(
      controller,
      { ...app, documentImportService: undefined },
      true,
    );

    await act(async () => {
      await page.mock.results[0]?.value;
    });
    expect(page).toHaveBeenCalled();
    const photo = await screen.findByRole('button', {
      name: /Synthetic imported photo/,
    });
    expect(photo).toBeVisible();
    expect(screen.getByTestId('records-recent-sources-loading')).toBeVisible();
    expect(screen.queryByTestId('records-recent-source-visit:30')).toBeNull();

    await act(async () => reports.resolve(reportPages.slice(0, 20)));
    await screen.findByTestId('records-recent-source-visit:30');
    await act(async () => olderReports.resolve(reportPages.slice(20)));
    const timeline = within(screen.getByTestId('records-recent-sources'));
    const visible = timeline.getAllByRole('button');
    const retained = timeline.getAllByRole('button', {
      name: /Synthetic imported photo/,
    });
    expect(retained).toHaveLength(1);
    expect(retained[0]).toBe(photo);
    const firstReport = visible.findIndex(
      row => row.props.testID === 'records-recent-source-visit:30',
    );
    expect(firstReport).toBeGreaterThanOrEqual(0);
    expect(firstReport).toBeLessThan(visible.indexOf(photo));
    expect(screen.queryByTestId('records-recent-view-all')).toBeNull();
  } finally {
    await act(async () => {
      reports.resolve([]);
      olderReports.resolve([]);
    });
    f.close();
  }
});

test.each(['continuation', 'replacement'] as const)(
  'retries only the failed %s with its original cursor and keeps committed rows during Retry',
  async kind => {
    const first = pendingVisitReports().slice(0, 20);
    const retryPage = holdRecentTestPage<RecentMaterialRow[]>();
    const loading = 'records-recent-sources-loading';
    const reports = jest
      .mocked(loadRecentMaterial)
      .mockReset()
      .mockResolvedValueOnce(first)
      .mockRejectedValueOnce(new Error('Synthetic later page failure'))
      .mockImplementationOnce(() => retryPage.promise);
    const media = jest
      .mocked(loadRecentSourceMaterial)
      .mockReset()
      .mockResolvedValue([]);
    const original = recentCursor.useRecentSavedMaterial;
    let continueReports: (() => Promise<boolean>) | undefined;
    const capture = jest
      .spyOn(recentCursor, 'useRecentSavedMaterial')
      .mockImplementation((...args) => {
        const cursor = original(...args);
        if (Object.is(args[2], loadRecentMaterial))
          continueReports = cursor.loadMore;
        return cursor;
      });
    let mounted: Awaited<ReturnType<typeof renderRecords>> | undefined;
    try {
      mounted = await renderRecords(
        createNavigationController<AppNavigationRoute>('root'),
        { ...recentRouteProps(), documentImportService: undefined },
        true,
      );
      const id = 'records-recent-source-visit:30';
      const committed = await screen.findByTestId(id);
      await waitFor(() => expect(screen.queryByTestId(loading)).toBeNull());
      if (kind === 'continuation') {
        const readNext = continueReports;
        if (!readNext) throw Error('The report cursor did not mount.');
        await act(async () => {
          await readNext();
        });
      } else {
        // A relevant committed deletion restarts the head while retaining its paint.
        const deleted = 'synthetic-removed-observation';
        const observation = { kind: 'observation', numeric: true };
        await act(async () =>
          notifyLocalSourceDeleted('healthkit', new Set([deleted]), {
            records: new Map([[deleted, observation]]),
            artifactIds: new Set(['synthetic-derived-item']),
          }),
        );
      }

      const tail = first.at(-1)!;
      const cursor =
        kind === 'continuation'
          ? { key: tail.key, createdAt: tail.createdAt }
          : undefined;
      const retryId = 'records-recent-sources-retry';
      let button = (await screen.findByTestId(retryId)).unstable_fiber;
      while (button && button.type !== AppButton) button = button.return;
      const retry = button?.memoizedProps?.onPress as (() => void) | undefined;
      if (!retry) throw Error('The shared Retry action did not mount.');
      expect(reports.mock.calls.map(([before]) => before)).toEqual([
        undefined,
        cursor,
      ]);
      expect(screen.getByTestId(id)).toBe(committed);
      const healthyReads = media.mock.calls.length;
      await act(async () => {
        retry();
        retry();
      });
      await waitFor(() => expect(reports).toHaveBeenCalledTimes(3));
      expect(reports.mock.calls[2]?.[0]).toEqual(cursor);
      expect(media).toHaveBeenCalledTimes(healthyReads);
      expect(screen.queryByTestId(retryId)).toBeNull();
      expect(screen.getAllByTestId(id)).toHaveLength(1);
      expect(screen.getByTestId(id)).toBe(committed);
      expect(screen.getByTestId(loading)).toBeVisible();

      const replacement = { ...first[0]!, id: '31', key: 'visit:31' };
      await act(async () =>
        retryPage.resolve(
          kind === 'continuation'
            ? pendingVisitReports().slice(20)
            : [replacement],
        ),
      );
      await waitFor(() => expect(screen.queryByTestId(loading)).toBeNull());
      if (kind === 'continuation')
        expect(screen.getByTestId(id)).toBe(committed);
      else {
        expect(screen.queryByTestId(id)).toBeNull();
        expect(
          screen.getByTestId('records-recent-source-visit:31'),
        ).toBeVisible();
      }
      expect(screen.queryByTestId(retryId)).toBeNull();
      expect(reports).toHaveBeenCalledTimes(3);
    } finally {
      await act(async () => retryPage.resolve([]));
      await mounted?.unmount();
      capture.mockRestore();
    }
  },
);
