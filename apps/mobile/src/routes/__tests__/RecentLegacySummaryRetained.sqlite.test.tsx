import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react-native';
import { AppState, Text } from 'react-native';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { readProtectedRecentMaterialPage } from '../../generatedReports/certifiedRecentMaterialPage';
import { openGeneratedReportReader } from '../../generatedReports/readers';
import { loadRecentMaterial } from '../../generatedReports/recentMaterialReader';
import {
  historicalSummaryText,
  standaloneHealthSummaryFixture,
} from '../../generatedReports/testSupport/standaloneHealthSummaryFixture';
import { appContentLayoutOwner } from '../../navigation/appContentLayoutPolicy';
import { createNavigationController } from '../../navigation/navigationController';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import type { AppRootTab } from '../../navigation/rootTabs';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { setupSummaryCatalogRevisions } from '../../storage/summaryCatalogRevisions';
import { AppRetainedConversationTab } from '../AppRetainedConversationTab';
import { AppRouteContent } from '../AppRouteContent';
import { RecordSourceNavigationProvider } from '../RecordSourceNavigation';
import { RecordsHubSection } from '../RecordsHubSection';
import { useAppRootTab } from '../useAppRootTab';
import type { AppNavigationRoute } from '../appNavigationRoute';
import {
  recentRouteProps,
  recentTestExecution,
} from '../testSupport/recentRecordsRouteTestSupport';

jest.mock('../../generatedReports/readers', () => ({
  ...jest.requireActual('../../generatedReports/readers'),
  openGeneratedReportReader: jest.fn(),
}));
jest.mock('../../generatedReports/recentMaterialReader');
jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../../encounterReview/localEncounterProtection');
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

test.each([
  'unsupported',
  'unsupported locked',
  'unsupported phase',
  'retained',
  'denied',
  'schema changed',
  'expired page',
  'retired',
] as const)(
  'Records legacy Health Summary uses exact prior admission after real tab return: %s',
  async mode => {
    const f = await standaloneHealthSummaryFixture();
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const nav = createNavigationController<AppNavigationRoute>('root');
    const props = { ...recentRouteProps(), recordings: [] };
    let alive = true;
    let nativeAllowed = true;
    let selectTab: ((tab: AppRootTab) => void) | undefined;
    function Routes() {
      const root = useAppRootTab();
      selectTab = root.selectActiveTab;
      return (
        <RecordSourceNavigationProvider>
          <NavigationRouteAdapter
            controller={nav}
            contentLayoutOwner={appContentLayoutOwner}
            rootTabs={route =>
              route.name === 'root'
                ? { activeTab: root.activeTab, onSelect: root.selectActiveTab }
                : undefined
            }
          >
            {actions => {
              const records = (
                <AppRouteContent
                  {...props}
                  actions={actions}
                  recordsTabAuthority={root.recordsTabAuthority}
                />
              );
              return actions.route.name !== 'root' ? (
                records
              ) : (
                <AppRetainedConversationTab
                  actions={actions}
                  activeTab={root.activeTab}
                  conversationOnOverview
                  isRootRecordsCurrent={() =>
                    root.activeTabRef.current === 'records'
                  }
                  renderConversation={(_actions, body) => body}
                >
                  {root.activeTab === 'records' ? (
                    <RecordsHubSection>{records}</RecordsHubSection>
                  ) : (
                    <Text>Other synthetic tab</Text>
                  )}
                </AppRetainedConversationTab>
              );
            }}
          </NavigationRouteAdapter>
        </RecordSourceNavigationProvider>
      );
    }
    try {
      // Keep the valid saved report but install the catalog ledger only after
      // it exists, as on migration from the pre-ledger app.
      await f.database.transaction(async tx => {
        for (const event of ['insert', 'update', 'delete'])
          await tx.execute('DROP TRIGGER generated_catalog_summary_' + event);
        await tx.execute('DROP TABLE generated_summary_catalog_revisions');
        await setupSummaryCatalogRevisions(tx);
      });
      const revision = await f.database.execute(
        'SELECT revision FROM generated_summary_catalog_revisions WHERE summary_id=?',
        [f.row.id],
      );
      expect(revision.rows).toEqual([]);
      const confirm = jest.fn(async () => nativeAllowed);
      jest
        .mocked(bindLocalProtectedDataGeneration)
        .mockReturnValue(mode.startsWith('unsupported') ? null : confirm);
      const { currentPhase, ...bridge } = recentTestExecution;
      jest.mocked(conversationExecutionNative).mockReturnValue({
        ...bridge,
        ...(mode !== 'unsupported phase' && currentPhase
          ? { currentPhase }
          : {}),
        protectedDataAvailable: async () => mode !== 'unsupported locked',
      });
      jest.mocked(openGeneratedReportReader).mockResolvedValue(f.reader);
      const load = jest
        .mocked(loadRecentMaterial)
        .mockImplementation((before, options) =>
          readProtectedRecentMaterialPage(
            { database: f.protectedDatabase, isCurrent: () => alive },
            before,
            options!,
          ),
        );
      await render(<Routes />);
      await act(async () => selectTab?.('records'));
      const id = 'records-recent-source-' + f.row.key;
      await screen.findByTestId(id);
      await act(async () => selectTab?.('settings'));
      await act(async () => selectTab?.('records'));
      const retained = await screen.findByTestId(id);
      expect(load).toHaveBeenCalledTimes(1);
      if (mode === 'denied') nativeAllowed = false;
      if (mode === 'schema changed')
        await f.database.execute(
          'CREATE TABLE independent_synthetic_table(id)',
        );
      const read = jest.spyOn(f.reader, 'read');
      if (mode === 'retired' || mode === 'expired page') alive = false;
      if (mode === 'retired') f.replaceOwner();
      await fireEvent.press(retained);
      if (
        mode === 'retained' ||
        mode === 'unsupported' ||
        mode === 'expired page'
      ) {
        expect(await screen.findByText(historicalSummaryText)).toBeVisible();
        expect(nav.getSnapshot().currentRoute.name).toBe(
          'generated-report-detail',
        );
        await fireEvent.press(screen.getByTestId('navigation-back'));
        await fireEvent.press(await screen.findByTestId(id));
        expect(await screen.findByText(historicalSummaryText)).toBeVisible();
        expect(
          screen.queryByTestId('generated-material-detail-delete'),
        ).toBeNull();
        expect(read).toHaveBeenCalledTimes(2);
        expect(f.unexpectedSourceRead).not.toHaveBeenCalled();
      } else {
        expect(nav.getSnapshot().currentRoute.name).toBe('root');
        expect(screen.queryByText(historicalSummaryText)).toBeNull();
        expect(read).not.toHaveBeenCalled();
        expect(openGeneratedReportReader).toHaveBeenCalledTimes(
          mode === 'retired' ? 1 : 0,
        );
      }
      if (!mode.startsWith('unsupported')) expect(confirm).toHaveBeenCalled();
    } finally {
      await cleanup();
      AppState.currentState = phase;
      jest.mocked(bindLocalProtectedDataGeneration).mockReset();
      jest.mocked(conversationExecutionNative).mockReset();
      jest.mocked(openGeneratedReportReader).mockReset();
      jest.mocked(loadRecentMaterial).mockReset();
      f.close();
    }
  },
);
