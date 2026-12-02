import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Dimensions, Pressable, View as MockView } from 'react-native';
import { useSyncExternalStore } from 'react';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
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
  expect(bubble).toHaveStyle({
    borderRadius: conversationStyles.assistantBody.borderRadius,
    backgroundColor: appColors.primarySoft,
    borderColor: appColors.primaryText,
    borderWidth: 1,
  });
  expect(reply).toHaveStyle(conversationStyles.messageText);
  expect(reply.props.numberOfLines).toBeUndefined();
  expect(tail).toHaveStyle({
    alignSelf: 'center',
    width: 16,
    height: 8,
  });
  expect(tail.props.accessibilityElementsHidden).toBe(true);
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
  await fireEvent(overflow, 'contentSizeChange', 200, 210);
  expect(overflow.props.scrollEnabled).toBe(true);
  expect(overflow.props.pointerEvents).toBe('auto');
  expect(screen.getByRole('alert')).toHaveTextContent(error);
  await fireEvent(profile, 'layout', {
    nativeEvent: { layout: { height: 52 } },
  });
  expect(screen.queryByTestId('overview-profile-reply-scroll')).toBeNull();
  expect(scroll).toContainElement(screen.getByRole('alert'));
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

test('keeps live plain replies until their own tap without pressing the underlying widget', async () => {
  const store = createConversationSessions();
  const id = store.getSnapshot().activeId;
  const onWidgetPress = jest.fn();
  const send = async (content: string) => {
    store.setDraft(id, 'Synthetic ordinary question');
    await store.send(id, async () => ({
      status: 'answer',
      answer: content,
      citations: [],
    }));
  };
  function Workspace() {
    const session = useSyncExternalStore(store.subscribe, store.getSnapshot)
      .sessions[0]!;
    return (
      <OverviewConversationSurface
        session={session}
        composer={<MockView testID="composer" />}
        mayShowReply
        onDismissFinal={messageId =>
          store.dismissOverviewPlainFinal(session.id, messageId)
        }
      >
        <Pressable testID="underlying-widget" onPress={onWidgetPress} />
      </OverviewConversationSurface>
    );
  }
  const ui = await render(<Workspace />);
  try {
    await act(async () => send('Same ordinary text'));
    const old = store.getSnapshot().sessions[0]!.messages.at(-1)!;
    expect(old.overviewPlainFinal).toBe(true);
    const first = screen.getByRole('button', { name: 'Same ordinary text' });
    expect(first.props.accessibilityHint).toBeTruthy();
    await fireEvent.press(first);
    expect(onWidgetPress).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('button', { name: 'Same ordinary text' }),
    ).toBeNull();
    expect(store.getSnapshot().sessions[0]!.messages.at(-1)).toEqual(old);

    // Repeated text is a new owned reply. Delayed press from the previous identity must not dismiss it.
    await act(async () => send('Same ordinary text'));
    await act(async () => store.dismissOverviewPlainFinal(id, old.id));
    const latest = screen.getByRole('button', { name: 'Same ordinary text' });
    const profile = screen.getByTestId('profile-frame');
    await fireEvent(profile, 'layout', {
      nativeEvent: { layout: { height: 112 } },
    });
    expect(
      screen.getByTestId('overview-profile-reply-scroll').props.pointerEvents,
    ).toBe('auto');
    expect(latest).toHaveProp('accessibilityRole', 'button');
    await fireEvent.press(
      screen.getByRole('button', { name: 'Same ordinary text' }),
    );
    expect(onWidgetPress).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('underlying-widget'));
    expect(onWidgetPress).toHaveBeenCalledTimes(1);

    await act(async () => {
      store.setDraft(id, 'Synthetic report request');
      await store.send(id, async () => ({
        status: 'answer',
        answer: 'Generated structured template',
        committedPossibilityOriginal: true,
        citations: [],
      }));
    });
    expect(
      store.getSnapshot().sessions[0]!.messages.at(-1)?.overviewPlainFinal,
    ).toBeUndefined();
    expect(screen.queryByText('Generated structured template')).toBeNull();
  } finally {
    ui.unmount();
    store.dispose();
  }
});
