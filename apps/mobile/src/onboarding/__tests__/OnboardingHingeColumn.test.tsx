import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { AppearanceEditor } from '../../assistantAppearance/AppearanceEditor';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import {
  createNavigationGeometrySnapshot,
  type NavigationGeometryPayload,
} from '../../navigation/navigationGeometry';
import { onboardingColumnPlacement } from '../useOnboardingColumn';
import { RecordSyncOnboardingScreen } from '../RecordSyncOnboardingScreen';
import { WelcomeOnboardingScreen } from '../WelcomeOnboardingScreen';

jest.mock('../../assistantAppearance/appearanceStore', () => ({
  appearanceStore: { save: jest.fn() },
}));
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

const noMargins = { top: 0, right: 0, bottom: 0, left: 0 };
// Spanned dual screen: two 540pt panes around a 34pt vertical hinge.
const hinge = { x: 540, y: 0, width: 34, height: 720 };
const single: NavigationGeometryPayload = {
  windowBounds: { x: 0, y: 0, width: 1114, height: 720 },
  safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 },
  reservedRegionsSupported: true,
  reservedRegions: [],
};
const spanned = (
  payload: Partial<NavigationGeometryPayload> = {},
): NavigationGeometryPayload => ({
  ...single,
  hasHinge: true,
  reservedRegions: [
    {
      id: 'hinge',
      kind: 'division',
      frame: hinge,
      margins: noMargins,
      isActive: true,
    },
  ],
  ...payload,
});
const place = (payload: NavigationGeometryPayload, rtl = false) =>
  onboardingColumnPlacement(createNavigationGeometrySnapshot(payload), rtl);

function crossesHinge(start: number, width: number) {
  return start < hinge.x + hinge.width && start + width > hinge.x;
}

test('keeps the centered column before the posture sensor reports', () => {
  expect(onboardingColumnPlacement(null)).toBeNull();
});

test('keeps the centered column on one uninterrupted screen', () => {
  expect(place(single)).toBeNull();
  expect(
    place({ ...single, safeAreaInsets: { ...noMargins, left: 47, right: 47 } }),
  ).toBeNull();
});

test('places the column inside the widest single pane of a spanned posture', () => {
  const left = place(spanned());
  expect(left).toEqual({
    width: 520,
    alignSelf: 'flex-start',
    marginStart: 10,
  });
  expect(crossesHinge(10, 520)).toBe(false);

  // A wider right pane wins; the column is centered inside it.
  const right = place(spanned({ safeAreaInsets: { ...noMargins, left: 120 } }));
  // Lane starts at 120: the left pane keeps 420pt, the right pane 540pt.
  expect(right).toEqual({
    width: 520,
    alignSelf: 'flex-start',
    marginStart: 574 - 120 + 10,
  });
  expect(crossesHinge(120 + 464, 520)).toBe(false);
});

test('narrows the column to a pane under 520pt', () => {
  const narrow = place(
    spanned({
      windowBounds: { x: 0, y: 0, width: 934, height: 720 },
      reservedRegions: [
        {
          id: 'hinge',
          kind: 'division',
          frame: { x: 450, y: 0, width: 34, height: 720 },
          margins: noMargins,
          isActive: true,
        },
      ],
    }),
  );
  expect(narrow).toEqual({
    width: 450,
    alignSelf: 'flex-start',
    marginStart: 0,
  });
});

test('mirrors the leading offset for right-to-left layouts', () => {
  expect(place(spanned(), true)).toEqual({
    width: 520,
    alignSelf: 'flex-start',
    marginStart: 1114 - 10 - 520,
  });
});

const steps: readonly (readonly [string, string, () => ReactNode])[] = [
  [
    'Welcome',
    'onboarding-welcome-scroll',
    () => (
      <WelcomeOnboardingScreen step={1} totalSteps={3} onStart={jest.fn()} />
    ),
  ],
  [
    'Assistant',
    'assistant-appearance-scroll',
    () => (
      <AppearanceEditor
        onSave={jest.fn()}
        presentation="screen"
        step={2}
        totalSteps={3}
      />
    ),
  ],
  [
    'Record Sync',
    'onboarding-sync-scroll',
    () => (
      <RecordSyncOnboardingScreen
        port={{ configure: jest.fn(), writeMark: jest.fn() }}
        features={['bloodPressure', 'sleep']}
        initialSelection={['bloodPressure']}
        step={3}
        totalSteps={3}
        onDone={jest.fn()}
      />
    ),
  ],
];

test.each(steps)(
  'the %s step moves its column off the hinge once the sensor reports a spanned posture',
  async (_name, scrollID, step) => {
    await render(
      <NavigationGeometryProvider>{step()}</NavigationGeometryProvider>,
    );
    const column = () =>
      StyleSheet.flatten(
        screen.getByTestId('safe-area-scroll-readable-content').props.style,
      );
    expect(column()).toMatchObject({
      width: '100%',
      maxWidth: 520,
      alignSelf: 'center',
    });

    expect(screen.getByTestId(scrollID)).toBeTruthy();
    const sensor = screen.getByTestId('navigation-window-geometry-sensor');
    await fireEvent(sensor, 'geometryChange', { nativeEvent: spanned() });
    expect(column()).toMatchObject({
      width: 520,
      alignSelf: 'flex-start',
      marginStart: 10,
    });

    await fireEvent(sensor, 'geometryChange', { nativeEvent: single });
    expect(column()).toMatchObject({
      width: '100%',
      maxWidth: 520,
      alignSelf: 'center',
    });
  },
);
