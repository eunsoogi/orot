import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AccessibilityInfo, StyleSheet } from 'react-native';
import { appearanceStore } from '../../assistantAppearance/appearanceStore';
import { AppText } from '../../layout/AppText';
import {
  createNavigationGeometrySnapshot,
  type NavigationGeometryPayload,
} from '../../navigation/navigationGeometry';
import { FirstRunOnboarding } from '../FirstRunOnboarding';
import {
  mockOnboardingPort,
  resetOnboardingPort,
} from '../testSupport/onboardingPortMock';
import { onboardingPanePlacement } from '../useOnboardingColumn';

jest.mock('../../assistantAppearance/appearanceStore', () => ({
  appearanceStore: { load: jest.fn(), save: jest.fn(), clear: jest.fn() },
}));
jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock('react-native-safe-area-context', () => {
  const React = require('react') as typeof import('react');
  const { View } = require('react-native') as typeof import('react-native');
  return {
    useSafeAreaInsets: () => ({ top: 0, right: 0, left: 0, bottom: 0 }),
    useSafeAreaFrame: () => ({ x: 0, y: 0, width: 720, height: 1114 }),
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

const noMargins = { top: 0, right: 0, bottom: 0, left: 0 };
// Rotated dual screen: a 540pt top pane and a 540pt bottom pane around a 34pt horizontal hinge.
const hinge = { x: 0, y: 540, width: 720, height: 34 };
const single: NavigationGeometryPayload = {
  windowBounds: { x: 0, y: 0, width: 720, height: 1114 },
  safeAreaInsets: noMargins,
  reservedRegionsSupported: true,
  reservedRegions: [],
};
const division = (frame = hinge, isActive = true) => ({
  id: 'hinge',
  kind: 'division' as const,
  frame,
  margins: noMargins,
  isActive,
});
const folded = (
  payload: Partial<NavigationGeometryPayload> = {},
): NavigationGeometryPayload => ({
  ...single,
  hasHinge: true,
  reservedRegions: [division()],
  ...payload,
});
const placement = (payload: NavigationGeometryPayload) =>
  onboardingPanePlacement(createNavigationGeometrySnapshot(payload));
const place = (payload: NavigationGeometryPayload) =>
  placement(payload)?.style ?? null;

function crossesHinge(top: number, height: number) {
  return top < hinge.y + hinge.height && top + height > hinge.y;
}

test('fills the overlay before the sensor reports and on one screen', () => {
  expect(onboardingPanePlacement(null)).toBeNull();
  expect(place(single)).toBeNull();
  expect(
    place({ ...single, safeAreaInsets: { ...noMargins, top: 47, bottom: 34 } }),
  ).toBeNull();
  // A top camera occlusion is not a fold.
  expect(
    place({
      ...single,
      reservedRegions: [
        {
          ...division({ x: 250, y: 0, width: 220, height: 37 }),
          kind: 'occlusion',
        },
      ],
    }),
  ).toBeNull();
  // An inactive hinge and a side-by-side span leave the vertical viewport alone.
  expect(
    place(folded({ reservedRegions: [division(hinge, false)] })),
  ).toBeNull();
  expect(
    place(
      folded({
        windowBounds: { x: 0, y: 0, width: 1114, height: 720 },
        reservedRegions: [division({ x: 540, y: 0, width: 34, height: 720 })],
      }),
    ),
  ).toBeNull();
});

test('ignores an occlusion across the middle and an inset vertical hinge', () => {
  // Off the top edge, only the division kind tells a fold from an occlusion.
  expect(
    place({
      ...single,
      reservedRegions: [
        {
          ...division({ x: 0, y: 520, width: 80, height: 74 }),
          kind: 'occlusion',
        },
      ],
    }),
  ).toBeNull();
  // A side-by-side hinge inset from the top still reaches the bottom edge.
  expect(
    place(
      folded({
        windowBounds: { x: 0, y: 0, width: 1114, height: 720 },
        reservedRegions: [division({ x: 540, y: 20, width: 34, height: 700 })],
      }),
    ),
  ).toBeNull();
});

test('keeps the scroll viewport inside the top pane of a horizontal fold', () => {
  expect(placement(folded())).toEqual({
    style: { flex: 0, marginTop: 0, height: 540 },
    // Only the hinge edge drops the device inset.
    hingeEdges: { top: false, bottom: true },
  });
  expect(crossesHinge(0, 540)).toBe(false);
  // Panes within half a point count as equal, so the top one still wins.
  expect(
    place(folded({ reservedRegions: [division({ ...hinge, height: 33.7 })] })),
  ).toEqual({ flex: 0, marginTop: 0, height: 540 });

  // The top safe edge stays with the step's own safe area; only the hinge edge moves.
  expect(
    place(folded({ safeAreaInsets: { ...noMargins, top: 34, bottom: 34 } })),
  ).toEqual({ flex: 0, marginTop: 0, height: 540 });
  // A deeper status-bar inset alone keeps the top pane, above the keyboard.
  expect(
    placement(
      folded({ safeAreaInsets: { ...noMargins, top: 47, bottom: 34 } }),
    ),
  ).toEqual({
    style: { flex: 0, marginTop: 0, height: 540 },
    hingeEdges: { top: false, bottom: true },
  });
});

test('takes the wider bottom pane when the top pane is narrower', () => {
  const pane = place(
    folded({
      reservedRegions: [
        division(),
        {
          ...division({ x: 0, y: 0, width: 80, height: 540 }),
          id: 'occlusion',
          kind: 'occlusion',
        },
      ],
    }),
  );
  expect(pane).toEqual({ flex: 0, marginTop: 574, height: 540 });
  expect(crossesHinge(574, 540)).toBe(false);
});

test('takes the taller bottom pane when the top pane is short', () => {
  expect(
    placement(
      folded({
        reservedRegions: [division({ x: 0, y: 60, width: 720, height: 34 })],
      }),
    ),
  ).toEqual({
    style: { flex: 0, marginTop: 94, height: 1020 },
    hingeEdges: { top: true, bottom: false },
  });
});

function renderedPane() {
  const view = screen.getByTestId('first-run-onboarding-pane');
  return { view, style: StyleSheet.flatten(view.props.style) };
}

function expectStepInsideTopPane(scrollID: string) {
  const { view, style } = renderedPane();
  expect(style).toEqual({ flex: 0, marginTop: 0, height: 540 });
  expect(crossesHinge(style.marginTop as number, style.height as number)).toBe(
    false,
  );
  // The scroll, and so every row and control it clips, lives inside the pane.
  expect(within(view).getByTestId(scrollID)).toBeTruthy();
  for (const role of ['button', 'radio', 'checkbox', 'header'] as const) {
    expect(within(view).queryAllByRole(role)).toHaveLength(
      screen.queryAllByRole(role).length,
    );
  }
}

test('Welcome, Assistant and Record Sync each scroll inside one pane of a horizontal fold', async () => {
  jest.mocked(appearanceStore.load).mockResolvedValue(null);
  jest
    .mocked(appearanceStore.save)
    .mockResolvedValue({ avatar: 'star', name: null });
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
  // No report yet: the overlay keeps its full height.
  expect(renderedPane().style).toEqual({ flex: 1 });

  const overlay = screen.getByTestId('first-run-onboarding');
  const sensor = within(overlay).getByTestId(
    'navigation-window-geometry-sensor',
  );
  await fireEvent(sensor, 'geometryChange', { nativeEvent: folded() });
  expectStepInsideTopPane('onboarding-welcome-scroll');

  await fireEvent.press(screen.getByRole('button', { name: '시작하기' }));
  expectStepInsideTopPane('assistant-appearance-scroll');

  await fireEvent.press(screen.getByRole('radio', { name: '별' }));
  await fireEvent.press(
    screen.getByRole('button', { name: '설정하고 계속하기' }),
  );
  await screen.findByRole('header', {
    name: '건강 앱 기록을 자동으로 가져올까요?',
  });
  expectStepInsideTopPane('onboarding-sync-scroll');

  // Unfolding to one screen restores the full-height overlay.
  await fireEvent(sensor, 'geometryChange', { nativeEvent: single });
  expect(renderedPane().style).toEqual({ flex: 1 });
});
