import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AccessibilityInfo, StyleSheet } from 'react-native';
import { AppText } from '../../layout/AppText';
import type { NavigationGeometryPayload } from '../../navigation/navigationGeometry';
import { FirstRunOnboarding } from '../FirstRunOnboarding';
import {
  mockOnboardingPort,
  resetOnboardingPort,
} from '../testSupport/onboardingPortMock';

jest.mock('../../assistantAppearance/appearanceStore', () => ({
  appearanceStore: { load: jest.fn(), save: jest.fn(), clear: jest.fn() },
}));
jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock('react-native-safe-area-context', () => {
  const React = require('react') as typeof import('react');
  const { View } = require('react-native') as typeof import('react-native');
  return {
    useSafeAreaInsets: () => ({ top: 0, right: 0, left: 0, bottom: 0 }),
    useSafeAreaFrame: () => ({ x: 0, y: 0, width: 1114, height: 720 }),
    SafeAreaProvider: ({ children }: { children?: ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    SafeAreaView: ({ children }: { children?: ReactNode }) =>
      React.createElement(View, null, children),
  };
});

beforeEach(() => {
  resetOnboardingPort();
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
  jest
    .mocked(AccessibilityInfo.addEventListener)
    .mockReturnValue({ remove: jest.fn() });
});

// Spanned dual screen: two 540pt panes around a 34pt vertical hinge.
const hinge = { x: 540, y: 0, width: 34, height: 720 };
const spanned: NavigationGeometryPayload = {
  windowBounds: { x: 0, y: 0, width: 1114, height: 720 },
  safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 },
  reservedRegionsSupported: true,
  hasHinge: true,
  reservedRegions: [
    {
      id: 'hinge',
      kind: 'division',
      frame: hinge,
      margins: { top: 0, right: 0, bottom: 0, left: 0 },
      isActive: true,
    },
  ],
};

test('the first-run overlay reads its own posture and keeps the column inside one pane', async () => {
  await render(
    <FirstRunOnboarding
      needsAppearance
      onAppearanceSaved={jest.fn()}
      port={mockOnboardingPort}
    >
      <AppText>앱 화면</AppText>
    </FirstRunOnboarding>,
  );
  await screen.findByTestId('onboarding-welcome-scroll');
  const overlay = screen.getByTestId('first-run-onboarding');
  const column = () =>
    StyleSheet.flatten(
      within(overlay).getByTestId('safe-area-scroll-readable-content').props
        .style,
    );
  // No report yet: the centered 520pt column would cross the hinge at x 297.
  expect(column()).toMatchObject({ maxWidth: 520, alignSelf: 'center' });

  // The overlay sits outside the shell, so its own sensor must carry the posture.
  const sensor = within(overlay).getByTestId(
    'navigation-window-geometry-sensor',
  );
  await fireEvent(sensor, 'geometryChange', { nativeEvent: spanned });
  const placed = column();
  expect(placed).toMatchObject({ width: 520, alignSelf: 'flex-start' });
  const start = placed.marginStart as number;
  const end = start + (placed.width as number);
  expect(end <= hinge.x || start >= hinge.x + hinge.width).toBe(true);
});
