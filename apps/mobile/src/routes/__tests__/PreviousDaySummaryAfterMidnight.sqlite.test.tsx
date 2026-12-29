import '../../generatedReports/testSupport/mockReportReader';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import '../testSupport/mockEmptyRecordings';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { createDailyReportIdentity } from '@orot/domain';
import * as protection from '../../encounterReview/localEncounterProtection';
import { readProtectedRecentMaterialPage } from '../../generatedReports/certifiedRecentMaterialPage';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../../generatedReports/readers';
import { loadRecentMaterial } from '../../generatedReports/recentMaterialReader';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  dailyCard,
  dailyCreate,
  dailyDayChangeFixture,
} from '../overview/testSupport/dailyDayChangeFixture';
import { reportObservation } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { recentTestExecution } from '../testSupport/recentRecordsRouteTestSupport';
import { renderRecordsRouteTest } from '../testSupport/renderRecordsRouteTest';

jest.mock('../../generatedReports/recentMaterialReader', () => ({
  loadRecentMaterial: jest.fn(),
}));

const body = '기록된 심박수 측정값은 72 회/분이에요.';

test('after midnight the card leaves the summary of the day before to Records', async () => {
  const f = await dailyDayChangeFixture({
    zone: 'UTC',
    day: '2035-01-01',
    now: '2035-01-01T23:59:00.000Z',
  });
  try {
    await f.repository.put('health_observation', reportObservation);
    const seed = f.services.dailyReport.start(
      createDailyReportIdentity('2035-01-01', 'UTC'),
      { kind: 'reuse_or_generate' },
    );
    if (seed.status !== 'started') throw new Error('Missing synthetic seed');
    await seed.result;
    await f.open();
    expect(await screen.findByTestId(`${dailyCard}-body`)).toBeVisible();

    f.setClock('2035-01-02T00:00:00.000Z');
    await f.repaint();
    await screen.findByText(
      '오늘 기록이 아직 없어요. 기록이 생기면 분석할 수 있어요.',
    );
    expect(screen.queryByTestId(`${dailyCard}-body`)).toBeNull();
    expect(screen.queryByText(body)).toBeNull();
    expect(screen.getByTestId(dailyCreate)).toBeDisabled();
    await f.closeCard();

    jest
      .mocked(conversationExecutionNative)
      .mockReturnValue(recentTestExecution);
    jest
      .spyOn(protection, 'bindLocalProtectedDataGeneration')
      .mockReturnValue(async () => true);
    const reader = createGeneratedReportReader(
      f.database,
      {
        data: async () => {
          throw new Error('Unexpected source read');
        },
        records: async () => f.repository,
      },
      database => database === f.database,
    );
    jest.mocked(openGeneratedReportReader).mockResolvedValue(reader);
    jest
      .mocked(loadRecentMaterial)
      .mockImplementation(async (before, options) =>
        readProtectedRecentMaterialPage(
          { database: f.database, isCurrent: () => true },
          before,
          options!,
        ),
      );
    const saved = (await reader.list()).find(
      row => row.kind === 'daily_report',
    );
    const nav = await renderRecordsRouteTest();
    await act(async () => {
      await fireEvent.press(
        await screen.findByTestId(`records-recent-source-${saved!.key}`),
      );
    });
    await waitFor(() =>
      expect(nav.getSnapshot().currentRoute.name).toBe(
        'generated-report-detail',
      ),
    );
    const detail = within(await screen.findByTestId('generated-report-detail'));
    expect(await detail.findByText(body)).toBeVisible();
  } finally {
    await cleanup();
    await f.close();
    jest.restoreAllMocks();
  }
});
