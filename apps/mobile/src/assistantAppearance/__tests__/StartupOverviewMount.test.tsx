import '../../../test-support/mocks/focusedRoute';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type { SqlDatabase } from '@orot/storage';
import { AppState, Text } from 'react-native';
import { AssistantAppearanceProvider } from '../AssistantAppearanceProvider';
import { appearanceStore } from '../appearanceStore';
import { useOverviewMetrics } from '../../routes/overview/useOverviewMetrics';
import type { SelectedOverviewSnapshot } from '../../routes/overview/selectedOverviewSnapshot';
import { prepareStartupOverviewProjection } from '../../storage/startupOverviewProjection';
import { readIsolatedOverview } from '../../storage/secureDatabase';

jest.mock('../../storage/startupOverviewProjection', () => ({
  prepareStartupOverviewProjection: jest.fn(),
}));
jest.mock('../../storage/secureDatabase', () => ({
  readIsolatedOverview: jest.fn(),
}));
jest.mock('../../navigation/MeasuredNavigationSurface', () => {
  const { View } = jest.requireActual('react-native');
  return {
    useOptionalMeasuredInsets:
      require('../../../test-support/safeAreaMock').optionalFixtureInsets({
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
      }),
    MeasuredWindowLayout:
      require('../../../test-support/safeAreaMock').fixtureWindowOwner(() => ({
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
      })),
    MeasuredSurfaceContent: View,
    useMeasuredSurfaceInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  };
});

const snapshot = (steps: number): SelectedOverviewSnapshot => ({
  selection: ['steps'],
  chart: {
    quantityTruncated: false,
    metrics: {
      steps: {
        metric: 'steps',
        days: [],
        comparison: null,
        unit: 'count',
        source: 'synthetic',
        measuredAt: null,
        latest: { date: '2026-01-15', value: steps },
        timeZone: 'UTC',
      },
    },
  },
});

function MountedOverview() {
  const { metrics, retry } = useOverviewMetrics();
  return (
    <Text onPress={() => retry()}>
      {metrics.steps?.latest.value ?? 'waiting'}
    </Text>
  );
}

test.each(['completed', 'in flight', 'rejected'] as const)(
  'the first mounted Overview enters without a fixed delay and handles the %s startup read',
  async status => {
    jest.useFakeTimers();
    const previousPhase = AppState.currentState;
    AppState.currentState = 'active';
    const owner: SqlDatabase = { execute: jest.fn(), transaction: jest.fn() };
    jest.mocked(appearanceStore.load).mockImplementation(async capture => {
      capture?.(owner);
      return { avatar: 'neutral', name: null };
    });
    const stock = jest.mocked(readIsolatedOverview);
    stock.mockReset().mockImplementation(async (_, __, publish) => {
      publish(snapshot(1024));
      return 'published';
    });
    let settle!: () => void;
    const hold = new Promise<void>(resolve => {
      settle = resolve;
    });
    const prepare = jest.mocked(prepareStartupOverviewProjection);
    prepare.mockReset().mockImplementation(async () => {
      await hold;
      return {
        snapshot: snapshot(512),
        confirm: async () => status !== 'rejected',
        current: () => true,
      };
    });
    const view = await render(
      <AssistantAppearanceProvider>
        <MountedOverview />
      </AssistantAppearanceProvider>,
    );
    try {
      await waitFor(() => expect(prepare).toHaveBeenCalledTimes(1));
      expect(prepare.mock.calls[0]?.[1]).toBe(owner);
      if (status !== 'in flight') await act(settle);
      expect(screen.queryByTestId('startup-surface')).toBeNull();
      if (status === 'in flight') {
        expect(screen.getByText('waiting')).toBeVisible();
        expect(stock).not.toHaveBeenCalled();
        await act(settle);
      }
      if (status === 'rejected') {
        expect(screen.queryByText('512')).toBeNull();
        expect(screen.getByText('1024')).toBeVisible();
        expect(stock).toHaveBeenCalledTimes(1);
        expect(+stock.mock.calls[0]![0]).toBeGreaterThanOrEqual(
          +prepare.mock.calls[0]![2],
        );
        return;
      }
      expect(screen.getByText('512')).toBeVisible();
      expect(stock).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByText('512'));
      expect(screen.getByText('1024')).toBeVisible();
      expect(prepare).toHaveBeenCalledTimes(1);
      expect(stock).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
      AppState.currentState = previousPhase;
      jest.useRealTimers();
    }
  },
);
