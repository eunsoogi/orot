import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert, AppState } from 'react-native';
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

test.each(['catalog', 'recent'] as const)(
  'protected saved Summary from %s only receives the eligible deletion action',
  async entry => {
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const f = await standaloneHealthSummaryFixture();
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
      if (entry === 'recent') {
        expect(screen.queryByTestId(action)).toBeNull();
        expect(alert).not.toHaveBeenCalled();
        expect(await f.body()).toBeDefined();
        return;
      }
      await fireEvent.press(await screen.findByTestId(action));
      await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
      expect(await f.body()).toBeDefined();
      await act(async () => alert.mock.calls[0]?.[2]?.[1]?.onPress?.());
      await waitFor(() =>
        expect(nav.getSnapshot().currentRoute.name).toBe('generated-reports'),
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
      jest.restoreAllMocks();
    }
  },
);
