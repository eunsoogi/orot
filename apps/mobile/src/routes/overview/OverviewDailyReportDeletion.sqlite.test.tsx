import '../../../test-support/mocks/conversationExecution';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { reportObservation } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import {
  listGeneratedReports,
  listRecentMaterial,
} from '../../generatedReports/catalog';
import { protectedConversationCatalogRemoval } from '../../generatedReports/protectedConversationCatalogRemoval';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  dailyArtifactFixture,
  identity,
} from './testSupport/overviewDailyArtifactTestFixture';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from './useOverviewDailyReportArtifact';

function Mounted(props: OverviewDailyReportOwner) {
  return useOverviewDailyReportArtifact(props) ?? null;
}

test('catalog deletion retires the mounted saved daily report and preserves its health source', async () => {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const currentDate = jest
    .spyOn(today, 'todayIdentity')
    .mockReturnValue(identity);
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end: () => {},
    subscribe: () => () => {},
  });
  const f = await dailyArtifactFixture();
  const view = await render(
    <Mounted active store={f.store} services={f.services} />,
  );
  try {
    const action = screen.getByTestId('overview-artifact-daily-report-create');
    await waitFor(() => expect(action).toBeEnabled());
    await fireEvent.press(action);
    await screen.findByTestId('overview-artifact-daily-report-body');
    const before = await f.repository.get(
      'health_observation',
      reportObservation.id,
    );
    expect(before).not.toBeNull();
    const rows = await listGeneratedReports(f.database, undefined, true);
    const row = rows.find(item => item.kind === 'daily_report');
    if (!row) throw new Error('Missing synthetic daily report');
    expect(
      (await listRecentMaterial(f.database)).map(item => item.id),
    ).toContain(row.id);
    const remove = await protectedConversationCatalogRemoval(
      f.database,
      owner => owner === f.database,
    )(row, new AbortController().signal, () => true);
    await act(async () => {
      expect(await remove?.()).toBe(true);
    });
    expect(
      await f.repository.get('health_observation', reportObservation.id),
    ).toEqual(before);
    expect((await f.reportStorage.lookup(identity)).status).toBe('deleted');
    expect(
      (await listRecentMaterial(f.database)).map(item => item.id),
    ).not.toContain(row.id);
    await screen.findByText('아직 오늘의 일일 요약이 없어요.');
    expect(
      screen.queryByTestId('overview-artifact-daily-report-body'),
    ).toBeNull();
  } finally {
    await view.unmount();
    f.close();
    AppState.currentState = phase;
    currentDate.mockRestore();
  }
});
