import type { ReactElement, ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { StyleSheet } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { AppearanceEditor } from '../../assistantAppearance/AppearanceEditor';
import { RecordSyncOnboardingScreen } from '../RecordSyncOnboardingScreen';
import { WelcomeOnboardingScreen } from '../WelcomeOnboardingScreen';

jest.mock('../../assistantAppearance/appearanceStore', () => ({
  appearanceStore: { save: jest.fn() },
}));

let mockSafeRight = 0;

// The overlay sits outside the navigation shell: on a Duo layout the right
// sidebar reaches the first-run steps only as the physical right safe area.
jest.mock('react-native-safe-area-context', () => {
  const React = require('react') as typeof import('react');
  const { View } = require('react-native') as typeof import('react-native');
  return {
    useSafeAreaInsets: () => ({
      top: 0,
      right: mockSafeRight,
      left: 0,
      bottom: 34,
    }),
    useSafeAreaFrame: () => ({ x: 0, y: 0, width: 466, height: 678 }),
    SafeAreaProvider: ({ children }: { children?: ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    SafeAreaView: (props: {
      children?: ReactNode;
      edges?: readonly string[];
      style?: StyleProp<ViewStyle>;
      testID?: string;
    }) =>
      React.createElement(
        View,
        {
          accessibilityHint: props.edges?.join(','),
          style: props.style,
          testID: props.testID,
        },
        props.children,
      ),
  };
});

afterEach(() => {
  mockSafeRight = 0;
});

const steps: readonly (readonly [string, string, () => ReactElement])[] = [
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
        continues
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
  'the %s step draws its indicator at the outer edge and keeps its column across sidebar changes',
  async (_name, scrollID, screen) => {
    mockSafeRight = 84;
    const view = await render(screen());
    const scroll = () => view.getByTestId(scrollID);
    const column = () =>
      StyleSheet.flatten(
        view.getByTestId('safe-area-scroll-readable-content').props.style,
      );
    const expectColumn = (right: number) => {
      // The viewport reaches the physical edge; the sidebar width returns as
      // content padding, so the centered column keeps its width and position.
      expect(view.getByTestId('safe-area-root').props.accessibilityHint).toBe(
        'top,left',
      );
      expect(
        StyleSheet.flatten(scroll().props.contentContainerStyle),
      ).toMatchObject({ flexGrow: 1, paddingRight: right });
      expect(scroll().props.automaticallyAdjustsScrollIndicatorInsets).toBe(
        false,
      );
      expect(scroll().props.scrollIndicatorInsets).toEqual({
        top: 0,
        right: 0,
        bottom: 34,
        left: 0,
      });
      expect(scroll().props.automaticallyAdjustKeyboardInsets).toBe(true);
      expect(scroll().props.keyboardShouldPersistTaps).toBe('handled');
      expect(column()).toMatchObject({
        width: '100%',
        maxWidth: 520,
        alignSelf: 'center',
        paddingBottom: 34 + 24,
      });
    };
    expectColumn(84);

    // Folding or unfolding changes the inset without remounting the step.
    mockSafeRight = 0;
    await view.rerender(screen());
    expectColumn(0);
    mockSafeRight = 84;
    await view.rerender(screen());
    expectColumn(84);
  },
);

test('the Assistant name field stays in the keyboard-adjusted scroll across a size change', async () => {
  mockSafeRight = 84;
  const editor = () => (
    <AppearanceEditor onSave={jest.fn()} presentation="screen" />
  );
  const view = await render(editor());
  const name = () => view.getByPlaceholderText('어떤 이름으로 부를까요?');
  await fireEvent.changeText(name(), '테스트');
  mockSafeRight = 0;
  await view.rerender(editor());
  // The same mounted field keeps its text inside the scroll that adjusts
  // native keyboard insets, so focusing it still scrolls above the keyboard.
  expect(name().props.value).toBe('테스트');
  const scroll = view.getByTestId('assistant-appearance-scroll');
  expect(scroll.props.automaticallyAdjustKeyboardInsets).toBe(true);
  expect(
    view.getByTestId('safe-area-scroll-readable-content'),
  ).toContainElement(name());
});
