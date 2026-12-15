import { Dimensions, View as MockView } from 'react-native';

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
      {reply}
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
afterEach(() => Dimensions.set({ window: originalWindow }));
