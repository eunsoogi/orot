import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { render, screen } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { StartupOverviewViewReceipts } from '../../appEntry/StartupOverviewViewReceipts';
import { OverviewNextVisitCard } from '../OverviewNextVisitCard';
import { saveOverviewWidgetSelection } from './metricSelection';
import { readSelectedOverviewProjection } from './selectedOverviewSnapshot';
import { useOverviewMetrics } from './useOverviewMetrics';
import { OverviewMetrics } from './OverviewMetrics';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import { OverviewHealthPatternLauncher } from './OverviewHealthPatternLauncher';
import { OverviewPossibilityArtifact } from './OverviewPossibilityArtifact';

jest.mock('./useOverviewMetrics');
jest.mock('@react-navigation/native', () =>
  require('../../../test-support/navigationMock').navigationMock(
    jest.fn(() => false),
    true,
  ),
);

test('committed stock presenters report only exact sampled selection and visible outcomes', async () => {
  await withMigratedDatabase(async ({ database }) => {
    await ensureHealthContextGeneration(database);
    const now = new Date('2035-01-13T12:00:00.000Z');
    const repository = createRecordRepository(database);
    await saveOverviewWidgetSelection(
      repository,
      ['heartRate', 'possibilities'],
      () => now.toISOString(),
    );
    const persisted = await readSelectedOverviewProjection(database, now);
    const metricState = {
      selection: persisted.selection,
      widgets: persisted.widgets,
      metrics: persisted.chart.metrics,
      quantityTruncated: persisted.chart.quantityTruncated,
      workoutRead: { status: 'reading' as const },
      retry: jest.fn(),
      save: jest.fn(),
    };
    jest.mocked(useOverviewMetrics).mockReturnValue({
      ...metricState,
      state: 'loading',
    });
    const created = jest.fn();
    const record = jest.fn(() => retired);
    const retired = jest.fn();
    const selection = jest.fn(() => retired);
    const scope = { record, selection };
    const draw = (settled: boolean) => (
      <StartupOverviewViewReceipts.Provider value={scope}>
        <OverviewNextVisitCard
          appointment={null}
          appointmentState={settled ? 'ready' : 'loading'}
          onOpenSchedule={jest.fn()}
        />
        <OverviewArtifactWidget
          intent="visit-questions"
          state={{ status: 'empty' }}
          onCreate={created}
        />
        <OverviewMetrics
          dailyReportTemplate={
            <OverviewArtifactWidget
              intent="daily-report"
              state={{ status: settled ? 'error' : 'loading' }}
              onCreate={created}
            />
          }
          healthSummaryWidget={
            <OverviewHealthPatternLauncher onOpen={jest.fn()} />
          }
          diseasePossibilityWidget={
            <OverviewPossibilityArtifact
              artifact={{
                state: settled ? 'empty' : 'loading',
                canCreate: false,
                create: created,
              }}
            />
          }
        />
      </StartupOverviewViewReceipts.Provider>
    );
    const scene = await render(draw(false));
    expect(selection).toHaveBeenLastCalledWith({ state: 'pending' });
    expect(record).toHaveBeenCalledWith('nextVisit', undefined);
    expect(record).toHaveBeenCalledWith('ordinary', undefined);
    expect(record).toHaveBeenCalledWith('dailySummary', undefined);
    expect(record).not.toHaveBeenCalledWith('healthSummary', expect.anything());
    jest.mocked(useOverviewMetrics).mockReturnValue({
      ...metricState,
      state: 'ready',
      // An ordinary result must not impersonate a completed workout query.
    });
    await scene.rerender(draw(true));
    expect(selection).toHaveBeenLastCalledWith({
      state: 'resolved',
      expects: new Set(['workoutHeart', 'possibility']),
    });
    expect(record).toHaveBeenCalledWith('nextVisit', 'verified-empty');
    expect(record).toHaveBeenCalledWith('ordinary', 'verified-empty');
    expect(record).toHaveBeenCalledWith('dailySummary', 'unavailable');
    expect(record).toHaveBeenCalledWith('possibility', undefined);
    expect(record).not.toHaveBeenCalledWith('possibility', 'verified-empty');
    expect(record).toHaveBeenCalledWith('workoutHeart', undefined);
    expect(record).not.toHaveBeenCalledWith(
      'savedVisitQuestions',
      expect.anything(),
    );
    // At a Glance starts no Health Record Summary read, so its old slot
    // (now Health Pattern Finder) holds no startup group.
    expect(record).not.toHaveBeenCalledWith('healthSummary', expect.anything());
    expect(screen.getByTestId('overview-summary-widget-slot')).toBeVisible();
    expect(screen.getByTestId('overview-disease-widget-slot')).toBeVisible();
    expect(created).not.toHaveBeenCalled();
    expect(retired).toHaveBeenCalled();
  });
});
