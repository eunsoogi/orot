import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, NativeModules } from 'react-native';
import { t } from '../../i18n';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { OverviewWorkoutHeartRateCard } from './OverviewWorkoutHeartRateCard';
import { setup } from './testSupport/overviewWorkoutCardHarness';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

const mutation = 'UPDATE health_observations SET ingested_at = ingested_at';

/** Run `enter(n)` synchronously when the n-th pre-native reproof starts. */
function onReproof(enter: (sequence: number) => void) {
  const previous = NativeModules.OrotProviderDiagnostics;
  let sequence = 0;
  NativeModules.OrotProviderDiagnostics = {
    enabled: true,
    report: (_feature: string, stage: string, outcome: string) => {
      if (stage === 'shared_reproof' && outcome === 'started')
        enter(++sequence);
    },
  };
  return () => {
    NativeModules.OrotProviderDiagnostics = previous;
  };
}

test.each(['unchanged', 'changed', 'retimed', 'locked'] as const)(
  'replaces two cancelled predispatch epochs but never dispatches a changed workout cohort: %s',
  async outcome => {
    const lane = await setup();
    const appState = AppState.currentState;
    AppState.currentState = 'active';
    const owner = await jest.mocked(openLocalAgentMemoryDatabase)();
    const writes: Promise<unknown>[] = [];
    const restore = onReproof(sequence => {
      if (sequence === 1) writes.push(owner.execute(mutation));
      if (sequence !== 2) return;
      // A lock notification is not a source change.
      if (outcome === 'locked') lane.revoke();
      const end = lane.second.endedAt;
      writes.push(
        outcome === 'changed'
          ? owner.execute('DELETE FROM health_observations WHERE id = ?', [
              lane.second.id,
            ])
          : outcome === 'retimed' && end
            ? // Same workout ID, edited end time.
              lane.repository.put('health_observation', {
                ...lane.second,
                endedAt: new Date(Date.parse(end) + 1000).toISOString(),
              })
            : owner.execute(mutation),
      );
    });
    try {
      const ui = await render(
        <OverviewWorkoutHeartRateCard
          active
          selectionEpoch={1}
          width={undefined}
        />,
      );
      try {
        const result = () =>
          screen.getByTestId('overview-workout-heart-rate-result');
        await act(async () => {
          await Promise.all(writes);
        });
        // Both predispatch epochs were superseded by a real write.
        await waitFor(() => expect(writes).toHaveLength(2));
        await waitFor(() =>
          expect(result()).toHaveTextContent(
            outcome === 'changed' || outcome === 'retimed'
              ? t('healthRecords.workoutHeartRate.periodUnavailable')
              : '120 BPM',
          ),
        );
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(
          outcome === 'changed' || outcome === 'retimed' ? 0 : 1,
        );
        expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      } finally {
        await Promise.all(writes);
        await ui.unmount();
      }
    } finally {
      restore();
      AppState.currentState = appState;
      lane.close();
    }
  },
);

test.each(['settles', 'locks'] as const)(
  'retains its initial owner when another guarded writer enters during pre-native reproof: %s',
  async outcome => {
    const lane = await setup();
    const appState = AppState.currentState;
    AppState.currentState = 'active';
    // Another guarded writer enters at each pre-native reproof.
    let entering: ReturnType<typeof lane.holdStartupWriter> | undefined;
    const restore = onReproof(sequence => {
      if (sequence > 2) return;
      entering = lane.holdStartupWriter();
      if (sequence === 2 && outcome === 'locks') lane.revoke();
    });
    let writer = await lane.holdStartupWriter();
    try {
      const ui = await render(
        <OverviewWorkoutHeartRateCard
          active
          selectionEpoch={1}
          width={undefined}
        />,
      );
      try {
        const result = () =>
          screen.getByTestId('overview-workout-heart-rate-result');
        for (let round = 0; round < 2; round++) {
          await act(async () => {
            await writer.release();
          });
          await waitFor(() => expect(entering).toBeDefined());
          writer = await entering!;
          entering = undefined;
          expect(lane.queryWorkoutPeriodHeartRate).not.toHaveBeenCalled();
          expect(result()).toHaveTextContent(t('healthRecords.loading'));
        }
        await act(async () => {
          await writer.release();
        });
        // A lock notification keeps the same owner: both settle the read.
        await waitFor(() => expect(result()).toHaveTextContent('120 BPM'));
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      } finally {
        await ui.unmount();
      }
    } finally {
      restore();
      await writer.release();
      AppState.currentState = appState;
      lane.close();
    }
  },
);
