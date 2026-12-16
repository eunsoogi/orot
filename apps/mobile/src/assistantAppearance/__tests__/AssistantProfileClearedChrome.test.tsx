import '../../../test-support/mocks/focusedRoute';
import { render, screen } from '@testing-library/react-native';
import { StyleSheet, View } from 'react-native';
import { FloatingSettingsInsetContext } from '../../layout/floatingSettingsInset';
import {
  NavigationContentFrameContext,
  resolveNavigationContentFrame,
} from '../../navigation/navigationContentFrame';
import { createNavigationGeometrySnapshot } from '../../navigation/navigationGeometry';
import { resolveNavigationRootLayout } from '../../navigation/navigationRootLayout';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import { FloatingAssistantSurface } from '../FloatingAssistantSurface';

jest.mock('../AssistantAppearanceProvider', () => ({
  useAssistantAppearance: () => ({
    ready: true,
    value: { avatar: 'neutral' },
    edit: jest.fn(),
  }),
}));

const session = {
  id: 1,
  title: '합성 대화',
  createdAt: '2035-01-01T00:00:00Z',
  draft: '',
  busy: false,
  error: '',
  messages: [],
  pendingMessage: null,
} satisfies ConversationSession;

test.each([
  { inset: 112, clearBelow: 60, lift: 0, cap: 96, top: 8 },
  { inset: 112.5, clearBelow: 60, lift: 0, cap: 280, top: 60 },
  { inset: 112.5, clearBelow: 60, lift: -20, cap: 280, top: 60 },
  { inset: 112.5, clearBelow: 60, lift: 12, cap: 280, top: 72 },
  { inset: 150, clearBelow: 0, lift: 0, cap: 280, top: 8 },
])(
  'reserves the actual intrinsic width without double-counting the shell at inset $inset / lift $lift',
  async ({ inset, clearBelow, lift, cap, top }) => {
    const geometry = createNavigationGeometrySnapshot({
      windowBounds: { x: 0, y: 0, width: 320, height: 680 },
      safeAreaInsets: { top: 0, left: 0, right: 0, bottom: 0 },
      reservedRegionsSupported: true,
      reservedRegions: [],
    });
    await render(
      <NavigationContentFrameContext.Provider
        value={resolveNavigationContentFrame(
          geometry,
          resolveNavigationRootLayout(geometry),
        )}
      >
        <FloatingSettingsInsetContext.Provider value={{ inset, clearBelow }}>
          <FloatingAssistantSurface session={session} profileVisualLift={lift}>
            <View />
          </FloatingAssistantSurface>
        </FloatingSettingsInsetContext.Provider>
      </NavigationContentFrameContext.Provider>,
    );
    const art = screen.getByTestId('assistant-profile-artwork');
    const target = screen.getByTestId('assistant-floating-identity');
    const frame = screen.getByTestId('assistant-floating-profile-frame');
    const artwork = StyleSheet.flatten(art.props.style).width;
    const targetPadding = StyleSheet.flatten(
      target.props.style,
    ).paddingHorizontal;
    expect(artwork + 2 * targetPadding).toBe(96);
    expect(target).not.toHaveStyle({ transform: [{ translateY: -lift }] });
    if (lift > 0)
      expect(art).toHaveStyle({ transform: [{ translateY: -lift }] });
    else expect(StyleSheet.flatten(art.props.style).transform).toBeUndefined();
    expect(screen.getByTestId('assistant-profile-content-column')).toHaveStyle({
      maxWidth: cap,
    });
    expect(frame).toHaveStyle({ paddingTop: top, paddingHorizontal: 16 });
  },
);
