import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/ownedMemoryDatabase';
import { act, screen } from '@testing-library/react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  resultFor,
  setup,
} from '../../routes/overview/testSupport/overviewWorkoutCardHarness';
import { bindRecordsObservationImportOwner } from '../recordsObservationCommits';
import {
  bindFixtureRecordsRepository,
  commitFixtureRecordsWorkoutWake,
  commitRecordsSamples,
} from '../testSupport/recordsObservedCommitFixture';
import { openWorkoutFilter } from '../testSupport/workoutMonthChartPanelFixture';

test('only the current workout owner can admit an in-window source mutation; native linked deletion is still authoritative', async () => {
  const lane = await setup();
  const rival = openSqliteTestDatabase(':memory:');
  await runMigrations(rival.database);
  const other = createRecordRepository(rival.database);
  bindRecordsObservationImportOwner(other, rival.database, () => true);
  await bindFixtureRecordsRepository(lane.repository);
  const query = lane.queryWorkoutPeriodHeartRate;
  query.mockImplementation(async request => resultFor(request));
  const view = await openWorkoutFilter();
  try {
    expect(await screen.findByLabelText(/120 BPM/)).toBeVisible();
    const at = new Date(Date.now() - 3_600_000).toISOString();
    const outside = new Date(Date.now() - 45 * 86_400_000).toISOString();
    await act(() =>
      commitRecordsSamples(other, 'heartRate', [{ id: 'other-owner', at }]),
    );
    await act(() =>
      commitRecordsSamples(lane.repository, 'heartRate', [
        { id: 'outside', at: outside },
      ]),
    );
    await act(() =>
      commitRecordsSamples(lane.repository, 'restingHeartRate', [
        { id: 'unrelated-category', at },
      ]),
    );
    await act(() =>
      commitRecordsSamples(
        other,
        'heartRate',
        [],
        new Set(['unmirrored-other']),
      ),
    );
    expect(query).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(/120 BPM/)).toBeVisible();

    query.mockImplementationOnce(async request => ({
      ...resultFor(request),
      mean: 125,
    }));
    await act(() =>
      commitFixtureRecordsWorkoutWake(lane.repository, 'workouts'),
    );
    expect(await screen.findByLabelText(/125 BPM/)).toBeVisible();
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1]?.[0].workouts).toHaveLength(
      query.mock.calls[0]![0].workouts.length + 1,
    );

    await act(() => lane.transition('background'));
    expect(screen.getByLabelText(/125 BPM/)).toBeVisible();
    await act(() =>
      commitRecordsSamples(
        lane.repository,
        'heartRate',
        [],
        new Set(['unmirrored-native-only']),
      ),
    );
    expect(screen.queryByLabelText(/125 BPM/)).toBeNull();
    expect(query).toHaveBeenCalledTimes(2);
  } finally {
    await view.unmount();
    rival.close();
    await lane.close();
  }
});
