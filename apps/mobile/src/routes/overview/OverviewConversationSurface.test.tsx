import { render, screen } from '@testing-library/react-native';
import { Dimensions, View as MockView } from 'react-native';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import { styles as conversationStyles } from '../../ragConversation/ConversationScreen.styles';
import { OverviewConversationSurface } from './OverviewConversationSurface';

jest.mock('../../assistantAppearance/FloatingAssistantSurface', () => ({
  FloatingAssistantSurface: ({
    children,
    reply,
  }: {
    children: React.ReactNode;
    reply?: React.ReactNode;
  }) => (
    <MockView testID="profile-frame">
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

const originalWindow = Dimensions.get('window');
beforeEach(() =>
  Dimensions.set({ window: { ...originalWindow, fontScale: 1 } }),
);
afterEach(() => Dimensions.set({ window: originalWindow }));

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
  expect(bubble).toHaveStyle(conversationStyles.assistantBody);
  expect(reply).toHaveStyle(conversationStyles.messageText);
  expect(tail).toHaveStyle({
    alignSelf: 'center',
    borderBottomColor: conversationStyles.assistantBody.backgroundColor,
    borderBottomWidth: 8,
  });
  expect(tail.props.accessibilityElementsHidden).toBe(true);
  expect(scroll).toContainElement(screen.getByTestId('updated-report'));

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
    expect(screen.getByTestId('overview-composer')).toBe(mountedComposer);
  }
});
