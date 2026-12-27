import { DailyReportSourceSheetScopeProvider } from '../../aiFeatures/integration/DailyReportSourceSheetScope';
import { onDeviceFileSelection } from '../../aiFeatures/integration/testSupport/selectedFileRouteFixture';
import {
  attachLocalFileCitation,
  moveLocalFileCitation,
} from '../../ragConversation/ephemeralLocalFileCitations';
import './testSupport/OverviewConversationSurface.testHarness';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, Pressable, View as MockView } from 'react-native';
import { useSyncExternalStore } from 'react';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { OverviewConversationSurface } from './OverviewConversationSurface';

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

test('shows the same live file citation in a floating reply without dismissing the answer', async () => {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const store = createConversationSessions();
  const row = {
    id: 3,
    role: 'assistant' as const,
    content: 'Synthetic file reply',
    overviewPlainFinal: true as const,
  };
  const contentHash = 'sha256:' + 'a'.repeat(64);
  const reference = {
    sourceKind: 'personal_record' as const,
    sourceId: 'ephemeral',
    evidenceId: 'ephemeral',
    sourceRevision: contentHash,
    evidenceRevision: contentHash,
    locator: { kind: 'attached-local-document' },
    reviewState: 'unreviewed' as const,
    effectiveTime: null,
  };
  const result = {};
  attachLocalFileCitation({
    outcome: result,
    references: [reference],
    registry: { resolve: () => reference },
    file: {
      sourceId: reference.sourceId,
      contentHash,
      isCurrent: () => false,
      protectedCurrent: async () => false,
      signal: new AbortController().signal,
      sections: [{ text: 'Synthetic file evidence' }],
      mediaType: 'text/plain',
      route: {
        selected: onDeviceFileSelection,
        current: () => true,
        subscribe: () => () => {},
      },
      citationProtection: async current => current(),
    },
  });
  moveLocalFileCitation(result, row);
  const current = () => true;
  const owner = Object.assign(current, {
    route: { isCurrent: current, subscribe: () => () => {} },
  });
  const dismiss = jest.fn();
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    view = await render(
      <DailyReportSourceSheetScopeProvider owner={owner}>
        <OverviewConversationSurface
          session={{
            ...store.getSnapshot().sessions[0]!,
            currentDisplayMessages: [row],
          }}
          composer={<MockView testID="composer" />}
          mayShowReply
          onDismissFinal={dismiss}
        >
          <MockView />
        </OverviewConversationSurface>
      </DailyReportSourceSheetScopeProvider>,
    );
    await fireEvent.press(screen.getByTestId('conversation-local-file-source'));
    expect(await screen.findByText('Synthetic file evidence')).toBeVisible();
    expect(dismiss).not.toHaveBeenCalled();
  } finally {
    view?.unmount();
    store.dispose();
    AppState.currentState = phase;
  }
});
