import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react-native';
import * as protection from '../../encounterReview/localEncounterProtection';
import { Alert, AppState, Dimensions } from 'react-native';
import { installReportAppState } from '../testSupport/generatedReportPublicSourceFixture';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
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
} from '../overview/overviewDailyArtifactTestFixture';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from '../overview/useOverviewDailyReportArtifact';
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
jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

function Mounted(props: OverviewDailyReportOwner) {
  return useOverviewDailyReportArtifact(props) ?? null;
}

test.each([
  ['healthy', 320],
  ['healthy', 768],
  ['missing', 320],
  ['malformed', 768],
] as const)(
  'one committed Daily revision with %s optional dates preserves its body and categories across all three routes at %i pt',
  async (occurrence, width) => {
    const viewport = {
      window: Dimensions.get('window'),
      screen: Dimensions.get('screen'),
    };
    const size = { ...viewport.window, width };
    Dimensions.set({ window: size, screen: size });
    const fixture = await dailyArtifactFixture();
    const phase = AppState.currentState;
    const move = installReportAppState();
    jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
    AppState.currentState = 'active';
    jest
      .mocked(conversationExecutionNative)
      .mockReturnValue(recentTestExecution);
    const protectedDatabase = guardedNativeDatabase(fixture.database);
    const unexpectedSourceRead = jest
      .fn<Promise<never>, []>()
      .mockRejectedValue(new Error('Unexpected source read'));
    const notice = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    jest
      .spyOn(protection, 'bindLocalProtectedDataGeneration')
      .mockReturnValue(async () => true);
    const records = async () => fixture.repository;
    const dependencies = { data: unexpectedSourceRead, records };
    let live = true;
    const reader = createGeneratedReportReader(
      protectedDatabase,
      dependencies,
      database => live && database === protectedDatabase,
    );
    jest.mocked(openGeneratedReportReader).mockResolvedValue(reader);
    jest
      .mocked(loadRecentMaterial)
      .mockImplementation(async (before, options) =>
        readProtectedRecentMaterialPage(
          { database: protectedDatabase, isCurrent: () => live },
          before,
          options!,
        ),
      );
    const expectBody = async (testID: string) => {
      const region = within(await screen.findByTestId(testID));
      expect(
        await region.findByText('기록된 심박수 측정값은 72 회/분이에요.'),
      ).toBeVisible();
      expect(
        await region.findByRole('header', { name: '기록 출처' }),
      ).toBeVisible();
      expect(region.getByText('건강 측정')).toBeVisible();
      if (occurrence === 'healthy') {
        expect(region.getByText('1. 1.')).toBeVisible();
      } else {
        expect(region.queryByText('1. 1.')).toBeNull();
      }
    };
    const openOverviewSource = jest.spyOn(
      fixture.services,
      'dailyReportSources',
    );
    try {
      let overview = await render(
        <Mounted active store={fixture.store} services={fixture.services} />,
      );
      await fireEvent.press(
        await screen.findByTestId('overview-artifact-daily-report-create'),
      );
      if (occurrence !== 'healthy') {
        await overview.unmount();
        const path = '$.context.sourceSnapshot.records[0].occurrence';
        await fixture.database.execute(
          `UPDATE symptom_summary_runs SET result_json =
          ${occurrence === 'missing' ? 'json_remove(result_json, ?)' : 'json_set(result_json, ?, NULL)'}
          WHERE id = 'synthetic-run'`,
          [path],
        );
        overview = await render(
          <Mounted active store={fixture.store} services={fixture.services} />,
        );
      }
      await fireEvent.press(
        await screen.findByTestId('overview-artifact-daily-report-details'),
      );
      await expectBody('overview-daily-report-reading-column');
      const saved = (await reader.list()).find(
        row => row.kind === 'daily_report',
      );
      expect(saved).toMatchObject({ id: 'synthetic-run', origin: 'summary' });
      if (!saved) throw new Error('No committed standalone Daily row.');
      await overview.unmount();
      for (const origin of ['recent', 'catalog'] as const) {
        live = true;
        jest.mocked(openGeneratedReportReader).mockResolvedValue(reader);
        jest.mocked(loadRecentMaterial).mockClear();
        const nav = await renderRecordsRouteTest();
        if (origin === 'recent' && occurrence !== 'healthy') {
          // Historical display does not confer a new certified Recent row.
          await waitFor(() => {
            expect(loadRecentMaterial).toHaveBeenCalled();
            expect(
              screen.queryByTestId('records-recent-sources-loading'),
            ).toBeNull();
          });
          expect(
            screen.queryByTestId('records-recent-source-' + saved.key),
          ).toBeNull();
          expect(nav.getSnapshot().currentRoute.name).toBe('root');
          await cleanup();
          continue;
        }
        if (origin === 'catalog')
          await fireEvent.press(
            screen.getByTestId('records-open-generated-reports'),
          );
        const prefix =
          origin === 'catalog' ? 'generated-report-' : 'records-recent-source-';
        await fireEvent.press(await screen.findByTestId(prefix + saved.key));
        expect(nav.getSnapshot().currentRoute.name).toBe(
          'generated-report-detail',
        );
        await expectBody('generated-report-detail');
        const first = nav.getSnapshot();
        await fireEvent.press(screen.getByTestId('navigation-back'));
        await move('background');
        await move('active');
        const original = await screen.findByTestId(prefix + saved.key);
        expect(original.props.accessibilityRole).toBe('button');
        await fireEvent.press(original);
        await expectBody('generated-report-detail');
        expect(nav.getSnapshot().routes).toHaveLength(first.routes.length);
        expect(nav.getSnapshot().currentRoute.key).not.toBe(
          first.currentRoute.key,
        );
        expect(
          screen.queryByTestId('generated-report-source-citation-0'),
        ).toBeNull();
        expect(
          screen.queryByTestId('overview-daily-report-regenerate'),
        ).toBeNull();
        if (occurrence === 'healthy') {
          await fireEvent.press(screen.getByTestId('navigation-back'));
          live = false;
          notice.mockClear();
          await fireEvent.press(await screen.findByTestId(prefix + saved.key));
          expect(notice).toHaveBeenCalledTimes(1);
          const fresh = createGeneratedReportReader(
            protectedDatabase,
            dependencies,
            db => db === protectedDatabase,
          );
          const read = jest.spyOn(fresh, 'read');
          jest.mocked(openGeneratedReportReader).mockResolvedValue(fresh);
          await fireEvent.press(screen.getByTestId(prefix + saved.key));
          await expectBody('generated-report-detail');
          expect(read).toHaveBeenCalledTimes(1);
          expect(nav.getSnapshot().routes).toHaveLength(first.routes.length);
          live = true;
        }
        await cleanup();
      }
      if (occurrence === 'healthy') {
        await render(
          <Mounted active store={fixture.store} services={fixture.services} />,
        );
        await fireEvent.press(
          await screen.findByTestId('overview-artifact-daily-report-details'),
        );
        await expectBody('overview-daily-report-reading-column');
        expect(
          (await reader.list()).filter(row => row.kind === 'daily_report'),
        ).toEqual([saved]);
      }
      expect(openOverviewSource).not.toHaveBeenCalled();
      expect(unexpectedSourceRead).not.toHaveBeenCalled();
      expect(fixture.services.sendRagMessage).toHaveBeenCalledTimes(1);
    } finally {
      await cleanup();
      AppState.currentState = phase;
      Dimensions.set(viewport);
      jest.restoreAllMocks();
      fixture.close();
    }
  },
);
