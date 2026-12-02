import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { useEffect } from 'react';
import { Text } from 'react-native';
import { useAppRuntimeActive } from '../AppRuntimeActivation';
import { StartupOverviewRevealFrame } from '../StartupOverviewRevealFrame';
import {
  useStartupOverviewGroupReceipt,
  useStartupOverviewSelectionReceipt,
} from '../StartupOverviewViewReceipts';
import type { StartupOverviewFrame } from '../startupOverviewSettlement';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

const selected: StartupOverviewFrame['selection'] = {
  state: 'resolved',
  expects: new Set(['workoutHeart']),
};

const mounted = jest.fn();
const activated = jest.fn();
function Scene({ workout }: { workout: boolean }) {
  const active = useAppRuntimeActive();
  useEffect(() => {
    mounted();
  }, []);
  useEffect(() => {
    if (active) activated();
  }, [active]);
  useStartupOverviewSelectionReceipt(selected);
  useStartupOverviewGroupReceipt('nextVisit', 'verified-empty');
  useStartupOverviewGroupReceipt('savedVisitQuestions', 'verified-empty');
  useStartupOverviewGroupReceipt('dailySummary', 'verified-empty');
  useStartupOverviewGroupReceipt('ordinary', 'ready');
  useStartupOverviewGroupReceipt('workoutHeart', workout ? 'ready' : undefined);
  return <Text>retained local scene</Text>;
}

beforeEach(() => jest.clearAllMocks());

test('only the accepted first-route frame releases the floor, runtime and accessibility exactly once', async () => {
  const scene = (
    entry: 'arbitrating' | 'overview',
    floor: boolean,
    workout: boolean,
  ) => (
    <StartupOverviewRevealFrame
      entry={entry}
      holdingMinimum={floor}
      onRetry={jest.fn()}
    >
      <Scene workout={workout} />
    </StartupOverviewRevealFrame>
  );
  const view = await render(scene('arbitrating', true, false));
  expect(screen.getByTestId('startup-surface')).toBeVisible();
  expect(screen.queryByText('retained local scene')).toBeNull();
  expect(
    screen.getByTestId('startup-retained-scene', {
      includeHiddenElements: true,
    }),
  ).toHaveProp('pointerEvents', 'none');
  expect(mounted).toHaveBeenCalledTimes(1);
  expect(activated).not.toHaveBeenCalled();
  await view.rerender(scene('overview', false, false));
  expect(screen.getByTestId('startup-surface')).toBeVisible();
  expect(activated).not.toHaveBeenCalled();
  await view.rerender(scene('overview', false, true));
  await waitFor(() =>
    expect(screen.getByText('retained local scene')).toBeVisible(),
  );
  expect(screen.queryByTestId('startup-surface')).toBeNull();
  expect(mounted).toHaveBeenCalledTimes(1);
  expect(activated).toHaveBeenCalledTimes(1);
});

test('explicit initial destination bypasses Overview, and genuine failure offers accessible retry', async () => {
  const retry = jest.fn();
  const scene = (
    entry: 'arbitrating' | 'explicit' | 'failed',
    floor: boolean,
  ) => (
    <StartupOverviewRevealFrame
      entry={entry}
      holdingMinimum={floor}
      onRetry={retry}
    >
      <Scene workout={false} />
    </StartupOverviewRevealFrame>
  );
  const view = await render(scene('failed', false));
  expect(screen.getByTestId('startup-recovery-surface')).toBeVisible();
  await fireEvent.press(screen.getByRole('button'));
  expect(retry).toHaveBeenCalledTimes(1);
  expect(activated).not.toHaveBeenCalled();
  await view.rerender(scene('explicit', true));
  expect(screen.getByTestId('startup-surface')).toBeVisible();
  await view.rerender(scene('explicit', false));
  expect(screen.getByText('retained local scene')).toBeVisible();
  expect(activated).toHaveBeenCalledTimes(1);
  expect(mounted).toHaveBeenCalledTimes(1);
});

test('silence only offers recovery, never selects or opens the retained scene', async () => {
  jest.useFakeTimers();
  try {
    await render(
      <StartupOverviewRevealFrame
        entry="arbitrating"
        holdingMinimum={false}
        onRetry={jest.fn()}
      >
        <Scene workout />
      </StartupOverviewRevealFrame>,
    );
    await act(() => jest.advanceTimersByTime(30_000));
    expect(screen.getByTestId('startup-recovery-surface')).toBeVisible();
    expect(screen.queryByText('retained local scene')).toBeNull();
    expect(activated).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});
