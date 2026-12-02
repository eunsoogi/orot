import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { AppState, ScrollView } from 'react-native';
import type { PropsWithChildren } from 'react';
import { openOpSqliteFileQueue } from '../../../test-support/dailyReportOpSqliteQueueFixture';
import { conversationIntentRequests } from '../../aiFeatures/integration/conversationIntent';
import {
  prepareReportDatabase,
  reportProvider,
  reportRequest,
  reportService,
} from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { createNavigationController } from '../../navigation/navigationController';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { readCommittedRecentSourcePage } from '../../storage/committedRecentSourcePage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { RecentMaterialReadinessContext } from '../RecentMaterialReadinessContext';
import { loadRecentSourceMaterial } from '../recentSourceReader';
import {
  holdRecentTestPage,
  recentRouteProps,
  recentTestExecution,
  renderRecords,
} from '../testSupport/recentRecordsRouteTestSupport';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
// Use the production page reader on the same protected SQLite queue as the report.
jest.mock('../recentSourceReader', () => ({
  loadRecentSourceMaterial: jest.fn(),
  readSelectedRecentRecording: jest.fn(),
}));

test('Records preserves its scroll host and appends an older page during a held Conversation report', async () => {
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue(recentTestExecution);
  const scrollTo = jest
    .spyOn(ScrollView.prototype, 'scrollTo')
    .mockImplementation(() => undefined);
  const fixture = openOpSqliteFileQueue();
  const database = guardedNativeDatabase(fixture.database);
  const records = createRecordRepository(database);
  const sessions = createConversationSessions();
  const providerEntered = holdRecentTestPage<void>();
  const providerRelease = holdRecentTestPage<void>();
  const pageEntered = holdRecentTestPage<void>();
  const pageRelease = holdRecentTestPage<void>();
  const model = reportProvider();
  const generate = model.generate.bind(model);
  const dispatch = jest
    .spyOn(model, 'generate')
    .mockImplementation(async input => {
      providerEntered.resolve();
      await providerRelease.promise;
      return generate(input);
    });
  const read = jest.mocked(loadRecentSourceMaterial);
  read.mockImplementation(async (before, options) => {
    if (before) {
      pageEntered.resolve();
      await pageRelease.promise;
    }
    return (
      await readCommittedRecentSourcePage(
        database,
        before && { id: before.key, createdAt: before.createdAt },
        options?.signal,
        options?.canRetry,
      )
    ).map(row => ({ ...row, key: row.id }));
  });
  const lease = { database, isCurrent: () => true };
  const Owner = ({ children }: PropsWithChildren) => (
    <RecentMaterialReadinessContext.Provider value={lease}>
      {children}
    </RecentMaterialReadinessContext.Provider>
  );
  let pending: Promise<unknown> | undefined;
  let view: Awaited<ReturnType<typeof renderRecords>> | undefined;
  const answer = 'Synthetic report completed after pagination';
  try {
    await prepareReportDatabase(database);
    // The supplemental documents are outside the report window.
    for (let day = 1; day <= 22; day++) {
      await records.put('source_record', {
        id: `pagination-document-${day}`,
        sourceKind: 'medical_document',
        title: `Pagination document ${day}`,
        ingestedAt: `2035-01-${String(day).padStart(2, '0')}T02:00:00Z`,
        provenance: { origin: 'imported', sourceRecordIds: [] },
        reviewState: { status: 'unreviewed' },
      });
    }
    pending = sessions.sendQuickPrompt(
      1,
      conversationIntentRequests['daily-report'],
      async (_question, _history, signal) => {
        const result = await reportService(
          database,
          model,
        )(reportRequest(signal));
        return result.status === 'completed'
          ? { status: 'answer', answer, citations: [] }
          : { status: 'failure', kind: 'cancelled' };
      },
    );
    await Promise.race([
      providerEntered.promise,
      pending.then(() => {
        throw new Error('Conversation settled before the held provider.');
      }),
    ]);
    const controller = createNavigationController<AppNavigationRoute>('root');
    view = await renderRecords(
      controller,
      { ...recentRouteProps(), documentImportService: undefined },
      true,
      Owner,
    );
    await fireEvent.press(await screen.findByTestId('records-recent-view-all'));
    const scroll = screen.getByTestId('navigation-route-scroll');
    await within(scroll).findByText('Pagination document 3');
    const rows = () => within(scroll).getAllByText(/^Pagination document /);
    const firstPage = rows();
    expect(firstPage).toHaveLength(20);
    expect(within(scroll).queryByText('Pagination document 2')).toBeNull();
    const offset = { nativeEvent: { contentOffset: { x: 0, y: 420 } } };
    scrollTo.mockClear();
    await fireEvent(scroll, 'scrollBeginDrag', offset);
    await fireEvent.scroll(scroll, offset);
    await fireEvent.press(
      await within(scroll).findByTestId('records-recent-show-more'),
    );
    await pageEntered.promise;
    expect(rows()).toEqual(firstPage);
    expect(screen.getByTestId('navigation-route-scroll')).toBe(scroll);
    expect(sessions.getSnapshot().sessions[0]?.pendingMessage).toBeTruthy();

    await act(async () => pageRelease.resolve());
    await within(scroll).findByText('Pagination document 1');
    const bothPages = rows();
    expect(bothPages.map(row => row.props.children)).toEqual(
      Array.from(
        { length: 22 },
        (_, index) => `Pagination document ${22 - index}`,
      ),
    );
    firstPage.forEach((row, index) => expect(bothPages[index]).toBe(row));
    expect(screen.getByTestId('navigation-route-scroll')).toBe(scroll);
    expect(scrollTo).not.toHaveBeenCalled();
    expect(read.mock.calls.filter(([cursor]) => cursor)).toHaveLength(1);
    expect(sessions.getSnapshot().sessions[0]?.pendingMessage).toBeTruthy();

    await act(async () => {
      providerRelease.resolve();
      await pending;
    });
    expect(sessions.getSnapshot().sessions[0]?.messages).toEqual(
      expect.arrayContaining([expect.objectContaining({ content: answer })]),
    );
    expect(dispatch).toHaveBeenCalledTimes(1);
  } finally {
    pageRelease.resolve();
    providerRelease.resolve();
    await pending;
    await view?.unmount();
    dispatch.mockRestore();
    scrollTo.mockRestore();
    sessions.dispose();
    await fixture.close();
    AppState.currentState = previous;
  }
});
