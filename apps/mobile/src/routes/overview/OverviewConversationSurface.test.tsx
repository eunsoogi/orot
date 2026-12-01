import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  Dimensions,
  Platform,
  UIManager,
  View as MockView,
} from 'react-native';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import { styles as conversationStyles } from '../../ragConversation/ConversationScreen.styles';
import { appColors } from '../../layout/appColors';
import { OverviewConversationSurface } from './OverviewConversationSurface';
jest.mock('../../assistantAppearance/FloatingAssistantSurface', () => ({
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
jest.mock('../../assistantAppearance/FloatingIdentityInset', () => ({
  useFloatingIdentityInset: () => 66,
}));
jest.mock('../../ragConversation/FloatingComposerSurface', () => ({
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
jest.mock('../../navigation/NavigationRouteScrollView', () => ({
  NavigationRouteScrollView: ({ children }: { children: React.ReactNode }) => (
    <MockView testID="overview-scroll">{children}</MockView>
  ),
}));

jest.mock('../../assistantAppearance/AssistantAppearanceProvider', () => ({
  useAssistantAppearance: () => ({ ready: true }),
}));

const originalWindow = Dimensions.get('window');
const originalPlatform = Platform.OS;
const hasManager = jest.fn(() => true);
const registryKey = 'hasViewManagerConfig';
const originalRegistry = Object.getOwnPropertyDescriptor(
  UIManager,
  registryKey,
);
beforeEach(() => {
  Dimensions.set({ window: { ...originalWindow, fontScale: 1 } });
  Platform.OS = 'ios';
  Object.defineProperty(UIManager, registryKey, {
    configurable: true,
    value: hasManager,
  });
});
afterEach(() => {
  Dimensions.set({ window: originalWindow });
  Platform.OS = originalPlatform;
  if (originalRegistry)
    Object.defineProperty(UIManager, registryKey, originalRegistry);
  else Reflect.deleteProperty(UIManager, registryKey);
});

test('the dashboard owns the scroll between profile and persistent composer', async () => {
  const session: ConversationSession = {
    id: 1,
    title: 'Conversation',
    createdAt: '2026-01-01T00:00:00Z',
    draft: '',
    pendingMessage: null,
    busy: false,
    error: '',
    messages: [],
  };
  const composer = <MockView testID="overview-composer" />;
  const { rerender } = await render(
    <OverviewConversationSurface session={session} composer={composer}>
      <MockView testID="daily-report" />
    </OverviewConversationSurface>,
  );
  const scroll = screen.getByTestId('overview-scroll');
  const mountedComposer = screen.getByTestId('overview-composer');
  expect(screen.queryByTestId('overview-assistant-reply')).toBeNull();
  expect(scroll).toContainElement(screen.getByTestId('daily-report'));
  expect(scroll).not.toContainElement(mountedComposer);
  expect(screen.getByTestId('profile-frame')).toContainElement(mountedComposer);
  const reservedHeights = scroll.children.map(child =>
    typeof child === 'string' ? null : child.props.style?.height,
  );
  expect(reservedHeights).toEqual([66, undefined, 104]);

  const initialResponse = {
    callId: 'live-opening',
    text: 'Short current reply',
  };
  const pending = { id: 2, activity: '', content: '', initialResponse };
  await rerender(
    <OverviewConversationSurface
      session={{ ...session, pendingMessage: pending, busy: true }}
      composer={composer}
      mayShowReply
    >
      <MockView testID="updated-report" />
    </OverviewConversationSurface>,
  );
  expect(screen.getByTestId('overview-composer')).toBe(mountedComposer);
  expect(screen.getByTestId('overview-assistant-reply')).toHaveTextContent(
    'Short current reply',
  );
  expect(scroll).not.toContainElement(
    screen.getByTestId('overview-assistant-reply'),
  );
  const bubble = screen.getByTestId('conversation-message-body');
  const reply = screen.getByTestId('overview-assistant-reply');
  const tail = screen.getByTestId('overview-assistant-reply-tail', {
    includeHiddenElements: true,
  });
  expect(screen.getByTestId('overview-assistant-reply-bubble')).toHaveStyle({
    marginTop: 4,
  });
  expect(bubble).toContainElement(reply);
  expect(bubble).toHaveStyle({
    borderRadius: conversationStyles.assistantBody.borderRadius,
    backgroundColor: 'transparent',
    borderColor: 'transparent',
    borderWidth: 1,
  });
  expect(hasManager).toHaveBeenCalledWith('OverviewReplyGlassView');
  const glassOptions = { includeHiddenElements: true };
  const glass = screen.getByTestId(
    'overview-assistant-reply-glass',
    glassOptions,
  );
  expect(
    screen.getByTestId('overview-assistant-reply-bubble'),
  ).toContainElement(glass);
  expect(
    screen.getAllByTestId('overview-assistant-reply-glass', glassOptions),
  ).toHaveLength(1);
  expect(glass).toHaveStyle({
    position: 'absolute',
    top: 0,
    left: 0,
    bottom: 0,
    right: 0,
  });
  expect(glass.props.fallbackFillColor).toEqual(appColors.surface);
  expect(glass.props.fallbackBorderColor).toEqual(appColors.border);
  expect(glass.props.pointerEvents).toBe('none');
  expect(glass.props.accessible).toBe(false);
  expect(glass.props.accessibilityElementsHidden).toBe(true);
  expect(reply).toHaveStyle(conversationStyles.messageText);
  expect(reply.props.numberOfLines).toBeUndefined();
  expect(tail).toHaveStyle({
    alignSelf: 'center',
    width: 16,
    height: 8,
  });
  expect(tail.props.accessibilityElementsHidden).toBe(true);
  expect(tail.children).toEqual([]);
  expect(scroll).toContainElement(screen.getByTestId('updated-report'));

  const error = 'Synthetic scoped error with a longer message '
    .repeat(5)
    .trim();
  await rerender(
    <OverviewConversationSurface
      session={{ ...session, pendingMessage: pending, busy: true, error }}
      composer={composer}
      mayShowReply
    >
      <MockView testID="updated-report" />
    </OverviewConversationSurface>,
  );
  const alert = screen.getByRole('alert');
  expect(alert).toHaveTextContent(error);
  expect(alert.props.numberOfLines).toBeUndefined();
  expect(
    screen.getByTestId('overview-assistant-reply-bubble'),
  ).toContainElement(alert);
  expect(screen.queryByTestId('overview-assistant-reply')).toBeNull();
  expect(scroll).not.toContainElement(alert);

  const profile = screen.getByTestId('profile-frame');
  await fireEvent(profile, 'layout', {
    nativeEvent: { layout: { height: 112 } },
  });
  const overflow = screen.getByTestId('overview-profile-reply-scroll');
  expect(overflow).toHaveStyle({ maxHeight: 100 });
  expect(overflow.props.scrollEnabled).toBe(false);
  expect(overflow.props.pointerEvents).toBe('none');
  expect(overflow).not.toContainElement(
    screen.getByTestId('overview-assistant-reply-glass', glassOptions),
  );
  await fireEvent(overflow, 'contentSizeChange', 200, 210);
  expect(overflow.props.scrollEnabled).toBe(true);
  expect(overflow.props.pointerEvents).toBe('auto');
  expect(screen.getByRole('alert')).toHaveTextContent(error);
  await fireEvent(profile, 'layout', {
    nativeEvent: { layout: { height: 52 } },
  });
  expect(screen.queryByTestId('overview-profile-reply-scroll')).toBeNull();
  expect(scroll).toContainElement(screen.getByRole('alert'));
  expect(
    screen.queryByTestId('overview-assistant-reply-glass', glassOptions),
  ).toBeNull();
  expect(screen.getByTestId('conversation-message-body')).toHaveStyle({
    backgroundColor: appColors.primarySoft,
    borderColor: appColors.primaryText,
  });
  expect(screen.getByRole('alert')).toHaveTextContent(error);
  expect(screen.getByTestId('overview-composer')).toBe(mountedComposer);

  const final = {
    id: 2,
    role: 'assistant' as const,
    content: 'Final reply',
    initialResponse,
  };
  for (const message of [final, { ...final, restoredHistory: true as const }]) {
    await rerender(
      <OverviewConversationSurface
        session={{ ...session, messages: [message] }}
        composer={composer}
        mayShowReply
      >
        <MockView testID="updated-report" />
      </OverviewConversationSurface>,
    );
    expect(screen.queryByTestId('overview-assistant-reply')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByTestId('overview-composer')).toBe(mountedComposer);
  }
});
