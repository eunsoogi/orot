import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import {
  act,
  fireEvent,
  screen,
  cleanup,
  waitFor,
} from '@testing-library/react-native';
import { Alert, AppState } from 'react-native';
import { renderRecordsRouteTest } from '../testSupport/renderRecordsRouteTest';
import { recentTestExecution } from '../testSupport/recentRecordsRouteTestSupport';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { generatedReportCopy as copy } from '../../generatedReports/text';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../../generatedReports/readers';
import { loadRecentMaterial } from '../../generatedReports/recentMaterialReader';
import { readProtectedRecentMaterialPage } from '../../generatedReports/certifiedRecentMaterialPage';
import {
  historicalSummaryText,
  standaloneHealthSummaryFixture as fixture,
} from '../../generatedReports/testSupport/standaloneHealthSummaryFixture';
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
jest.mock('../../encounterReview/localEncounterProtection', () => ({
  ...jest.requireActual('../../encounterReview/localEncounterProtection'),
  bindLocalProtectedDataGeneration: jest.fn(() => null),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

test.each([
  ['catalog', false],
  ['catalog', true],
  ['recent', false],
  ['recent', true],
] as const)(
  'Records %s row owns first detail reader, exchanged=%s',
  async (entry, exchanged) => {
    const a = await fixture(),
      b = await fixture('Synthetic second owner');
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const readB = jest.spyOn(b.reader, 'read');
    let release!: () => void;
    const gate = new Promise<void>(r => {
      release = r;
    });
    let signal!: () => void;
    const entered = new Promise<void>(r => {
      signal = r;
    });
    let detail = false,
      switched = false;
    try {
      await a.revise(85);
      await b.revise(85);
      jest
        .mocked(conversationExecutionNative)
        .mockReturnValue(recentTestExecution);
      jest
        .mocked(loadRecentMaterial)
        .mockImplementation(async (before, options) => {
          return readProtectedRecentMaterialPage(
            { database: a.protectedDatabase, isCurrent: () => !switched },
            before,
            options!,
          );
        });
      jest.mocked(openGeneratedReportReader).mockImplementation(async () => {
        if (!detail) return a.reader;
        signal();
        await gate;
        return switched ? b.reader : a.reader;
      });
      const nav = await renderRecordsRouteTest();
      if (entry === 'catalog')
        await fireEvent.press(
          screen.getByTestId('records-open-generated-reports'),
        );
      const id =
        (entry === 'catalog' ? 'generated-report-' : 'records-recent-source-') +
        a.row.key;
      const row = await screen.findByTestId(id);
      detail = true;
      await fireEvent.press(row);
      expect(nav.getSnapshot().currentRoute.name).toBe(
        'generated-report-detail',
      );
      await entered;
      if (exchanged) {
        a.replaceOwner();
        switched = true;
      }
      await act(async () => release());
      if (exchanged) {
        expect({
          other: !!screen.queryByText('Synthetic second owner'),
          withdrew: !!screen.queryByText(copy.unavailable),
          otherReads: readB.mock.calls.length,
        }).toEqual({ other: false, withdrew: true, otherReads: 0 });
      } else {
        await waitFor(() =>
          expect(screen.getByText(historicalSummaryText)).toBeVisible(),
        );
        await fireEvent.press(screen.getByTestId('navigation-back'));
        a.replaceOwner();
        switched = true;
        const notice = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        jest
          .mocked(bindLocalProtectedDataGeneration)
          .mockReturnValue(async () => true);
        await fireEvent.press(await screen.findByTestId(id));
        expect(notice).toHaveBeenCalledTimes(1);
        expect(readB).not.toHaveBeenCalled();
        const fresh = createGeneratedReportReader(
          a.protectedDatabase,
          { data: a.unexpectedSourceRead, records: async () => a.repository },
          db => db === a.protectedDatabase,
        );
        const read = jest.spyOn(fresh, 'read');
        jest.mocked(openGeneratedReportReader).mockResolvedValue(fresh);
        jest
          .mocked(bindLocalProtectedDataGeneration)
          .mockReturnValueOnce(async () => false);
        await fireEvent.press(await screen.findByTestId(id));
        expect(notice).toHaveBeenCalledTimes(2);
        expect(read).not.toHaveBeenCalled();
        for (const count of [1, 2]) {
          await fireEvent.press(await screen.findByTestId(id));
          await waitFor(() =>
            expect(screen.getByText(historicalSummaryText)).toBeVisible(),
          );
          expect(read).toHaveBeenCalledTimes(count);
          await fireEvent.press(screen.getByTestId('navigation-back'));
        }
        await a.database.execute(
          'UPDATE symptom_summary_runs SET model_name=? WHERE id=?',
          ['synthetic-revision', a.row.id],
        );
        await fireEvent.press(await screen.findByTestId(id));
        expect(notice).toHaveBeenCalledTimes(3);
        await a.database.execute(
          'DELETE FROM symptom_summary_runs WHERE id=?',
          [a.row.id],
        );
        await fireEvent.press(await screen.findByTestId(id));
        expect(notice).toHaveBeenCalledTimes(4);
        expect(read).toHaveBeenCalledTimes(2);
      }
    } finally {
      jest.mocked(bindLocalProtectedDataGeneration).mockReturnValue(null);
      release();
      await cleanup();
      AppState.currentState = phase;
      a.close();
      b.close();
      jest.restoreAllMocks();
    }
  },
);

test.each(['unsupported', 'allowed', 'denied'] as const)(
  'mounted recent report preserves the stock route only for structural bridge absence: %s',
  async bridge => {
    const f = await fixture();
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const read = jest.spyOn(f.reader, 'read');
    const bind = jest.mocked(bindLocalProtectedDataGeneration);
    const confirm = jest.fn(async () => bridge === 'allowed');
    try {
      bind.mockReturnValue(bridge === 'unsupported' ? null : confirm);
      jest
        .mocked(conversationExecutionNative)
        .mockReturnValue(recentTestExecution);
      jest
        .mocked(loadRecentMaterial)
        .mockImplementation((before, options) =>
          readProtectedRecentMaterialPage(
            { database: f.protectedDatabase, isCurrent: () => true },
            before,
            options!,
          ),
        );
      jest.mocked(openGeneratedReportReader).mockResolvedValue(f.reader);
      const nav = await renderRecordsRouteTest();
      const row = await screen.findByTestId(
        'records-recent-source-' + f.row.key,
      );
      await fireEvent.press(row);
      expect(bind).toHaveBeenCalled();
      if (bridge === 'denied') {
        expect(confirm).toHaveBeenCalled();
        expect(nav.getSnapshot().currentRoute.name).toBe('root');
        expect(read).not.toHaveBeenCalled();
        return;
      }
      await waitFor(() =>
        expect(screen.getByText(historicalSummaryText)).toBeVisible(),
      );
      expect(nav.getSnapshot().currentRoute.name).toBe(
        'generated-report-detail',
      );
      expect(read).toHaveBeenCalledTimes(1);
      await fireEvent.press(screen.getByTestId('navigation-back'));
      expect(
        await screen.findByTestId('records-recent-source-' + f.row.key),
      ).toBe(row);
      await fireEvent.press(row);
      await waitFor(() =>
        expect(screen.getByText(historicalSummaryText)).toBeVisible(),
      );
      expect(read).toHaveBeenCalledTimes(2);
    } finally {
      bind.mockReturnValue(null);
      bind.mockClear();
      await cleanup();
      AppState.currentState = phase;
      f.close();
      jest.restoreAllMocks();
    }
  },
);
