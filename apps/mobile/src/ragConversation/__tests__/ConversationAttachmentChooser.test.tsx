import { TextInput } from 'react-native';
import * as editorModule from '../ConversationComposerInput';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AttachmentChooserEnabled } from '../ConversationAttachmentChooser';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import {
  directPhotoComposerFixture,
  onPickOCR,
  onSendText,
} from '../testSupport/directPhotoComposerFixture';

jest.mock('../conversationDirectPhotoPorts', () => ({
  conversationDirectPhotoPorts: {
    hasPicker: jest.fn(() => true),
    pick: jest.fn(),
    authorization: jest.fn(),
    grant: jest.fn(),
  },
}));

test.each([
  'cancel',
  'back',
  'photos',
  'picker cancel',
  'other input',
  'switch',
  'retire',
  'leave',
] as const)(
  'only a current draft can finish attachment selection: %s',
  async mode => {
    jest.clearAllMocks();
    const editorSpy = jest.spyOn(editorModule, 'ConversationComposerInput');
    const focus = jest.fn();
    let current = true;
    const f = await directPhotoComposerFixture({
      isEntryCurrent: () => current,
    });
    const id = f.session().id;
    try {
      f.store.setDraft(id, '작성 중');
      await render(
        <AttachmentChooserEnabled.Provider value>
          {f.view}
        </AttachmentChooserEnabled.Provider>,
      );
      const ref = editorSpy.mock.calls.at(-1)?.[0]
        .inputRef as React.RefObject<editorModule.ComposerInputInstance | null>;
      ref.current = {
        isFocused: () => mode !== 'back',
        focus: () => focus(),
      } as editorModule.ComposerInputInstance;
      const button = (name: string) => screen.getByRole('button', { name });
      await fireEvent.press(button('첨부 항목 선택'));
      const sheet = await screen.findByTestId('conversation-attachment-sheet');
      const dismiss = sheet.props.onDismiss;
      expect(screen.queryByRole('header')).toBeNull();
      expect(screen.getAllByRole('button', { name: '취소' })).toHaveLength(1);
      for (const name of ['파일', '녹음', '생성된 자료', '건강 기록']) {
        const row = screen.getByRole('button', {
          name: new RegExp('^' + name),
        });
        expect(row).toBeDisabled();
        await fireEvent.press(row);
      }
      if (mode === 'picker cancel')
        jest.mocked(ports.pick).mockResolvedValueOnce(null);
      if (mode === 'other input')
        jest
          .spyOn(TextInput.State, 'currentlyFocusedInput')
          .mockReturnValue({} as editorModule.ComposerInputInstance);
      if (mode === 'back') await act(() => sheet.props.onRequestClose());
      else
        await fireEvent.press(
          button(mode === 'cancel' || mode === 'other input' ? '취소' : '사진'),
        );
      expect(ports.pick).not.toHaveBeenCalled();
      if (mode === 'switch')
        await act(() => {
          f.store.create();
          f.store.select(id);
        });
      if (mode === 'retire')
        await act(() => f.store.directPhotoDrafts.retire(id));
      if (mode === 'leave') current = false;
      await act(async () => {
        await dismiss();
        await dismiss();
      });
      expect(focus).toHaveBeenCalledTimes(
        ['cancel', 'photos', 'picker cancel'].includes(mode) ? 1 : 0,
      );
      expect(ports.pick).toHaveBeenCalledTimes(
        mode === 'photos' || mode === 'picker cancel' ? 1 : 0,
      );
      expect(f.session().draft).toBe('작성 중');
      expect(screen.getByTestId('rag-conversation-input').props.value).toBe(
        '작성 중',
      );
      expect(screen.queryByTestId('conversation-attachment-sheet')).toBeNull();
      if (mode === 'photos') {
        expect(screen.getByTestId('conversation-photo-preview')).toBeTruthy();
        await fireEvent.press(button('첨부 사진 제거'));
      }
      expect(screen.queryByTestId('conversation-photo-preview')).toBeNull();
      expect(ports.authorization).not.toHaveBeenCalled();
      expect(ports.grant).not.toHaveBeenCalled();
      expect(onPickOCR).not.toHaveBeenCalled();
      expect(onSendText).not.toHaveBeenCalled();
      expect(f.start).not.toHaveBeenCalled();
      expect(f.ordinary).not.toHaveBeenCalled();
    } finally {
      jest.restoreAllMocks();
      f.close();
    }
  },
);
