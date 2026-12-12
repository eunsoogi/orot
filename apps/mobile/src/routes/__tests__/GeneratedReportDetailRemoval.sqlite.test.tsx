import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert, AppState, NativeModules } from 'react-native';
import { readProtectedRecentMaterialPage } from '../../generatedReports/certifiedRecentMaterialPage';
import { openGeneratedReportReader } from '../../generatedReports/readers';
import { loadRecentMaterial } from '../../generatedReports/recentMaterialReader';
import {
  historicalSummaryText,
  standaloneHealthSummaryFixture,
} from '../../generatedReports/testSupport/standaloneHealthSummaryFixture';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { recentTestExecution } from '../testSupport/recentRecordsRouteTestSupport';
import { renderRecordsRouteTest } from '../testSupport/renderRecordsRouteTest';

jest.mock('../testSupport/recordsRouteTestProps', () => {
  const actual = jest.requireActual('../testSupport/recordsRouteTestProps');
  return {
    ...actual,
    recordsRouteTestProps: () => ({
      ...actual.recordsRouteTestProps(),
      recordings: [],
    }),
  };
});
jest.mock('../../generatedReports/readers', () => ({
  ...jest.requireActual('../../generatedReports/readers'),
  openGeneratedReportReader: jest.fn(),
}));
jest.mock('../../generatedReports/recentMaterialReader', () => ({
  loadRecentMaterial: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

test.each([
  ['catalog', 'commit'],
  ['recent', 'commit'],
  ['catalog', 'retire'],
  ['recent', 'retire'],
] as const)(
  'protected saved Summary from %s behaves identically for %s',
  async (entry, outcome) => {
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const f = await standaloneHealthSummaryFixture();
    const bridge = NativeModules.ConversationExecutionModule;
    const generation = jest
      .fn()
      .mockResolvedValue('00000000-0000-0000-0000-000000000001');
    NativeModules.ConversationExecutionModule = {
      encounterProtectedDataGeneration: generation,
      addListener: jest.fn(),
      removeListeners: jest.fn(),
    };
    try {
      jest
        .mocked(conversationExecutionNative)
        .mockReturnValue(recentTestExecution);
      jest.mocked(openGeneratedReportReader).mockResolvedValue(f.reader);
      jest
        .mocked(loadRecentMaterial)
        .mockImplementation(async (before, options) =>
          readProtectedRecentMaterialPage(
            { database: f.protectedDatabase, isCurrent: () => true },
            before,
            options!,
          ),
        );
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      const nav = await renderRecordsRouteTest();
      if (entry === 'catalog')
        await fireEvent.press(
          screen.getByTestId('records-open-generated-reports'),
        );
      const prefix =
        entry === 'catalog' ? 'generated-report-' : 'records-recent-source-';
      await fireEvent.press(await screen.findByTestId(prefix + f.row.key));
      await waitFor(() =>
        expect(screen.getByText(historicalSummaryText)).toBeVisible(),
      );
      const action = 'generated-material-detail-delete';
      const original = await f.body();
      expect(original).toBeDefined();
      await fireEvent.press(await screen.findByTestId(action));
      await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
      expect(alert.mock.calls[0]?.[2]?.[0]?.style).toBe('cancel');
      expect(alert.mock.calls[0]?.[2]?.[1]?.style).toBe('destructive');
      await act(async () => alert.mock.calls[0]?.[2]?.[0]?.onPress?.());
      expect(await f.body()).toEqual(original);
      expect(nav.getSnapshot().currentRoute.name).toBe(
        'generated-report-detail',
      );

      await fireEvent.press(await screen.findByTestId(action));
      await waitFor(() => expect(alert).toHaveBeenCalledTimes(2));
      const confirm = alert.mock.calls[1]?.[2]?.[1]?.onPress;
      expect(confirm).toEqual(expect.any(Function));
      const previousRoute = entry === 'catalog' ? 'generated-reports' : 'root';
      if (outcome === 'retire') {
        if (entry === 'recent') {
          expect(generation).toHaveBeenCalled();
          generation.mockResolvedValue('00000000-0000-0000-0000-000000000002');
          await act(async () => confirm?.());
          await waitFor(() => expect(alert).toHaveBeenCalledTimes(3));
          expect(await f.body()).toEqual(original);
          expect(nav.getSnapshot().currentRoute.name).toBe(
            'generated-report-detail',
          );
          return;
        }
        await act(async () => {
          expect(await nav.requestBack()).toBe(true);
        });
        expect(nav.getSnapshot().currentRoute.name).toBe(previousRoute);
        await act(async () => confirm?.());
        expect(await f.body()).toEqual(original);
        expect(nav.getSnapshot().currentRoute.name).toBe(previousRoute);
        return;
      }
      await act(async () => confirm?.());
      await waitFor(() =>
        expect(nav.getSnapshot().currentRoute.name).toBe(previousRoute),
      );
      expect(await f.body()).toBeUndefined();
      expect(
        (
          await f.database.execute(
            'SELECT id FROM health_observations WHERE id=?',
            [f.inside.id],
          )
        ).rows,
      ).toEqual([{ id: f.inside.id }]);
      expect(f.unexpectedSourceRead).not.toHaveBeenCalled();
    } finally {
      await cleanup();
      f.close();
      AppState.currentState = phase;
      NativeModules.ConversationExecutionModule = bridge;
      jest.restoreAllMocks();
    }
  },
);
