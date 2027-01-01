import { act } from '@testing-library/react-native';
import { Dimensions, StyleSheet, View as MockView } from 'react-native';

const mockStyles = StyleSheet.create({ reply: { alignItems: 'center' } });

jest.mock('../../../assistantAppearance/FloatingAssistantSurface', () => ({
  FloatingAssistantSurface: ({
    children,
    reply,
    onReplyViewport,
  }: {
    children: React.ReactNode;
    reply?: React.ReactNode;
    onReplyViewport?: (height: number) => void;
  }) => (
    <MockView
      testID="profile-frame"
      onLayout={event => onReplyViewport?.(event.nativeEvent.layout.height)}
    >
      {children}
      {/* As in the app: the bubble is as wide as its text asks for. */}
      <MockView style={mockStyles.reply}>{reply}</MockView>
    </MockView>
  ),
}));
jest.mock('../../../assistantAppearance/FloatingIdentityInset', () => ({
  useFloatingIdentityInset: () => 66,
}));
jest.mock('../../../ragConversation/FloatingComposerSurface', () => ({
  useFloatingComposerInset: () => 104,
  FloatingComposerSurface: ({
    children,
    composer,
  }: {
    children: React.ReactNode;
    composer: React.ReactNode;
  }) => (
    <MockView>
      {children}
      {composer}
    </MockView>
  ),
}));
jest.mock('../../../navigation/NavigationRouteScrollView', () => ({
  NavigationRouteScrollView: ({ children }: { children: React.ReactNode }) => (
    <MockView testID="overview-scroll">{children}</MockView>
  ),
}));

jest.mock('../../../assistantAppearance/AssistantAppearanceProvider', () => ({
  useAssistantAppearance: () => ({ ready: true }),
}));

const originalWindow = Dimensions.get('window');
beforeEach(() =>
  Dimensions.set({ window: { ...originalWindow, fontScale: 1 } }),
);
afterEach(async () => {
  await act(() => Dimensions.set({ window: originalWindow }));
});
