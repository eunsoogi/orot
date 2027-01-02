import '../../../test-support/mocks/hiddenSymbols';
import type { ReactElement, ReactNode } from 'react';

import { StyleSheet } from 'react-native';
import { render } from '@testing-library/react-native';
import { StartupStoredDataRecoveryScreen } from '../../appEntry/StartupStoredDataRecoveryScreen';
import { VoiceConversationScreen } from '../../voiceConversation/VoiceConversationScreen';

jest.mock('../../navigation/NavigationModal', () => ({
  NavigationModal: ({ children }: { children: ReactNode }) => children,
}));

let mockSafeRight = 0;

// Full-screen surfaces outside the navigation shell see a right sidebar only
// as the physical right safe area.
jest.mock('../../navigation/MeasuredNavigationSurface', () =>
  require('../../../test-support/safeAreaMock').framedSafeAreaMock(
    { width: 466, height: 678 },
    () => ({ top: 0, right: mockSafeRight, left: 0, bottom: 34 }),
    true,
  ),
);

afterEach(() => {
  mockSafeRight = 0;
});

const screens: readonly (readonly [string, string, () => ReactElement])[] = [
  [
    'voice conversation',
    'voice-call-screen',
    () => (
      <VoiceConversationScreen
        visible
        phase="listening"
        status="듣고 있어요"
        onEnd={jest.fn()}
        onMute={jest.fn()}
        onResume={jest.fn()}
        onInterrupt={jest.fn()}
        onFinish={jest.fn()}
      />
    ),
  ],
  [
    'stored-data recovery',
    'startup-stored-data-recovery',
    () => (
      <StartupStoredDataRecoveryScreen
        reason="file-missing"
        code="c"
        onCheckAgain={jest.fn()}
      />
    ),
  ],
];

test.each(screens)(
  'the full-screen %s scroll reaches the physical right edge without moving its content',
  async (_name, scrollID, screen) => {
    mockSafeRight = 84;
    const view = await render(screen());
    const expectEdge = (right: number) => {
      const scroll = view.getByTestId(scrollID);
      expect(view.getByTestId('safe-area-root').props.accessibilityHint).toBe(
        'top,left',
      );
      expect(
        StyleSheet.flatten(scroll.props.contentContainerStyle),
      ).toMatchObject({ paddingRight: right });
      expect(scroll.props.automaticallyAdjustsScrollIndicatorInsets).toBe(
        false,
      );
      expect(scroll.props.scrollIndicatorInsets).toEqual({
        top: 0,
        right: 0,
        bottom: 34,
        left: 0,
      });
      // The original content style, with end clearance, moves to the inner view.
      expect(
        StyleSheet.flatten(
          view.getByTestId('safe-area-scroll-readable-content').props.style,
        ).paddingBottom,
      ).toBeGreaterThan(34);
    };
    expectEdge(84);
    mockSafeRight = 0;
    await view.rerender(screen());
    expectEdge(0);
  },
);
