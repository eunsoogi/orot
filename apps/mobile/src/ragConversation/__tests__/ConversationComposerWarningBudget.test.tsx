import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { createRef, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  Dimensions,
  StyleSheet,
  TextInput,
} from 'react-native';
import { t } from '../../i18n';
import { ConversationComposer } from '../ConversationComposer';
import { conversationComposerLayout } from '../conversationComposerLayout';

const message =
  '합성 첨부 파일의 경고 한 줄, 두 줄, 세 줄 전체를 읽고 조치할 수 있어요.';
const input = () => screen.getByTestId('rag-conversation-input');
const accessories = () =>
  screen.getByTestId('rag-conversation-composer-accessories');

function fixture() {
  const original = Dimensions.get('window');
  Dimensions.set({
    window: { ...original, width: 375, height: 874, fontScale: 2 },
  });
  const props = {
    value: '합성 질문',
    busy: false,
    onChangeText: jest.fn(),
    onSend: jest.fn(),
    onCancel: jest.fn(),
  };
  const remove = jest.fn();
  const retry = jest.fn();
  const documents = [
    {
      kind: 'file' as const,
      title: 'Synthetic PDF',
      removeLabel: 'Remove synthetic file',
      onRemove: remove,
    },
  ];
  const photo = {
    status: 'empty' as const,
    onSelect: jest.fn(),
    onRemove: jest.fn(),
  };
  const restore = async () => act(() => Dimensions.set({ window: original }));
  return { props, remove, retry, documents, photo, restore };
}

test('budgets an input line and the actual shared staged-file tray and full warning together', async () => {
  const f = fixture();
  const layout = conversationComposerLayout(285, 0, 2);
  expect(layout).toEqual({ compact: false, maximumInputHeight: 165 });
  try {
    await render(
      <ConversationComposer
        {...f.props}
        {...layout}
        photo={f.photo}
        documents={f.documents}
        preflightError={message}
      />,
    );
    await fireEvent(accessories(), 'contentSizeChange', 375, 139 + 86);
    const accessoryHeight = StyleSheet.flatten(
      accessories().props.style,
    ).maxHeight;
    const inputHeight = StyleSheet.flatten(input().props.style).maxHeight;
    expect(accessoryHeight).toBe(99);
    expect(inputHeight).toBe(66);
    expect(inputHeight + accessoryHeight).toBeLessThanOrEqual(
      layout.maximumInputHeight,
    );
    expect(within(accessories()).getByRole('alert')).toHaveTextContent(message);
    await fireEvent.press(
      within(accessories()).getByRole('button', {
        name: 'Remove synthetic file',
      }),
    );
    expect(f.remove).toHaveBeenCalledTimes(1);
    await fireEvent(
      screen.getByTestId('rag-conversation-send'),
      'composerPress',
    );
    expect(f.props.onSend).toHaveBeenCalledTimes(1);
  } finally {
    await f.restore();
  }
});

test('reserves the same budget for a separate warning plus lookup Retry', async () => {
  const f = fixture();
  const layout = conversationComposerLayout(285, 0, 2);
  try {
    await render(
      <ConversationComposer
        {...f.props}
        {...layout}
        preflightError={message}
        retryAnswer={f.retry}
      />,
    );
    await fireEvent(accessories(), 'contentSizeChange', 375, 139 + 44);
    expect(StyleSheet.flatten(accessories().props.style).maxHeight).toBe(99);
    expect(StyleSheet.flatten(input().props.style).maxHeight).toBe(66);
    await fireEvent.press(
      within(accessories()).getByRole('button', {
        name: t('assistantAppearance.retry'),
      }),
    );
    expect(f.retry).toHaveBeenCalledTimes(1);
  } finally {
    await f.restore();
  }
});

test('short viewport keeps editor and Send mounted, keeps details open through resize, and restores focus on dismissal', async () => {
  const f = fixture();
  const layout = conversationComposerLayout(130, 0, 2);
  expect(layout).toEqual({ compact: true, maximumInputHeight: 82 });
  const inputRef = createRef<ComponentRef<typeof TextInput>>();
  const currentResponder = jest
    .spyOn(TextInput.State, 'currentlyFocusedInput')
    .mockReturnValue(undefined);
  try {
    const composer = (bounds: typeof layout) => (
      <ConversationComposer
        {...f.props}
        {...bounds}
        inputRef={inputRef}
        photo={f.photo}
        documents={f.documents}
        preflightError={message}
      />
    );
    const view = await render(composer(layout));
    const edited = input();
    const originalEditor = inputRef.current!;
    jest.spyOn(originalEditor, 'isFocused').mockReturnValue(true);
    const focus = jest
      .spyOn(originalEditor, 'focus')
      .mockImplementation(() => {});
    expect(StyleSheet.flatten(input().props.style).maxHeight).toBe(82);
    const action = screen.getByTestId('rag-conversation-composer-details');
    expect(action).toHaveStyle({ width: 44, height: 44 });
    await fireEvent.press(action);
    await view.rerender(composer(conversationComposerLayout(285, 0, 2)));
    const sheet = screen.getByTestId('rag-conversation-composer-details-sheet');
    expect(within(sheet).getByRole('alert')).toHaveTextContent(message);
    await fireEvent.press(
      within(sheet).getByRole('button', { name: 'Remove synthetic file' }),
    );
    expect(f.remove).toHaveBeenCalledTimes(1);
    const dismiss = sheet.props.onDismiss;
    await fireEvent(sheet, 'requestClose');
    expect(focus).not.toHaveBeenCalled();
    await act(async () => dismiss());
    expect(focus).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByTestId('rag-conversation-composer-details-sheet'),
    ).toBeNull();
    expect(input()).toBe(edited);
    expect(screen.getByRole('alert')).toHaveTextContent(message);
  } finally {
    currentResponder.mockRestore();
    await f.restore();
  }
});

test('does not revive a retired same-name selection or restore a stale editor after replacement', async () => {
  const f = fixture();
  const layout = conversationComposerLayout(130, 0, 2);
  const focus = jest
    .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
    .mockImplementation(() => {});
  const first = {};
  const second = {};
  try {
    const composer = (attachmentOwner: object) => (
      <ConversationComposer
        {...f.props}
        {...layout}
        photo={f.photo}
        documents={f.documents}
        preflightError={message}
        attachmentOwner={attachmentOwner}
      />
    );
    const view = await render(composer(first));
    const open = () =>
      fireEvent.press(screen.getByTestId('rag-conversation-composer-details'));
    const sheet = () =>
      screen.queryByTestId('rag-conversation-composer-details-sheet');
    await open();
    const oldDismiss = sheet()!.props.onDismiss;
    await view.rerender(composer(second));
    expect(sheet()).toBeNull();
    await view.rerender(composer(first));
    expect(sheet()).toBeNull();
    await act(async () => oldDismiss());
    expect(focus).not.toHaveBeenCalled();
    await open();
    expect(within(sheet()!).getByRole('alert')).toHaveTextContent(message);
  } finally {
    focus.mockRestore();
    await f.restore();
  }
});

test('a compact photo preview presents its viewer inside the active details window', async () => {
  const f = fixture();
  const photo = {
    ...f.photo,
    status: 'ready' as const,
    previewData: 'data:image/jpeg;base64,YQ==',
    deliveryMode: 'image' as const,
    deliveryReady: true,
  };
  try {
    await render(
      <ConversationComposer
        {...f.props}
        {...conversationComposerLayout(130, 0, 2)}
        photo={photo}
        preflightError={message}
      />,
    );
    await fireEvent.press(
      screen.getByTestId('rag-conversation-composer-details'),
    );
    const sheet = screen.getByTestId('rag-conversation-composer-details-sheet');
    await fireEvent.press(
      within(sheet).getByRole('button', {
        name: t('ragConversation.photo.openFullScreen'),
      }),
    );
    expect(
      within(sheet).getByTestId('conversation-photo-viewer'),
    ).toBeOnTheScreen();
  } finally {
    await f.restore();
  }
});
