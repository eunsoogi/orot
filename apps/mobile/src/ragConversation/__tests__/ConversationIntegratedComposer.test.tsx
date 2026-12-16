import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { VoiceConversationControl } from '../../voiceConversation/VoiceConversationControl';
import { ConversationComposer } from '../ConversationComposer';

test.each([false, true])(
  'one growing surface contains actions and the removable photo (compact %s)',
  async compact => {
    const select = jest.fn();
    const remove = jest.fn();
    const start = jest.fn();
    const send = jest.fn();
    const cancel = jest.fn();
    const base = {
      value: '합성 질문',
      onChangeText: jest.fn(),
      onSend: send,
      onCancel: cancel,
      compact,
    };
    const input = (attached: boolean, busy = false) => (
      <ConversationComposer
        {...base}
        value={busy ? '' : base.value}
        busy={busy}
        photo={{
          status: attached ? 'ready' : 'empty',
          previewData: attached
            ? 'data:image/jpeg;base64,c3ludGhldGlj'
            : undefined,
          onSelect: select,
          onRemove: remove,
        }}
        trailingAction={
          <VoiceConversationControl
            phase="idle"
            disabled={attached || busy}
            startLabel="음성 시작"
            stopLabel="음성 중지"
            finishLabel="음성 완료"
            recoverLabel="음성 재시도"
            status=""
            onStart={start}
            onStop={jest.fn()}
            onFinish={jest.fn()}
            onRecover={jest.fn()}
          />
        }
      />
    );
    const view = await render(input(false));
    const field = () =>
      within(screen.getByTestId('rag-conversation-composer-field'));
    expect(
      field().getAllByTestId('rag-conversation-composer-glass'),
    ).toHaveLength(1);
    expect(field().queryByTestId('conversation-photo-tray')).toBeNull();
    await fireEvent.press(field().getByRole('button', { name: '사진 첨부' }));
    await fireEvent.press(field().getByRole('button', { name: '음성 시작' }));
    expect(select).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);

    await view.rerender(input(true));
    const tray = within(field().getByTestId('conversation-photo-tray'));
    expect(tray.getByTestId('conversation-photo-preview')).toBeTruthy();
    expect(field().getByTestId('rag-conversation-input').props.editable).toBe(
      true,
    );
    expect(field().getByRole('button', { name: '음성 시작' })).toBeDisabled();
    expect(field().getByTestId('rag-conversation-send').props.disabled).toBe(
      true,
    );
    await fireEvent.press(tray.getByRole('button', { name: '첨부 사진 제거' }));
    expect(remove).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();

    await view.rerender(input(false, true));
    expect(field().queryByTestId('conversation-photo-tray')).toBeNull();
    await fireEvent(
      field().getByTestId('rag-conversation-cancel'),
      'composerPress',
    );
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(
      field().getAllByTestId('rag-conversation-composer-glass'),
    ).toHaveLength(1);
  },
);

test.each([false, true])(
  'lays three document types next to the photo in equal square tiles (compact %s)',
  async compact => {
    const remove = jest.fn();
    const send = jest.fn();
    const kinds = ['file', 'material', 'recording'] as const;
    const documents = kinds.map(kind => ({
      kind,
      title: `Synthetic ${kind}`,
      removeLabel: `Remove ${kind}`,
      onRemove: () => remove(kind),
    }));
    const build = (selected: boolean) => (
      <ConversationComposer
        compact={compact}
        busy={false}
        value="draft"
        onChangeText={jest.fn()}
        onSend={send}
        onCancel={jest.fn()}
        documents={documents}
        photo={{
          status: selected ? 'ready' : 'empty',
          deliveryMode: selected ? 'image' : undefined,
          deliveryReady: selected,
          previewData: selected
            ? 'data:image/jpeg;base64,c3ludGhldGlj'
            : undefined,
          onSelect: jest.fn(),
          onRemove: () => remove('photo'),
        }}
      />
    );
    const ui = await render(build(false));
    const field = () =>
      within(screen.getByTestId('rag-conversation-composer-field'));
    const strip = () => within(field().getByTestId('conversation-photo-tray'));
    const editor = field().getByTestId('rag-conversation-input');
    expect(strip().queryByTestId('conversation-photo-card')).toBeNull();
    await ui.rerender(build(true));
    expect(field().getByTestId('rag-conversation-input')).toBe(editor);
    expect(editor).toHaveDisplayValue('draft');
    expect(field().getAllByTestId('conversation-photo-tray')).toHaveLength(1);
    const side = compact ? 56 : 72;
    expect(strip().getByTestId('conversation-photo-card')).toHaveStyle({
      width: side,
      height: side,
    });
    for (const kind of kinds) {
      const card = strip().getByTestId(`conversation-${kind}-selection`);
      expect(card).toHaveStyle({ width: side, height: side });
      const action = within(card).getByRole('button', {
        name: `Remove ${kind}`,
      });
      expect(action).toHaveStyle({ width: 44, height: 44, top: 0, right: 0 });
      await fireEvent.press(action);
    }
    expect(remove.mock.calls).toEqual(kinds.map(kind => [kind]));
    expect(send).not.toHaveBeenCalled();
  },
);
