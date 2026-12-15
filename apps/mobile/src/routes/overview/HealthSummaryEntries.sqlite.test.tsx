import { recentRouteProps } from '../testSupport/recentRecordsRouteTestSupport';
import { installProtection } from './testSupport/overviewPossibilityFixture';
import { appSpacing } from '../../layout/appSpacing';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import * as readers from '../../generatedReports/readers';
import { AppState, Dimensions, StyleSheet } from 'react-native';
import App from '../../../App';
import { createAppointmentStore } from '../../../test-helpers/appointmentStore';
import { overviewAppHealthSummaryFixture } from './overviewHealthSummaryFixture';
import { legacySummaryDependencies } from './testSupport/overviewHealthSummaryArchiveFixtures';
import * as recent from '../../generatedReports/recentMaterialReader';
import { readProtectedRecentMaterialPage } from '../../generatedReports/certifiedRecentMaterialPage';
import {
  openLocalAgentMemoryDatabase,
  isCurrentLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';

jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();
jest.mock('@op-engineering/op-sqlite', () => ({
  IOS_LIBRARY_PATH: 'synthetic',
  isSQLCipher: () => true,
  open: jest.fn(),
}));
jest.mock('../../backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../agent/execution/useInferenceConsent', () => ({
  useInferenceConsent: () => ({
    consent: require('../../aiFeatures/integration/featureServiceFixtures')
      .consent,
    disclosureSheet: null,
  }),
}));
jest.mock('../../storage/secureDatabase', () => ({
  ...jest.requireActual('../../storage/secureDatabase'),
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));

jest.mock('../../encounterReview/localEncounterProtection', () => ({
  ...jest.requireActual('../../encounterReview/localEncounterProtection'),
  bindLocalProtectedDataGeneration: jest.fn(() => async () => true),
}));
test.each([320, 768])(
  'explicit legacy summary and both archive entries share one saved report at %i',
  async width => {
    const original = Dimensions.get('window');
    const phase = AppState.currentState;
    const f = await overviewAppHealthSummaryFixture();
    try {
      Dimensions.set({ window: { ...original, width } });
      AppState.currentState = 'active';
      installProtection(true);
      const body = f.saved.analysis.hypotheses[0]!.summary;
      const owner = guardedNativeDatabase(f.database);
      jest
        .spyOn(recent, 'loadRecentMaterial')
        .mockImplementation((before, options) =>
          readProtectedRecentMaterialPage(
            { database: owner, isCurrent: () => true },
            before,
            options!,
          ),
        );
      jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(owner);
      jest
        .mocked(isCurrentLocalAgentMemoryDatabase)
        .mockImplementation(candidate => candidate === owner);
      jest.spyOn(readers, 'openGeneratedReportReader').mockResolvedValue(
        readers.createGeneratedReportReader(
          owner,
          {
            data: f.dependencies.loadLocalData!,
            records: async () => f.repository,
          },
          candidate => candidate === owner,
        ),
      );
      const appointments = createAppointmentStore();
      await render(
        <App
          documentImportService={recentRouteProps().documentImportService}
          loadAppointments={async () => appointments.repository}
          loadRecordings={async () => []}
          aiFeatureServiceDependencies={legacySummaryDependencies(
            f.dependencies,
          )}
        />,
      );
      await fireEvent.press(
        await screen.findByTestId('overview-open-analysis-health-summary'),
      );
      const create = await screen.findByTestId(
        'overview-artifact-health-summary-create',
      );
      await waitFor(() => expect(create).toBeEnabled());
      await fireEvent.press(create);
      expect(await screen.findByTestId('health-summary-card')).toBeVisible();
      const [saved] = await f.storage.list();
      const id = saved!.id;
      const back = () => fireEvent.press(screen.getByTestId('navigation-back'));
      const check = async (testID: string) => {
        const root = () => screen.getByTestId(testID);
        await waitFor(() =>
          expect(within(root()).getByText(body)).toBeVisible(),
        );
        expect(
          within(root()).getByRole('header', { name: '건강 기록 요약' }),
        ).toBeVisible();
        expect(root().props.accessibilityElementsHidden).toBe(false);
        return StyleSheet.flatten(root().props.style);
      };
      const overview = 'overview-analysis-health-summary';
      const expected = await check(overview);
      expect(
        screen.getByTestId('overview-artifact-health-summary-create'),
      ).toBeEnabled();
      const source = async (button: string) => {
        const pill = await screen.findByTestId(button);
        expect(pill.props.accessibilityRole).toBe('button');
        expect(pill).toBeVisible();
        expect(pill).toBeEnabled();
        await fireEvent.press(pill);
        expect(
          await screen.findByTestId('ai-feature-source-content'),
        ).toBeVisible();
        await back();
      };
      await source('overview-artifact-health-summary-section-0-citation-0');
      expect(await check(overview)).toEqual(expected);
      await back();
      await fireEvent.press(screen.getByTestId('navigation-tab-records'));
      const layouts = [];
      for (const prefix of ['records-recent-source-', 'generated-report-']) {
        if (prefix === 'generated-report-')
          await fireEvent.press(
            screen.getByTestId('records-open-generated-reports'),
          );
        const row = await screen.findByTestId(prefix + 'summary:' + id);
        expect(row.props.accessibilityRole).toBe('button');
        await fireEvent.press(row);
        const detail = 'generated-material-detail';
        const layout = await check(detail);
        layouts.push(layout);
        await source('generated-report-source-citation-0');
        expect(await check(detail)).toEqual(layout);
        await back();
        expect(
          await screen.findByTestId(prefix + 'summary:' + id),
        ).toBeVisible();
      }
      expect(layouts).toEqual([expected, expected]);
      expect(expected).toMatchObject({
        paddingVertical: appSpacing.sm,
        gap: appSpacing.sm,
      });
      expect(expected.paddingTop).toBeUndefined();
      expect(expected.paddingBottom).toBeUndefined();

      expect(f.synthesize).toHaveBeenCalledTimes(1);
      expect(await f.storage.list()).toEqual([saved]);
    } finally {
      await cleanup();
      jest.restoreAllMocks();
      Dimensions.set({ window: original });
      AppState.currentState = phase;
      f.close();
    }
  },
);
