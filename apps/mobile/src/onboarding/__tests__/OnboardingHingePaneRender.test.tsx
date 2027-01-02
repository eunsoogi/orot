import '../../../test-support/mocks/hiddenSymbols';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AccessibilityInfo, StyleSheet } from 'react-native';
import { appearanceStore } from '../../assistantAppearance/appearanceStore';
import { t } from '../../i18n';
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
// A phone-like device inset, so a hinge edge that drops it shows up.
jest.mock('../../navigation/MeasuredNavigationSurface', () => {
  const React = require('react') as typeof import('react');
  const { View } = require('react-native') as typeof import('react-native');
  return {
    useOptionalMeasuredInsets:
      require('../../../test-support/safeAreaMock').optionalFixtureInsets({
        top: 47,
        right: 0,
        left: 0,
        bottom: 34,
      }),
    MeasuredWindowLayout:
      require('../../../test-support/safeAreaMock').fixtureWindowOwner(
        () => ({ top: 47, right: 0, left: 0, bottom: 34 }),
        () => ({ x: 0, y: 0, width: 720, height: 1114 }),
      ),
    useMeasuredSurfaceInsets: () => ({
      top: 47,
      right: 0,
      left: 0,
      bottom: 34,
    }),
    useMeasuredSurfaceFrame: () => ({ x: 0, y: 0, width: 720, height: 1114 }),
    MeasuredLocalLayout: ({ children }: { children?: ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    MeasuredSurfaceContent: ({
      children,
      edges,
    }: {
      children?: ReactNode;
      edges?: readonly string[];
    }) =>
      React.createElement(
        View,
        { nativeID: edges?.join(','), testID: 'safe-area-root' },
        children,
      ),
  };
});

beforeEach(() => {
  resetOnboardingPort();
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
  jest
    .mocked(AccessibilityInfo.addEventListener)
    .mockReturnValue({ remove: jest.fn() });
  jest.mocked(appearanceStore.load).mockResolvedValue(null);
});

const margins = { top: 0, right: 0, bottom: 0, left: 0 };
const single: NavigationGeometryPayload = {
  windowBounds: { x: 0, y: 0, width: 720, height: 1114 },
  // Even safe insets leave even panes the same room.
  safeAreaInsets: { ...margins, top: 34, bottom: 34 },
  reservedRegionsSupported: true,
  reservedRegions: [],
};
const fold = (frame: {
  x: number;
  y: number;
  width: number;
  height: number;
}) => ({
  ...single,
  hasHinge: true,
  reservedRegions: [
    { id: 'hinge', kind: 'division' as const, frame, margins, isActive: true },
  ],
});
// Even panes keep the top one; a 60pt top pane gives way to the bottom one.
const topPane = fold({ x: 0, y: 540, width: 720, height: 34 });
const bottomPane = fold({ x: 0, y: 60, width: 720, height: 34 });
const sideBySide: NavigationGeometryPayload = {
  ...fold({ x: 540, y: 0, width: 34, height: 720 }),
  windowBounds: { x: 0, y: 0, width: 1114, height: 720 },
};

async function renderOnboarding() {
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
  const sensor = within(screen.getByTestId('first-run-onboarding')).getByTestId(
    'navigation-window-geometry-sensor',
  );
  return (payload: NavigationGeometryPayload) =>
    fireEvent(sensor, 'geometryChange', { nativeEvent: payload });
}

function stepLayout() {
  const pane = screen.getByTestId('first-run-onboarding-pane');
  const scroll = within(pane).getByTestId('onboarding-welcome-scroll');
  return {
    pane: StyleSheet.flatten(pane.props.style),
    edges: within(pane).getByTestId('safe-area-root').props.nativeID,
    endGap: StyleSheet.flatten(
      within(pane).getByTestId('safe-area-scroll-readable-content').props.style,
    ).paddingBottom as number,
    indicatorBottom: scroll.props.scrollIndicatorInsets.bottom,
  };
}

test('the bottom pane renders with no top inset at the hinge', async () => {
  const setPosture = await renderOnboarding();
  await setPosture(single);
  const full = stepLayout();
  expect(full.edges).toBe('top,left');

  await setPosture(bottomPane);
  expect(stepLayout()).toEqual({
    pane: { flex: 0, marginTop: 94, height: 1020 },
    // The hinge edge takes no top inset; the device bottom keeps its own.
    edges: 'left',
    endGap: full.endGap,
    indicatorBottom: 34,
  });
});

test('the top pane takes no home-indicator inset at the hinge', async () => {
  const setPosture = await renderOnboarding();
  await setPosture(single);
  const full = stepLayout();

  await setPosture(topPane);
  expect(stepLayout()).toEqual({
    pane: { flex: 0, marginTop: 0, height: 540 },
    edges: 'top,left',
    endGap: full.endGap - 34,
    indicatorBottom: 0,
  });
});

test('a posture change keeps the typed name and the same scroll view', async () => {
  const setPosture = await renderOnboarding();
  await fireEvent.press(screen.getByRole('button', { name: '시작하기' }));
  const scroll = screen.getByTestId('assistant-appearance-scroll');
  await fireEvent.changeText(
    screen.getByPlaceholderText(t('assistantAppearance.namePlaceholder')),
    '오롯이',
  );

  for (const posture of [topPane, single, bottomPane, sideBySide, topPane]) {
    await setPosture(posture);
    // A remount would reset the name and replace the scroll's native view.
    expect(screen.getByTestId('assistant-appearance-scroll')).toBe(scroll);
    expect(
      screen.getByPlaceholderText(t('assistantAppearance.namePlaceholder'))
        .props.value,
    ).toBe('오롯이');
  }
});
