import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import { ConversationComposer } from '../ConversationComposer';
import { conversationComposerLayout } from '../conversationComposerLayout';
import { t } from '../../i18n';

test.each(['warning retires', 'scope retires'] as const)(
  'nested live photo detail is not re-presented in ordinary composer if its warning window retires: %s',
  async which => {
    const original = Dimensions.get('window');
    Dimensions.set({
      window: { ...original, width: 375, height: 874, fontScale: 2 },
    });
    const photo = {
      status: 'ready' as const,
      previewData: 'data:image/jpeg;base64,YQ==',
      deliveryMode: 'image' as const,
      deliveryReady: true,
      onSelect: jest.fn(),
      onRemove: jest.fn(),
    };
    const props = {
      value: 'synthetic',
      busy: false,
      onChangeText: jest.fn(),
      onSend: jest.fn(),
      onCancel: jest.fn(),
    };
    const first = {},
      second = {};
    const composer = (height: number, warning: string, owner: object) => (
      <ConversationComposer
        {...props}
        {...conversationComposerLayout(height, 0, 2)}
        photo={photo}
        attachmentOwner={owner}
        preflightError={warning}
      />
    );
    try {
      const view = await render(
        composer(130, 'synthetic durable photo warning', first),
      );
      await fireEvent.press(
        screen.getByTestId('rag-conversation-composer-details'),
      );
      const sheet = screen.getByTestId(
        'rag-conversation-composer-details-sheet',
      );
      await fireEvent.press(
        within(sheet).getByRole('button', {
          name: t('ragConversation.photo.openFullScreen'),
        }),
      );
      expect(
        within(sheet).getByTestId('conversation-photo-viewer'),
      ).toBeOnTheScreen();
      await view.rerender(
        composer(
          285,
          which === 'warning retires' ? '' : 'new synthetic warning owner',
          which === 'scope retires' ? second : first,
        ),
      );
      expect(
        screen.queryByTestId('rag-conversation-composer-details-sheet'),
      ).toBeNull();
      expect(Boolean(screen.queryByTestId('conversation-photo-viewer'))).toBe(
        false,
      );
      expect(
        screen.getByRole('button', {
          name: t('ragConversation.photo.openFullScreen'),
        }),
      ).toBeVisible();
      await view.unmount();
    } finally {
      await act(() => Dimensions.set({ window: original }));
    }
  },
);

const previewLabel = () => t('ragConversation.photo.openFullScreen');
const closeLabel = () => t('ragConversation.photo.closeFullScreen');
const nestedSheet = () =>
  screen.getByTestId('rag-conversation-composer-details-sheet');
const viewerID = 'conversation-photo-viewer';

test('the same warning window keeps its photo through resize and the viewer only closes within that window', async () => {
  const original = Dimensions.get('window');
  const owner = {};
  const photo = {
    status: 'ready' as const,
    previewData: 'data:image/jpeg;base64,YQ==',
    deliveryMode: 'image' as const,
    deliveryReady: true,
    onSelect: jest.fn(),
    onRemove: jest.fn(),
  };
  const props = {
    value: 'unchanged draft',
    busy: false,
    onChangeText: jest.fn(),
    onSend: jest.fn(),
    onCancel: jest.fn(),
  };
  const mounted = (height: number, attachmentOwner = owner) => (
    <ConversationComposer
      {...props}
      {...conversationComposerLayout(height, 0, 2)}
      photo={photo}
      attachmentOwner={attachmentOwner}
      preflightError="synthetic durable photo warning"
    />
  );
  Dimensions.set({
    window: { ...original, width: 375, height: 874, fontScale: 2 },
  });
  try {
    const view = await render(mounted(130));
    await fireEvent.press(
      screen.getByTestId('rag-conversation-composer-details'),
    );
    await fireEvent.press(
      within(nestedSheet()).getByRole('button', { name: previewLabel() }),
    );
    const before = within(nestedSheet()).getByTestId(viewerID);

    await act(() =>
      Dimensions.set({
        window: { ...original, width: 412, height: 915, fontScale: 2 },
      }),
    );
    await view.rerender(mounted(285));
    expect(within(nestedSheet()).getByTestId(viewerID)).toBe(before);
    await fireEvent.press(
      within(nestedSheet()).getByRole('button', { name: closeLabel() }),
    );
    expect(within(nestedSheet()).queryByTestId(viewerID)).toBeNull();
    expect(
      within(nestedSheet()).getByRole('button', { name: previewLabel() }),
    ).toBeVisible();

    await fireEvent.press(
      within(nestedSheet()).getByRole('button', { name: previewLabel() }),
    );
    await view.rerender(mounted(130, {}));
    expect(screen.queryByTestId(viewerID)).toBeNull();
    await fireEvent.press(
      screen.getByTestId('rag-conversation-composer-details'),
    );
    expect(within(nestedSheet()).queryByTestId(viewerID)).toBeNull();
    await fireEvent.press(
      within(nestedSheet()).getByRole('button', { name: previewLabel() }),
    );
    expect(within(nestedSheet()).getByTestId(viewerID)).toBeOnTheScreen();
    expect(photo.onSelect).not.toHaveBeenCalled();
    expect(photo.onRemove).not.toHaveBeenCalled();
    expect(props.onChangeText).not.toHaveBeenCalled();
    expect(props.onSend).not.toHaveBeenCalled();
    await view.unmount();
  } finally {
    await act(() => Dimensions.set({ window: original }));
  }
});

test.each(['no warning', 'inline warning'] as const)(
  'the same inline window keeps its thumbnail viewer through resize: %s',
  async mode => {
    const original = Dimensions.get('window');
    const props = {
      value: 'draft',
      busy: false,
      onChangeText: jest.fn(),
      onSend: jest.fn(),
      onCancel: jest.fn(),
    };
    const photo = {
      status: 'ready' as const,
      previewData: 'data:image/jpeg;base64,YQ==',
      deliveryMode: 'image' as const,
      deliveryReady: true,
      onSelect: jest.fn(),
      onRemove: jest.fn(),
    };
    const warning =
      mode === 'inline warning' ? 'Readable synthetic notice' : '';
    const mounted = (height: number) => (
      <ConversationComposer
        {...props}
        photo={photo}
        maximumInputHeight={height}
        preflightError={warning}
      />
    );
    const inline = () =>
      screen.getByTestId('rag-conversation-composer-accessories');
    Dimensions.set({
      window: { ...original, width: 375, height: 874, fontScale: 1 },
    });
    try {
      const view = await render(mounted(175));
      const priorInline = warning ? inline() : undefined;
      if (priorInline)
        await fireEvent(priorInline, 'contentSizeChange', 375, 88);
      await fireEvent.press(
        screen.getByRole('button', { name: previewLabel() }),
      );
      const modal = screen.getByTestId(viewerID);
      const zoom = screen.getByTestId(viewerID + '-stage');

      await act(() =>
        Dimensions.set({
          window: { ...original, width: 412, height: 915, fontScale: 1 },
        }),
      );
      await view.rerender(mounted(250));
      if (warning) {
        expect(inline()).not.toBe(priorInline);
        await fireEvent(inline(), 'contentSizeChange', 412, 86);
      }
      expect(screen.getByTestId(viewerID)).toBe(modal);
      expect(screen.getByTestId(viewerID + '-stage')).toBe(zoom);

      await fireEvent.press(screen.getByRole('button', { name: closeLabel() }));
      expect(screen.queryByTestId(viewerID)).toBeNull();
      expect(
        screen.getByRole('button', { name: previewLabel() }),
      ).toBeVisible();
      expect(props.onSend).not.toHaveBeenCalled();
      await view.unmount();
    } finally {
      await act(() => Dimensions.set({ window: original }));
    }
  },
);
