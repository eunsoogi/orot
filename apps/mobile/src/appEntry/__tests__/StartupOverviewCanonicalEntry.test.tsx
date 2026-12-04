import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useContext, useEffect } from 'react';
import { Text } from 'react-native';
import { useAppRuntimeActive } from '../AppRuntimeActivation';
import {
  StartupInitialEntry,
  StartupOverviewCanonicalEntry,
} from '../StartupOverviewCanonicalEntry';
import type { StartupOverviewReportOwner } from '../../routes/overview/StartupOverviewReportPreparation';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

const reportOwner = {} as StartupOverviewReportOwner;
let entry: NonNullable<React.ContextType<typeof StartupInitialEntry>>;
const mounted = jest.fn();
function Scene() {
  const actor = useContext(StartupInitialEntry);
  if (actor) entry = actor;
  useAppRuntimeActive();
  useEffect(() => {
    mounted();
  }, []);
  return <Text testID="scene">retained local scene</Text>;
}

beforeEach(() => jest.clearAllMocks());

test('the first route is visible and reachable while startup entry is still arbitrating', async () => {
  jest.useFakeTimers();
  try {
    await render(
      <StartupOverviewCanonicalEntry reportOwner={reportOwner}>
        <Scene />
      </StartupOverviewCanonicalEntry>,
    );
    // No loading cover, touch block or accessibility hiding.
    expect(screen.getByText('retained local scene')).toBeVisible();
    expect(screen.getByTestId('startup-retained-scene')).not.toHaveProp(
      'pointerEvents',
      'none',
    );
    expect(screen.queryByTestId('startup-surface')).toBeNull();
    // Elapsed time alone never covers the scene with recovery.
    await act(() => jest.advanceTimersByTime(30_000));
    expect(screen.queryByTestId('startup-recovery-surface')).toBeNull();
    expect(screen.getByText('retained local scene')).toBeVisible();
    expect(mounted).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test('a genuine entry failure offers Retry and the scene stays mounted', async () => {
  await render(
    <StartupOverviewCanonicalEntry reportOwner={reportOwner}>
      <Scene />
    </StartupOverviewCanonicalEntry>,
  );
  await act(() => entry.classify('url', 'unavailable'));
  expect(screen.getByTestId('startup-recovery-surface')).toBeVisible();
  await fireEvent.press(screen.getByRole('button'));
  expect(screen.queryByTestId('startup-recovery-surface')).toBeNull();
  expect(screen.getByText('retained local scene')).toBeVisible();
  expect(mounted).toHaveBeenCalledTimes(1);
});
