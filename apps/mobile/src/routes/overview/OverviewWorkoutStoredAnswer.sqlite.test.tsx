import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/focusedNavigator';
import '../../../test-support/mocks/overviewDatabase';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { queuedTransactions } from '../../../test-support/queuedTransactions';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import * as civilTime from '../../i18n/civilTime';
import { t } from '../../i18n';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import {
  openLocalAgentMemoryDatabase,
  readIsolatedOverview,
} from '../../storage/secureDatabase';
import { OverviewMetrics } from './OverviewMetrics';
import { saveOverviewWidgetSelection } from './metricSelection';
import { settleWorkoutAnswer, workoutAnswerKey } from './overviewWorkoutAnswer';
import { readStoredOverview } from './selectedOverviewSnapshot';
import {
  one,
  resultFor,
  setup,
  workoutObservationAt,
} from './testSupport/overviewWorkoutCardHarness';

const row = () => screen.getByTestId('overview-workout-heart-rate-result');
const loading = t('healthRecords.loading');
const phase = AppState.currentState;

beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  jest.restoreAllMocks();
  AppState.currentState = phase;
});

/** At a Glance over real SQLite; each `start` mounts it anew. */
async function archive() {
  const { database: connection, close } = openSqliteTestDatabase(':memory:');
  const lane = await setup({
    database: queuedTransactions(connection),
    close,
  });
  const database = await openLocalAgentMemoryDatabase();
  await ensureHealthContextGeneration(database);
  const measured = new Date(Date.now() - 1_800_000).toISOString();
  await lane.repository.put('health_observation', {
    ...healthObservation('ordinary', 'heart_rate', measured),
    value: { kind: 'quantity', unit: 'count/min', amount: 72 },
    recordedAt: measured,
    ingestedAt: measured,
  });
  await saveOverviewWidgetSelection(lane.repository, ['heartRate']);
  jest
    .mocked(readIsolatedOverview)
    .mockImplementation(async (now, signal, publish) => {
      const value = await readStoredOverview(database, now);
      if (signal.aborted) return 'discarded';
      publish(value);
      return 'published';
    });
  const stored = () => lane.repository.getSyncCheckpoint(workoutAnswerKey);
  type Answer = Awaited<ReturnType<typeof lane.queryWorkoutPeriodHeartRate>>;
  const start = async () => {
    const held: { release?: () => void } = {};
    const gate = new Promise<void>(resolve => {
      held.release = resolve;
    });
    let answer: ((period: Parameters<typeof resultFor>[0]) => Answer) | Error;
    lane.queryWorkoutPeriodHeartRate.mockImplementation(async period => {
      await gate;
      if (answer instanceof Error) throw answer;
      return answer(period);
    });
    const view = await render(<OverviewMetrics />);
    // The other rows show what is stored; the workout read is still open.
    await waitFor(() => expect(screen.getByText('72 BPM')).toBeVisible());
    return {
      view,
      async answer(next: number | 'empty' | 'none') {
        if (next === 'none') answer = new Error('Synthetic read failure.');
        else if (next === 'empty')
          answer = () => ({ status: 'emptyVisible' as const });
        else answer = period => ({ ...resultFor(period), mean: next });
        await act(async () => held.release?.());
        await act(async () => new Promise(resolve => setTimeout(resolve, 50)));
      },
    };
  };
  /** One finished start whose read answered `value`. */
  const answered = async (value: number | 'empty') => {
    const first = await start();
    await first.answer(value);
    await waitFor(async () => expect(await stored()).not.toBeNull());
    await first.view.unmount();
  };
  return { lane, start, answered, stored };
}

const drawn = () => {
  const { children, accessibilityLabel } = row().props;
  return { children, accessibilityLabel };
};

test('the first frame shows the stored answer, and the same answer changes nothing', async () => {
  const { lane, start, answered, stored } = await archive();
  try {
    await answered(120.4);
    const before = await stored();
    // Only the whole number and what it answers are kept, never a sample.
    expect(Object.keys(JSON.parse(before!.value))).toEqual(['scope', 'bpm']);
    expect(JSON.parse(before!.value).bpm).toBe(120);
    const next = await start();
    const first = drawn();
    expect(first.children).toBe('120 BPM');
    expect(screen.queryByLabelText(loading)).toBeNull();
    await next.answer(120.9);
    expect(drawn()).toEqual(first);
    expect(await stored()).toEqual(before);
    await next.view.unmount();
  } finally {
    await lane.close();
  }
});

test.each([
  [131, '131 BPM', 131],
  ['empty', '– BPM', null],
] as const)(
  'another answer (%s) replaces the shown one and is the next first frame',
  async (answer, text, bpm) => {
    const { lane, start, answered, stored } = await archive();
    try {
      await answered(120);
      const next = await start();
      expect(row()).toHaveTextContent('120 BPM');
      await next.answer(answer);
      expect(row()).toHaveTextContent(text);
      await waitFor(async () =>
        expect(JSON.parse((await stored())!.value).bpm).toBe(bpm),
      );
      await next.view.unmount();
      const last = await start();
      expect(row()).toHaveTextContent(text);
      expect(screen.queryByLabelText(loading)).toBeNull();
      await last.view.unmount();
    } finally {
      await lane.close();
    }
  },
);

test('a read without an answer leaves the shown value on screen and stored', async () => {
  const { lane, start, answered, stored } = await archive();
  try {
    await answered(120);
    const before = await stored();
    for (let count = 0; count < 2; count++) {
      const next = await start();
      expect(row()).toHaveTextContent('120 BPM');
      await next.answer('none');
      expect(row()).toHaveTextContent('120 BPM');
      expect(await stored()).toEqual(before);
      await next.view.unmount();
    }
  } finally {
    await lane.close();
  }
});

test.each([
  'another day',
  'another time zone',
  'a new workout',
  'a changed workout',
  'a deleted workout',
] as const)(
  'a stored answer for %s is not shown and is deleted',
  async change => {
    const { lane, start, answered, stored } = await archive();
    try {
      await answered(120);
      if (change === 'another day') {
        // The period of yesterday's answer started one day earlier.
        const checkpoint = (await stored())!;
        const { scope, bpm } = JSON.parse(checkpoint.value);
        const [from, ...rest] = JSON.parse(scope);
        const earlier = new Date(Date.parse(from) - 86_400_000).toISOString();
        await lane.repository.putSyncCheckpoint({
          ...checkpoint,
          value: JSON.stringify({
            scope: JSON.stringify([earlier, ...rest]),
            bpm,
          }),
        });
      } else if (change === 'another time zone')
        jest
          .spyOn(civilTime, 'deviceTimeZone')
          .mockReturnValue('Pacific/Kiritimati');
      else if (change === 'a deleted workout')
        await lane.repository.delete('health_observation', lane.second.id);
      else
        await lane.repository.put(
          'health_observation',
          workoutObservationAt(
            change === 'a new workout'
              ? '0B7C1B1E-6A55-4E0B-9E1B-2B7B3C1D4E5F'
              : one,
            Date.now() - 5_400_000,
          ),
        );
      const next = await start();
      expect(screen.queryByText('120 BPM')).toBeNull();
      expect(
        screen.getByTestId('overview-widget-skeleton-workoutHeartRate', {
          includeHiddenElements: true,
        }),
      ).toBeTruthy();
      await waitFor(async () => expect(await stored()).toBeNull());
      await next.answer('none');
      expect(screen.queryByText('120 BPM')).toBeNull();
      await next.view.unmount();
    } finally {
      await lane.close();
    }
  },
);

test('deleting all data deletes the stored answer', async () => {
  const { lane, answered, stored } = await archive();
  try {
    await answered(120);
    const { scope, bpm } = JSON.parse((await stored())!.value);
    const late = {
      answer: { scope, bpm },
      workouts: [one.toLowerCase()],
      database: await openLocalAgentMemoryDatabase(),
    };
    await lane.repository.deleteAllLocalData();
    expect(await stored()).toBeNull();
    // An answer of a read from before the deletion does not come back.
    await settleWorkoutAnswer(late.database, late, () => true);
    expect(await stored()).toBeNull();
  } finally {
    await lane.close();
  }
});
