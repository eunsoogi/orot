import '../../../test-support/mocks/conversationExecution';
import '../testSupport/mockRecentSourceReader';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import { AppState } from 'react-native';
import type { RecentMaterialRow } from '../../generatedReports/catalog';
import { loadRecentMaterial } from '../../generatedReports/recentMaterialReader';
import { AppButton } from '../../layout/AppButton';
import {
  NavigationRouteRefreshContext,
  useNavigationRouteRefreshHost,
} from '../../navigation/navigationRouteRefresh';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { RecordsRecentSources } from '../RecordsRecentSources';
import { loadRecentSourceMaterial } from '../recentSourceReader';
import {
  holdRecentTestPage,
  pendingVisitReports,
  recentTestExecution,
} from '../testSupport/recentRecordsRouteTestSupport';
import * as recentCursor from '../useRecentSavedMaterial';

jest.mock('../../generatedReports/recentMaterialReader', () => ({
  loadRecentMaterial: jest.fn(),
}));

const retryId = 'records-recent-sources-retry';

async function captureRetry() {
  let button = (await screen.findByTestId(retryId)).unstable_fiber;
  while (button && button.type !== AppButton) button = button.return;
  const press = button?.memoizedProps?.onPress as (() => void) | undefined;
  if (!press) throw Error('The shared Retry action did not mount.');
  return press;
}

function RefreshHost({
  capturePull,
  ...props
}: ComponentProps<typeof RecordsRecentSources> & {
  capturePull: (action: () => Promise<void>) => void;
}) {
  const host = useNavigationRouteRefreshHost();
  capturePull(host.onRefresh);
  return (
    <NavigationRouteRefreshContext.Provider value={host.register}>
      <RecordsRecentSources {...props} />
    </NavigationRouteRefreshContext.Provider>
  );
}

beforeEach(() => {
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue(recentTestExecution);
});

test.each(['continuation', 'atomic refresh'] as const)(
  'an old %s Retry cannot consume a newer failed pull',
  async initialFailure => {
    const first = pendingVisitReports().slice(0, 20);
    const held = holdRecentTestPage<RecentMaterialRow[]>();
    const reports = jest
      .mocked(loadRecentMaterial)
      .mockReset()
      .mockResolvedValueOnce(first)
      .mockRejectedValueOnce(new Error('Synthetic first failure'))
      .mockRejectedValueOnce(new Error('Synthetic later pull failure'))
      .mockImplementationOnce(() => held.promise);
    const media = jest
      .mocked(loadRecentSourceMaterial)
      .mockReset()
      .mockResolvedValue([]);
    const noop = () => {};
    let pull: (() => Promise<void>) | undefined;
    let loadNext: (() => Promise<boolean>) | undefined;
    const stock = recentCursor.useRecentSavedMaterial;
    const capture = jest
      .spyOn(recentCursor, 'useRecentSavedMaterial')
      .mockImplementation((...args) => {
        const cursor = stock(...args);
        if (Object.is(args[2], loadRecentMaterial)) loadNext = cursor.loadMore;
        return cursor;
      });
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      view = await render(
        <RefreshHost
          capturePull={action => {
            pull = action;
          }}
          pagedAudio
          pagedDocuments
          recordings={[]}
          recordingState="ready"
          documents={[]}
          documentsState="ready"
          documentsError={null}
          documentsOpening={false}
          onRetryRecordings={noop}
          onRetryDocuments={noop}
          onOpenMedicalDocument={noop}
          onOpenSavedRecordings={noop}
          onOpenReport={() => true}
        />,
      );
      const rowId = 'records-recent-source-visit:30';
      const original = await screen.findByTestId(rowId);
      const pullNow = pull;
      const failFirst = initialFailure === 'continuation' ? loadNext : pullNow;
      if (!failFirst || !pullNow)
        throw Error('The Records host did not mount.');
      await act(async () => {
        await failFirst();
      });
      const oldRetry = await captureRetry();
      await act(async () => {
        await pullNow();
      });
      const newRetry = await captureRetry();
      expect(newRetry).not.toBe(oldRetry);
      expect(reports).toHaveBeenCalledTimes(3);
      expect(reports.mock.calls[2]?.[0]).toBeUndefined();
      const healthy = media.mock.calls.length;
      await act(async () => {
        oldRetry();
        oldRetry();
      });
      expect(reports).toHaveBeenCalledTimes(3);
      expect(media).toHaveBeenCalledTimes(healthy);
      expect(screen.getByTestId(rowId)).toBe(original);

      await act(async () => {
        newRetry();
        newRetry();
      });
      await waitFor(() => expect(reports).toHaveBeenCalledTimes(4));
      expect(reports.mock.calls[3]?.[0]).toBeUndefined();
      expect(media).toHaveBeenCalledTimes(healthy + 1);
      expect(screen.getByTestId(rowId)).toBe(original);
      await act(async () => {
        held.resolve([{ ...first[0]!, id: '31', key: 'visit:31' }]);
      });
      expect(
        await screen.findByTestId('records-recent-source-visit:31'),
      ).toBeVisible();
      expect(screen.queryByTestId(rowId)).toBeNull();
      await act(async () => {
        newRetry();
      });
      expect(reports).toHaveBeenCalledTimes(4);
      expect(media).toHaveBeenCalledTimes(healthy + 1);
    } finally {
      await act(async () => held.resolve([]));
      await view?.unmount();
      capture.mockRestore();
    }
  },
);

test('a failed refresh of a settled empty stream keeps one Retry beside the other source', async () => {
  const first = pendingVisitReports().slice(0, 20);
  const newest = { ...first[0]!, id: '31', key: 'visit:31' };
  const failMedia = holdRecentTestPage<null>();
  const reports = jest
    .mocked(loadRecentMaterial)
    .mockReset()
    .mockResolvedValueOnce(first)
    .mockResolvedValue([newest]);
  const media = jest
    .mocked(loadRecentSourceMaterial)
    .mockReset()
    .mockResolvedValueOnce([])
    .mockImplementationOnce(async () => {
      await failMedia.promise;
      throw Error('Synthetic media failure');
    })
    .mockResolvedValue([]);
  let pull: (() => Promise<void>) | undefined;
  let pending: Promise<void> | undefined;
  const noop = () => {};
  const view = await render(
    <RefreshHost
      capturePull={action => {
        pull = action;
      }}
      pagedAudio
      pagedDocuments
      recordings={[]}
      recordingState="ready"
      documents={[]}
      documentsState="ready"
      documentsError={null}
      documentsOpening={false}
      onRetryRecordings={noop}
      onRetryDocuments={noop}
      onOpenMedicalDocument={noop}
      onOpenSavedRecordings={noop}
      onOpenReport={() => true}
    />,
  );
  try {
    const rowId = 'records-recent-source-visit:30';
    const original = await screen.findByTestId(rowId);
    expect(screen.queryByTestId(retryId)).toBeNull();
    await act(async () => {
      if (!pull) throw Error('The Records host did not mount.');
      pending = pull();
    });
    await waitFor(() => expect(media).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId(rowId)).toBe(original);
    await act(async () => {
      failMedia.resolve(null);
      await pending;
    });
    const retry = await captureRetry();
    expect(screen.getAllByTestId(retryId)).toHaveLength(1);
    expect(reports).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId(rowId)).toBe(original);
    await act(async () => {
      retry();
      retry();
    });
    expect(
      await screen.findByTestId('records-recent-source-visit:31'),
    ).toBeVisible();
    expect(reports).toHaveBeenCalledTimes(3);
    expect(media).toHaveBeenCalledTimes(3);
    expect(screen.queryByTestId(retryId)).toBeNull();
    await act(async () => retry());
    expect(reports).toHaveBeenCalledTimes(3);
    expect(media).toHaveBeenCalledTimes(3);
  } finally {
    await act(async () => failMedia.resolve(null));
    await view.unmount();
  }
});
