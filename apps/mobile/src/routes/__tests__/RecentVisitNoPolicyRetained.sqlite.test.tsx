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
import { visitHealthFixture } from '../../agent/visitQuestions/testing/healthContextFixture';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { createGeneratedReportReader } from '../../generatedReports/readers';
import { generatedReportCopy } from '../../generatedReports/text';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { setupConversationArtifactSchema } from '../../storage/conversationArtifactSchema';
import { currentCanonicalEvidenceOwner } from '../../storage/canonicalEvidenceOwner';
import { isCurrentLocalRecordRepository } from '../../storage/secureDatabase';
import { appContentLayoutOwner } from '../../navigation/appContentLayoutPolicy';
import { createNavigationController } from '../../navigation/navigationController';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import type { AppRootTab } from '../../navigation/rootTabs';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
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

jest.mock('../../storage/canonicalEvidenceOwner');
jest.mock('../../storage/secureDatabase', () => ({
  isCurrentLocalRecordRepository: jest.fn(),
}));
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
  'retained',
  'mixed group',
  'invalid period',
  'policy before body',
  'native denied',
] as const)(
  'Recently saved uses only the exact pre-policy Visit group after real tab return: %s',
  async mode => {
    const f = await visitHealthFixture();
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const nav = createNavigationController<AppNavigationRoute>('root');
    const props = { ...recentRouteProps(), recordings: [] };
    const confirmation = jest.fn(async () => mode !== 'native denied');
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
    let release = () => {};
    const aperture = new Promise<void>(resolve => {
      release = resolve;
    });
    let markEntered = () => {};
    const entered = new Promise<void>(resolve => {
      markEntered = resolve;
    });
    try {
      await f.save();
      const periodQuestion = (await f.records.list('visit_question')).find(
        question => question.appointmentId === f.prepared.appointment.id,
      );
      expect(periodQuestion?.healthContextSources).toHaveLength(1);
      if (!periodQuestion) throw new Error('Missing synthetic question');
      const oldQuestion = { ...periodQuestion };
      delete oldQuestion.healthContextSources;
      await f.records.put('visit_question', oldQuestion);
      if (mode === 'mixed group')
        await f.records.put('visit_question', {
          ...periodQuestion,
          id: 'synthetic-sibling-with-period',
          position: 2,
        });
      if (mode === 'invalid period')
        await f.database.execute(
          `UPDATE visit_questions SET payload_json=json_set(payload_json,'$.healthContextSources',json('[]'))
           WHERE id=?`,
          [periodQuestion.id],
        );
      // Canonical runtime installs the conversation wipe generation before offering this protected page.
      await f.database.transaction(setupConversationArtifactSchema);
      await f.database.execute(
        'DROP TRIGGER IF EXISTS visit_period_policy_deleted',
      );
      await f.database.execute('DROP TABLE visit_period_policy');
      const policyPresent = async () =>
        (
          await f.database.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='visit_period_policy'",
          )
        ).rows.length;
      expect(await policyPresent()).toBe(0);
      const data = {
        repository: createLocalHealthEvidenceRepository(f.database),
        readHealthContext: f.read,
        isCurrentDatabase: () => true,
      } as AiFeatureLocalData;
      const reader = createGeneratedReportReader(
        f.database,
        { data: async () => data, records: async () => f.records },
        db => db === f.database,
      );
      jest.mocked(currentCanonicalEvidenceOwner).mockReturnValue(f.database);
      jest
        .mocked(isCurrentLocalRecordRepository)
        .mockImplementation(records => records === f.records);
      jest
        .mocked(bindLocalProtectedDataGeneration)
        .mockReturnValue(confirmation);
      jest
        .mocked(conversationExecutionNative)
        .mockReturnValue(recentTestExecution);
      jest.mocked(openGeneratedReportReader).mockImplementation(async () => {
        markEntered();
        if (mode === 'policy before body') await aperture;
        return reader;
      });
      let pageCurrent = true;
      const load = jest
        .mocked(loadRecentMaterial)
        .mockImplementation((before, options) =>
          readProtectedRecentMaterialPage(
            { database: f.database, isCurrent: () => pageCurrent },
            before,
            options!,
          ),
        );
      await render(<Routes />);
      await act(async () => selectTab?.('records'));
      const id = 'records-recent-source-visit:' + f.prepared.appointment.id;
      await screen.findByTestId(id);
      await act(async () => selectTab?.('settings'));
      await act(async () => selectTab?.('records'));
      const retained = await screen.findByTestId(id);
      expect(load).toHaveBeenCalledTimes(1);
      await fireEvent.press(retained);
      if (mode === 'retained') {
        expect(await screen.findByText(f.question.questionText)).toBeVisible();
        expect(nav.getSnapshot().currentRoute.name).toBe(
          'generated-report-detail',
        );
        await fireEvent.press(screen.getByTestId('navigation-back'));
        expect(await screen.findByTestId(id)).toBe(retained);
        pageCurrent = false;
        await fireEvent.press(retained);
        expect(await screen.findByText(f.question.questionText)).toBeVisible();
        expect(confirmation).toHaveBeenCalled();
        expect(await policyPresent()).toBe(0);
      } else if (mode === 'policy before body') {
        expect(nav.getSnapshot().currentRoute.name).toBe(
          'generated-report-detail',
        );
        await entered;
        await f.database.execute(
          'CREATE TABLE visit_period_policy (question_id TEXT NOT NULL, revision TEXT NOT NULL, status TEXT NOT NULL, PRIMARY KEY(question_id,revision))',
        );
        await act(async () => release());
        expect(
          await screen.findByText(generatedReportCopy.unavailable),
        ).toBeVisible();
        expect(screen.queryByText(f.question.questionText)).toBeNull();
      } else {
        expect(nav.getSnapshot().currentRoute.name).toBe('root');
        expect(jest.mocked(openGeneratedReportReader)).not.toHaveBeenCalled();
        expect(screen.queryByText(f.question.questionText)).toBeNull();
        expect(await policyPresent()).toBe(0);
      }
    } finally {
      release();
      await cleanup();
      AppState.currentState = phase;
      jest.mocked(currentCanonicalEvidenceOwner).mockReset();
      jest.mocked(isCurrentLocalRecordRepository).mockReset();
      jest.mocked(bindLocalProtectedDataGeneration).mockReset();
      jest.mocked(conversationExecutionNative).mockReset();
      jest.mocked(openGeneratedReportReader).mockReset();
      jest.mocked(loadRecentMaterial).mockReset();
      f.close();
    }
  },
);
