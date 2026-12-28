import '../../generatedReports/testSupport/mockReportReader';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import '../testSupport/mockEmptyRecordings';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { DailyReportCitationControl } from '../../aiFeatures/integration/DailyReportCitationControl';
import * as protection from '../../encounterReview/localEncounterProtection';
import * as canonical from '../../storage/canonicalEvidenceOwner';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { readSavedDailyDetail } from '../../generatedReports/readSavedDailyDetail';
import { verifyDailyRecordsSourceHandoff } from '../testSupport/dailyRecordsSourceHandoffTest';
import { createSummaryArtifactDiscovery } from '../../aiFeatures/integration/summaryArtifactDiscovery';
import { createSymptomSummaryStorage } from '../../storage/symptomSummaryStorage';
import { readProtectedRecentMaterialPage } from '../../generatedReports/certifiedRecentMaterialPage';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../../generatedReports/readers';
import { loadRecentMaterial } from '../../generatedReports/recentMaterialReader';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import {
  dailyArtifactFixture,
  identity,
} from '../overview/testSupport/overviewDailyArtifactTestFixture';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from '../overview/useOverviewDailyReportArtifact';
import { installReportAppState } from '../testSupport/generatedReportPublicSourceFixture';
import { recentTestExecution } from '../testSupport/recentRecordsRouteTestSupport';
import { renderRecordsRouteTest } from '../testSupport/renderRecordsRouteTest';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';

jest.mock('../../generatedReports/recentMaterialReader', () => ({
  loadRecentMaterial: jest.fn(),
}));

function Mounted(props: OverviewDailyReportOwner) {
  return useOverviewDailyReportArtifact(props) ?? null;
}

function captureSourcePress(testID: string): () => void {
  let button = screen.getByTestId(testID).unstable_fiber;
  while (button && button.type !== DailyReportCitationControl)
    button = button.return;
  const press = button?.memoizedProps?.onPress as (() => void) | undefined;
  if (!press) throw Error('The shared citation action did not mount.');
  return press;
}

test.each(['recent', 'catalog'] as const)(
  'the current saved Daily source opens in the real %s Records route only after a live protected gesture',
  async origin => {
    const fixture = await dailyArtifactFixture();
    const phase = AppState.currentState;
    const move = installReportAppState();
    jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
    AppState.currentState = 'active';
    jest
      .mocked(conversationExecutionNative)
      .mockReturnValue(recentTestExecution);
    const database = guardedNativeDatabase(fixture.database);
    let live = true;
    let unlocked = true;
    let nativeGeneration = 0;
    jest
      .spyOn(canonical, 'currentCanonicalEvidenceOwner')
      .mockImplementation(() => (live ? database : undefined));
    jest
      .spyOn(protection, 'bindLocalProtectedDataGeneration')
      .mockImplementation(() => {
        let captured: number | undefined;
        return async current => {
          if (
            !unlocked ||
            current?.() === false ||
            (captured !== undefined && captured !== nativeGeneration)
          )
            return false;
          captured = nativeGeneration;
          return true;
        };
      });
    const data: AiFeatureLocalData = {
      ...fixture.data,
      isCurrentDatabase: () => live,
      summaryArtifactDiscovery: async registry =>
        createSummaryArtifactDiscovery({
          database,
          storage: createSymptomSummaryStorage(database),
          data,
          registry,
        }),
    };
    const loadData = jest.fn(async () => data);
    const reader = createGeneratedReportReader(
      database,
      { data: loadData, records: async () => fixture.repository },
      candidate => live && candidate === database,
    );
    jest.mocked(openGeneratedReportReader).mockResolvedValue(reader);
    jest
      .mocked(loadRecentMaterial)
      .mockImplementation(async (before, options) =>
        readProtectedRecentMaterialPage(
          { database, isCurrent: () => live },
          before,
          options!,
        ),
      );
    try {
      const overview = await render(
        <Mounted active store={fixture.store} services={fixture.services} />,
      );
      await fireEvent.press(
        await screen.findByTestId('overview-artifact-daily-report-create'),
      );
      await fireEvent.press(
        await screen.findByTestId('overview-artifact-daily-report-details'),
      );
      expect(
        await within(
          await screen.findByTestId('overview-daily-report-reading-column'),
        ).findByText('기록된 심박수 측정값은 72 회/분이에요.'),
      ).toBeVisible();
      const saved = (await reader.list()).find(
        row => row.kind === 'daily_report',
      );
      expect(saved?.id).toBe('synthetic-run');
      if (!saved) throw new Error('Expected the committed Daily report.');
      const unbound = await readSavedDailyDetail(
        database,
        { ...saved },
        () => true,
        false,
        () => true,
      );
      expect(unbound?.dailyReport).toBeDefined();
      expect(unbound?.savedDailySource).toBeUndefined();
      await overview.unmount();

      const nav = await renderRecordsRouteTest();
      if (origin === 'catalog')
        await fireEvent.press(
          screen.getByTestId('records-open-generated-reports'),
        );
      const prefix =
        origin === 'catalog' ? 'generated-report-' : 'records-recent-source-';
      await fireEvent.press(await screen.findByTestId(prefix + saved.key));
      const detail = await screen.findByTestId('generated-report-detail');
      expect(
        within(detail).getByText('기록된 심박수 측정값은 72 회/분이에요.'),
      ).toBeVisible();
      const launcher = await screen.findByTestId(
        'generated-report-source-sources',
      );
      expect(launcher).toBeVisible();
      expect(loadData).not.toHaveBeenCalled();

      // An old callback and a refused protected generation must not read or navigate.
      const stale = captureSourcePress('generated-report-source-sources');
      await move('background');
      await move('active');
      await act(async () => {
        stale();
      });
      expect(loadData).not.toHaveBeenCalled();
      unlocked = false;
      await fireEvent.press(
        await screen.findByTestId('generated-report-source-sources'),
      );
      expect(loadData).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.getByRole('alert')).toBeVisible());
      expect(nav.getSnapshot().currentRoute.name).toBe(
        'generated-report-detail',
      );
      unlocked = true;

      await fireEvent.press(
        await screen.findByTestId('generated-report-source-sources'),
      );
      await fireEvent.press(
        await screen.findByTestId(
          'generated-report-source-individual-member-0',
        ),
      );
      await waitFor(() =>
        expect(nav.getSnapshot().currentRoute.name).toBe(
          'generated-report-source',
        ),
      );
      const original = await screen.findByTestId('ai-feature-source-detail');
      expect(
        (await within(original).findAllByText(/72/)).length,
      ).toBeGreaterThan(0);
      await fireEvent.press(screen.getByTestId('navigation-back'));
      expect(nav.getSnapshot().currentRoute.name).toBe(
        'generated-report-detail',
      );
      expect(
        await within(
          await screen.findByTestId('generated-report-detail'),
        ).findByText('기록된 심박수 측정값은 72 회/분이에요.'),
      ).toBeVisible();
      expect(fixture.services.sendRagMessage).toHaveBeenCalledTimes(1);

      await verifyDailyRecordsSourceHandoff({
        database,
        reader,
        ownerCurrent: () => live,
        sourceReadCount: () => loadData.mock.calls.length,
        move,
        nav,
        rotateProtection: () => {
          unlocked = false;
          nativeGeneration++;
          unlocked = true;
        },
      });

      const next = captureSourcePress(
        'generated-report-source-individual-member-0',
      );
      const calls = loadData.mock.calls.length;
      live = false;
      await act(async () => {
        next();
      });
      expect(loadData).toHaveBeenCalledTimes(calls);
      expect(nav.getSnapshot().currentRoute.name).toBe(
        'generated-report-detail',
      );
    } finally {
      await cleanup();
      AppState.currentState = phase;
      jest.restoreAllMocks();
      fixture.close();
    }
  },
);
