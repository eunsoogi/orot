import {
  AccessibilityInfo,
  AppState,
  type AppStateStatus,
  StyleSheet,
} from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { AttachmentChooserEnabled } from '../ConversationAttachmentChooser';
import { ConversationReferenceActions } from '../ConversationReferenceActions';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import { conversationExecutionNative } from '../conversationExecutionNative';
import type { ConversationExecutionEvent } from '../conversationExecutionLease';
import { directPhotoComposerFixture } from '../testSupport/directPhotoComposerFixture';
import * as chooser from '../ConversationAttachmentChooserModal';

jest.mock('../conversationDirectPhotoPorts', () => ({
  conversationDirectPhotoPorts: {
    hasPicker: jest.fn(() => true),
    pick: jest.fn(),
    authorization: jest.fn(),
    grant: jest.fn(),
  },
}));
jest.mock('../conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

async function openCard(reduced = true) {
  const actions = {
    files: jest.fn(),
    recordings: jest.fn(),
    materials: jest.fn(),
  };
  const f = await directPhotoComposerFixture({
    isEntryCurrent: () =>
      AppState.currentState !== 'inactive' &&
      AppState.currentState !== 'background',
    ownsDraftRoute: () => true,
  });
  f.store.setDraft(f.session().id, '  작성 중  ');
  await render(
    <NavigationMotionContext.Provider value={reduced}>
      <ConversationReferenceActions.Provider value={actions}>
        <AttachmentChooserEnabled.Provider value>
          {f.view}
        </AttachmentChooserEnabled.Provider>
      </ConversationReferenceActions.Provider>
    </NavigationMotionContext.Provider>,
  );
  await fireEvent.press(screen.getByRole('button', { name: '첨부 항목 선택' }));
  const host = await screen.findByTestId('conversation-attachment-sheet');
  const card = screen.getByTestId('conversation-attachments-card');
  return { f, actions, host, card };
}

test.each([true, false])(
  'one glass card with compact rows, reduced motion %s',
  async reduced => {
    const { f, host, card } = await openCard(reduced);
    try {
      expect(host.props).toMatchObject({
        transparent: true,
        animationType: 'none',
        presentationStyle: 'overFullScreen',
      });
      expect(
        screen.getByTestId('conversation-attachments-window').props
          .accessibilityViewIsModal,
      ).toBe(true);
      expect(
        screen.getByTestId('conversation-attachments-glass').props
          .pointerEvents,
      ).toBe('none');
      const style = StyleSheet.flatten(card.props.style);
      expect(style.position).toBe('absolute');
      expect(Boolean(style.transform)).toBe(!reduced);
      const menu = within(card);
      const rows = menu.getAllByRole('button');
      expect(rows.map(row => row.props.accessibilityLabel)).toEqual([
        '사진',
        '파일',
        '녹음',
        '생성된 자료',
        expect.stringMatching(/^건강 기록, .+/),
      ]);
      for (const row of rows) {
        expect(StyleSheet.flatten(row.props.style)).toMatchObject({
          minHeight: 48,
          gap: 12,
        });
        const badge = row.children[0];
        if (typeof badge === 'string')
          throw new Error('Expected a decorative icon');
        expect(badge.props.accessibilityElementsHidden).toBe(true);
        expect(StyleSheet.flatten(badge.props.style)).toMatchObject({
          width: 36,
          height: 36,
        });
      }
      expect(rows[4]).toBeDisabled();
      expect(menu.getByText('생성된 자료').props.numberOfLines).toBeUndefined();
      await fireEvent.press(rows[4]);
      expect(host.props.visible).toBe(true);
    } finally {
      f.close();
    }
  },
);

test.each(['outside', 'escape'] as const)(
  'dismiss via %s restores plus and keeps the draft',
  async mode => {
    const modal = jest.spyOn(chooser, 'AttachmentChooserModal');
    const focus = jest
      .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
      .mockImplementation(() => {});
    const { f, host } = await openCard();
    try {
      const anchor = modal.mock.calls.at(-1)![0].anchor;
      const target = {} as NonNullable<typeof anchor.current>;
      anchor.current = target;
      const dismiss = host.props.onDismiss;
      if (mode === 'outside')
        await fireEvent.press(
          screen.getByTestId('conversation-attachments-outside'),
        );
      else
        await fireEvent(
          screen.getByTestId('conversation-attachments-window'),
          'accessibilityEscape',
        );
      await act(async () => {
        await dismiss();
      });
      expect(focus).toHaveBeenCalledWith(target, 'focus');
      expect(screen.queryByTestId('conversation-attachments-card')).toBeNull();
      expect(screen.getByTestId('rag-conversation-input').props.value).toBe(
        '  작성 중  ',
      );
      expect(ports.pick).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  },
);

test('the first choice wins, and the picker waits for dismissal', async () => {
  const { f, actions, host, card } = await openCard();
  try {
    const dismiss = host.props.onDismiss;
    const row = within(card).getByRole('button', { name: '생성된 자료' });
    await act(async () => {
      await fireEvent.press(row);
      await fireEvent.press(row);
    });
    expect(actions.materials).not.toHaveBeenCalled();
    await act(async () => {
      await dismiss();
      await dismiss();
    });
    expect(actions.materials).toHaveBeenCalledTimes(1);
    expect(actions.files).not.toHaveBeenCalled();
    expect(ports.pick).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

test('a temporary lock keeps the same card and draft. A changed conversation retires it', async () => {
  const nativeListeners = new Set<
    (event: ConversationExecutionEvent) => void
  >();
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    protectedDataAvailable: async () => true,
    subscribe(callback) {
      nativeListeners.add(callback);
      return () => {
        nativeListeners.delete(callback);
      };
    },
    begin: async () => true,
    end: () => {},
    isActive: async () => true,
  });
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  const phases = new Set<(p: AppStateStatus) => void>();
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_event, listener) => {
      phases.add(listener);
      return {
        remove: () => {
          phases.delete(listener);
        },
      };
    });
  const { f, host } = await openCard();
  try {
    for (const phase of [
      'inactive',
      'background',
      'lock',
      'unlock',
      'active',
    ] as const) {
      await act(async () => {
        if (phase === 'lock' || phase === 'unlock') {
          for (const notify of nativeListeners)
            notify({ kind: 'protectedData', available: phase === 'unlock' });
        } else {
          AppState.currentState = phase;
          for (const notify of phases) notify(phase);
        }
      });
      expect(screen.getByTestId('conversation-attachment-sheet')).toBe(host);
      expect(screen.getByTestId('rag-conversation-input').props.value).toBe(
        '  작성 중  ',
      );
      expect(ports.pick).not.toHaveBeenCalled();
    }
    expect(nativeListeners.size).toBeGreaterThan(0);
    await act(() => {
      f.store.create();
    });
    expect(screen.queryByTestId('conversation-attachments-card')).toBeNull();
  } finally {
    AppState.currentState = previous;
    f.close();
  }
});
