import '../../../test-support/mocks/safeArea';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useContext, useEffect } from 'react';
import { Text } from 'react-native';
import { useAppRuntimeActive } from '../AppRuntimeActivation';
import {
  StartupInitialEntry,
  StartupOverviewCanonicalEntry,
} from '../StartupOverviewCanonicalEntry';
import { t } from '../../i18n';
import type { StartupOverviewReportOwner } from '../../routes/overview/StartupOverviewReportPreparation';

jest.mock('../ColdOverviewMountMarker', () => {
  const { createElement } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    ColdOverviewMountMarker: () =>
      createElement(View, { testID: 'synthetic-startup-mount-marker' }),
  };
});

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

test('a silent arbitration ends the splash without recovery or remounting the scene', async () => {
  jest.useFakeTimers();
  try {
    await render(
      <StartupOverviewCanonicalEntry reportOwner={reportOwner}>
        <Scene />
      </StartupOverviewCanonicalEntry>,
    );
    // The first-display splash covers the mounted route while arbitrating.
    expect(screen.getByTestId('startup-surface')).toBeVisible();
    expect(screen.queryByTestId('synthetic-startup-mount-marker')).toBeNull();
    expect(
      screen.getByTestId('startup-retained-scene', {
        includeHiddenElements: true,
      }),
    ).toHaveProp('pointerEvents', 'none');
    // Elapsed time only lifts the splash; it never covers the scene with recovery.
    await act(() => jest.advanceTimersByTime(30_000));
    expect(screen.queryByTestId('startup-surface')).toBeNull();
    expect(screen.getByTestId('synthetic-startup-mount-marker')).toBeTruthy();
    expect(screen.queryByTestId('startup-recovery-surface')).toBeNull();
    expect(screen.getByText('retained local scene')).toBeVisible();
    expect(screen.getByTestId('startup-retained-scene')).not.toHaveProp(
      'pointerEvents',
      'none',
    );
    expect(mounted).toHaveBeenCalledTimes(1);
    // A lane that reports unavailable after the scene was shown (a later
    // lifecycle wake) never covers it with a recovery notice.
    await act(() => entry.classify('reminders', 'unavailable'));
    expect(screen.queryByTestId('startup-recovery-surface')).toBeNull();
    expect(screen.getByText('retained local scene')).toBeVisible();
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
  const scene = screen.getByTestId('startup-retained-scene', {
    includeHiddenElements: true,
  });
  await act(() => entry.classify('url', 'unavailable'));
  expect(screen.getByTestId('startup-recovery-surface')).toBeVisible();
  expect(screen.queryByTestId('synthetic-startup-mount-marker')).toBeNull();
  // The notice names the startup, not the assistant settings, which loaded.
  expect(screen.getByRole('alert')).toHaveTextContent(
    t('appEntry.startupUnavailable'),
  );
  expect(screen.queryByText(t('assistantAppearance.loadError'))).toBeNull();
  // Recovery replaces the splash rather than stacking on it.
  expect(screen.queryByTestId('startup-surface')).toBeNull();
  // VoiceOver reads only the failure notice; the scene stays mounted.
  expect(
    screen.getByTestId('startup-retained-scene', {
      includeHiddenElements: true,
    }),
  ).toBe(scene);
  expect(screen.queryByText('retained local scene')).toBeNull();
  expect(scene).toHaveProp('accessibilityElementsHidden', true);
  expect(scene).toHaveProp('importantForAccessibility', 'no-hide-descendants');
  await fireEvent.press(screen.getByRole('button'));
  expect(screen.queryByTestId('startup-recovery-surface')).toBeNull();
  // Retry returns to the first-display splash over the same mounted scene.
  expect(screen.getByTestId('startup-surface')).toBeVisible();
  expect(scene).toHaveProp('accessibilityElementsHidden', true);
  expect(mounted).toHaveBeenCalledTimes(1);
});

test('only the canonical ordinary route enrolls the initial mount marker; explicit navigation retires it', async () => {
  await render(
    <StartupOverviewCanonicalEntry reportOwner={reportOwner}>
      <Scene />
    </StartupOverviewCanonicalEntry>,
  );
  expect(screen.queryByTestId('synthetic-startup-mount-marker')).toBeNull();
  await act(() => {
    entry.classify('url', 'settled');
    entry.classify('reply', 'settled');
    entry.classify('reminders', 'settled');
  });
  expect(screen.getByTestId('synthetic-startup-mount-marker')).toBeTruthy();
  await act(() => entry.explicit());
  expect(screen.queryByTestId('synthetic-startup-mount-marker')).toBeNull();
});
