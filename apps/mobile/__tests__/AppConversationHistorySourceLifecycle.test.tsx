import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import {
  AccessibilityInfo,
  AppState,
  ScrollView,
  StyleSheet,
} from 'react-native';
import type { EvidenceReference } from '@orot/agent-runtime';
import App from '../App';
import * as sessionOptions from '../src/aiFeatures/integration/conversationSessionOptions';
import type { ConversationHistoryPage } from '../src/ragConversation/conversationHistoryPage';
import { setup } from '../src/ragConversation/testSupport/continuousSessionFixture';
import { notifyLocalDataCleared } from '../src/storage/localDataClearEvents';
import { useHistorySourceRetention } from '../src/aiFeatures/integration/useHistorySourceRetention';

jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

const reference: EvidenceReference = {
  sourceKind: 'personal_record',
  sourceId: 'synthetic-source',
  sourceRevision: 'synthetic-revision',
  evidenceId: 'synthetic-evidence',
  evidenceRevision: 'synthetic-revision',
  reviewState: 'unknown',
  effectiveTime: '2026-01-01',
  locator: { title: 'Synthetic source' },
};

test.each(['retain', 'revoke', 'late-layout'] as const)(
  'History keeps only its still-owned source-covered layout: %s',
  async outcome => {
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const motion = jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockResolvedValue(true);
    const fixture = await setup();
    const restore = jest.fn(async (): Promise<ConversationHistoryPage> => ({
      turns: [
        {
          question: 'Synthetic earlier question',
          answer: 'Synthetic earlier reply',
          toolMessageId: 'synthetic-earlier-turn',
          citations: [reference],
        },
        {
          question: 'Synthetic newer question',
          answer: 'Synthetic newer reply',
          toolMessageId: 'synthetic-newer-turn',
          citations: [],
        },
      ],
      taskCards: [],
      nextCursor: null,
    }));
    const options = jest
      .spyOn(sessionOptions, 'createConversationSessionOptions')
      .mockReturnValue({ ...fixture.options, restoreSessionPage: restore });
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
    const scrollToEnd = jest.spyOn(ScrollView.prototype, 'scrollToEnd');
    const view = await render(<App />);
    try {
      await fireEvent.press(
        screen.getByTestId('conversation-composer-history'),
      );
      expect(await screen.findByText('Synthetic earlier reply')).toBeVisible();
      const route = screen.getByTestId('conversation-read-only-transcript');
      const history = within(route).getByTestId('rag-conversation-history');
      const older = within(route).getByText('Synthetic earlier reply');
      const loaded = restore.mock.calls.length;
      const layout = (height: number) =>
        fireEvent(history, 'layout', { nativeEvent: { layout: { height } } });
      if (outcome !== 'late-layout') {
        await layout(400);
        await fireEvent(history, 'contentSizeChange', 300, 1000);
        await fireEvent(history, 'scrollBeginDrag');
        await fireEvent.scroll(history, {
          nativeEvent: {
            contentOffset: { x: 0, y: 155 },
            contentSize: { width: 300, height: 1000 },
            layoutMeasurement: { width: 300, height: 400 },
          },
        });
        await fireEvent(history, 'scrollEndDrag');
      }
      scrollTo.mockClear();
      scrollToEnd.mockClear();
      await fireEvent.press(
        within(route).getByRole('button', { name: /건강 기록/u }),
      );
      expect(
        await screen.findByTestId('ai-feature-source-detail'),
      ).toBeVisible();
      const hidden = { includeHiddenElements: true };
      // Native source navigation must reuse the old transcript, not mount a second copy.
      expect(
        screen.getAllByTestId('conversation-read-only-transcript', hidden)
          .length,
      ).toBe(1);
      const origin = screen
        .getAllByTestId('ai-feature-screen-content', hidden)
        .find(
          candidate =>
            within(candidate).queryByTestId(
              'conversation-read-only-transcript',
              hidden,
            ) === route,
        );
      // The native scroll view must keep real layout but not action or AX ownership.
      expect(StyleSheet.flatten(origin?.props.style).display).not.toBe('none');
      expect(origin).toHaveProp('accessibilityElementsHidden', true);
      expect(origin).toHaveProp('pointerEvents', 'none');
      expect(
        within(route).getByText('Synthetic earlier reply', hidden) === older,
      ).toBe(true);
      expect(restore).toHaveBeenCalledTimes(loaded);
      const nativeGeometry = async () => {
        // Native layout can be delivered after route changes despite pointerEvents=none.
        // Call the mounted callbacks directly rather than simulate user interaction.
        const tail = within(history).getByTestId(
          'rag-conversation-message-end',
          hidden,
        );
        await act(() => {
          history.props.onLayout({ nativeEvent: { layout: { height: 400 } } });
          tail.props.onLayout({ nativeEvent: { layout: { y: 1000 } } });
          history.props.onContentSizeChange(300, 1000);
        });
      };
      if (outcome === 'late-layout') {
        await nativeGeometry();
        expect(scrollTo.mock.calls.length + scrollToEnd.mock.calls.length).toBe(
          0,
        );
      }
      if (outcome === 'revoke') {
        // The authoritative clear signal must still retire the covered session.
        restore.mockResolvedValue({
          turns: [],
          taskCards: [],
          nextCursor: null,
        });
        await act(() => notifyLocalDataCleared());
        await waitFor(() =>
          expect(
            screen.queryByText('Synthetic earlier reply', hidden) === null,
          ).toBe(true),
        );
        return;
      }
      await fireEvent.press(screen.getByTestId('navigation-back'));
      await waitFor(() =>
        expect(screen.queryByTestId('ai-feature-source-detail')).toBeNull(),
      );
      expect(
        screen.getByTestId('conversation-read-only-transcript') === route,
      ).toBe(true);
      expect(within(route).getByText('Synthetic earlier reply') === older).toBe(
        true,
      );
      expect(
        within(route).getByTestId('rag-conversation-history') === history,
      ).toBe(true);
      if (outcome === 'late-layout') {
        await nativeGeometry();
        expect(scrollTo.mock.calls.length + scrollToEnd.mock.calls.length).toBe(
          1,
        );
        return;
      }
      await layout(400);
      await fireEvent(history, 'contentSizeChange', 300, 1000);
      expect(restore).toHaveBeenCalledTimes(loaded);
      expect(scrollTo).not.toHaveBeenCalled();
      expect(scrollToEnd).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
      scrollTo.mockRestore();
      scrollToEnd.mockRestore();
      options.mockRestore();
      motion.mockRestore();
      fixture.store.dispose();
      fixture.close();
      AppState.currentState = phase;
    }
  },
);

test('a covered History owner cannot be replaced or re-admitted while hidden', async () => {
  const fixture = await setup();
  const snapshot = fixture.store.getSnapshot();
  const session = snapshot.sessions.find(
    item => item.id === snapshot.activeId,
  )!;
  const ready = { ...session, modelSelectionPending: false, restoring: false };
  const lease = { id: 'same-durable-session', version: 1 };
  const initial = { session: ready, lease, visible: true, covered: false };
  const view = await renderHook(
    ({
      session: renderedSession,
      lease: renderedLease,
      visible,
      covered,
    }: typeof initial) =>
      useHistorySourceRetention(
        renderedSession,
        renderedLease,
        visible,
        covered,
      ),
    { initialProps: initial },
  );
  try {
    const covered = { ...initial, visible: false, covered: true };
    await view.rerender(covered);
    expect(view.result.current).toBe(true);
    await view.rerender({ ...covered, lease: { ...lease, version: 2 } });
    expect(view.result.current).toBe(false);
    await view.rerender(covered);
    expect(view.result.current).toBe(false);
    await view.rerender(initial);
    await view.rerender(covered);
    expect(view.result.current).toBe(true);
    await view.rerender({
      ...covered,
      session: { ...ready, leaseRefreshRequired: true },
    });
    expect(view.result.current).toBe(false);
    await view.rerender(covered);
    expect(view.result.current).toBe(false);
  } finally {
    await view.unmount();
    fixture.store.dispose();
    fixture.close();
  }
});
