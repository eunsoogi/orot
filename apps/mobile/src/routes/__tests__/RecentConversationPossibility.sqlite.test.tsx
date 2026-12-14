import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, Text } from 'react-native';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { readProtectedRecentMaterialPage } from '../../generatedReports/certifiedRecentMaterialPage';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../../generatedReports/readers';
import { loadRecentMaterial } from '../../generatedReports/recentMaterialReader';
import { appContentLayoutOwner } from '../../navigation/appContentLayoutPolicy';
import { createNavigationController } from '../../navigation/navigationController';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import type { AppRootTab } from '../../navigation/rootTabs';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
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
jest.mock('../../generatedReports/recentMaterialReader', () => ({
  loadRecentMaterial: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
jest.mock('../../encounterReview/localEncounterProtection', () => ({
  ...jest.requireActual('../../encounterReview/localEncounterProtection'),
  bindLocalProtectedDataGeneration: jest.fn(),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

test.each([
  'cold',
  'retained',
  'native denied',
  'schema missing',
  'same id revised',
  'retired database',
  'revision changed before detail read',
] as const)(
  'Recently saved Conversation Possibility uses the exact retained owner: %s',
  async journey => {
    const retained = journey !== 'cold';
    const f = await setup();
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const text = 'Synthetic retained Conversation Possibility';
    const db = guardedNativeDatabase(f.db);
    let lives = true;
    const confirm = jest.fn(async () => journey !== 'native denied');
    const nav = createNavigationController<AppNavigationRoute>('root');
    const props = { ...recentRouteProps(), recordings: [] };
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
                    <Text>Synthetic other tab</Text>
                  )}
                </AppRetainedConversationTab>
              );
            }}
          </NavigationRouteAdapter>
        </RecordSourceNavigationProvider>
      );
    }
    let release = () => {};
    const aperture = new Promise<void>(resolve => {
      release = resolve;
    });
    try {
      await f.save('selected-target', {
        answer: text,
        entryIntent: 'possibilities',
      });
      jest
        .mocked(conversationExecutionNative)
        .mockReturnValue(recentTestExecution);
      jest.mocked(bindLocalProtectedDataGeneration).mockReturnValue(confirm);
      if (journey === 'schema missing')
        await f.db.execute('DROP TRIGGER conversation_parent_update');
      let pageCurrent = true;
      const load = jest
        .mocked(loadRecentMaterial)
        .mockImplementation((before, options) =>
          readProtectedRecentMaterialPage(
            { database: db, isCurrent: () => lives && pageCurrent },
            before,
            options!,
          ),
        );
      const reader = createGeneratedReportReader(
        db,
        undefined,
        candidate => lives && candidate === db,
      );
      const read = jest.spyOn(reader, 'read');
      let entered = () => {};
      const readStarted = new Promise<void>(resolve => {
        entered = resolve;
      });
      jest.mocked(openGeneratedReportReader).mockImplementation(async () => {
        entered();
        if (journey === 'revision changed before detail read') await aperture;
        return reader;
      });
      await render(<Routes />);
      await act(() => selectTab?.('records'));
      const id = 'records-recent-source-conversation:selected-target';
      const row = await screen.findByTestId(id);
      if (retained) {
        const reads = load.mock.calls.length;
        await act(() => selectTab?.('settings'));
        expect(screen.queryByTestId(id)).toBeNull();
        await act(() => selectTab?.('records'));
        expect(await screen.findByTestId(id)).toBe(row);
        expect(load).toHaveBeenCalledTimes(reads);
      }
      const replaceSameIdentity = () =>
        f.db.execute(
          "UPDATE conversation_artifacts SET result_json=json_set(result_json,'$.answer','Synthetic replacement shall not display') WHERE id='selected-target'",
        );
      if (journey === 'same id revised')
        await act(async () => replaceSameIdentity());
      if (journey === 'retired database') lives = false;
      await fireEvent.press(row);
      if (
        journey === 'native denied' ||
        journey === 'schema missing' ||
        journey === 'same id revised' ||
        journey === 'retired database'
      ) {
        if (journey === 'native denied' || journey === 'same id revised')
          await waitFor(() => expect(confirm).toHaveBeenCalled());
        expect(nav.getSnapshot().currentRoute.name).toBe('root');
        expect(read).not.toHaveBeenCalled();
        return;
      }
      if (journey === 'revision changed before detail read') {
        await readStarted;
        await act(async () => {
          await replaceSameIdentity();
          release();
        });
        await waitFor(() =>
          expect(screen.getByText('현재 열 수 없는 자료예요.')).toBeVisible(),
        );
        expect(
          screen.queryByText('Synthetic replacement shall not display'),
        ).toBeNull();
        expect(screen.queryByText(text)).toBeNull();
        return;
      }
      await waitFor(() => {
        expect(nav.getSnapshot().currentRoute.name).toBe(
          'generated-report-detail',
        );
        expect(screen.getByText(text)).toBeVisible();
      });
      await fireEvent.press(screen.getByTestId('navigation-back'));
      expect(nav.getSnapshot().currentRoute.name).toBe('root');
      expect(await screen.findByTestId(id)).toBe(row);
      if (journey === 'retained') {
        pageCurrent = false;
        for (let visit = 0; visit < 3; visit++) {
          await fireEvent.press(
            screen.getByTestId('records-open-generated-reports'),
          );
          for (let repeat = 0; repeat < 2; repeat++) {
            await fireEvent.press(
              await screen.findByTestId(
                'generated-report-conversation:selected-target',
              ),
            );
            await waitFor(() => expect(screen.getByText(text)).toBeVisible());
            await fireEvent.press(screen.getByTestId('navigation-back'));
          }
          await fireEvent.press(screen.getByTestId('navigation-back'));
          await act(() => selectTab?.('overview'));
          await act(() => selectTab?.('records'));
          await fireEvent.press(await screen.findByTestId(id));
          await waitFor(() => expect(screen.getByText(text)).toBeVisible());
          await fireEvent.press(screen.getByTestId('navigation-back'));
          expect(read).toHaveBeenCalledTimes(1 + (visit + 1) * 3);
        }
      }
    } finally {
      release();
      await cleanup();
      AppState.currentState = phase;
      f.close();
      jest.restoreAllMocks();
    }
  },
);
