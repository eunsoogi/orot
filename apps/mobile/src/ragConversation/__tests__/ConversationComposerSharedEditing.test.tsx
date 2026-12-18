import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import { Dimensions, StyleSheet, type TextInputProps } from 'react-native';
import type { PillTextInputShell } from '../../layout/PillTextInput';
import { getRagConversationCopy } from '../copy';
import { ComposerFieldGeometry } from '../ComposerField';
import { ConversationComposer } from '../ConversationComposer';

const mockSharedEditing = jest.fn();
const mockSharedShell = jest.fn();
jest.mock('../../layout/PillTextInput', () => {
  const actual = jest.requireActual('../../layout/PillTextInput');
  return {
    ...actual,
    PillTextInputShell: (props: ComponentProps<typeof PillTextInputShell>) => {
      mockSharedShell(props);
      return <actual.PillTextInputShell {...props} />;
    },
    PillTextEditingInput: (props: TextInputProps) => {
      mockSharedEditing(props);
      return <actual.PillTextEditingInput {...props} />;
    },
  };
});

test('uses the shared native editor with one Glass surface and no extra native enclosure', async () => {
  const inputRef = { current: null };
  const change = jest.fn();
  const props = {
    inputRef,
    onChangeText: change,
    onSend: jest.fn(),
    onCancel: jest.fn(),
    busy: false,
  };
  const view = await render(<ConversationComposer {...props} value="" />);
  const field = screen.getByTestId('rag-conversation-composer-field');
  const input = within(field).getByTestId('rag-conversation-input');
  expect(mockSharedEditing).toHaveBeenCalledWith(
    expect.objectContaining({
      testID: 'rag-conversation-input',
      inputRef,
      editable: true,
      multiline: true,
      scrollEnabled: true,
      maxLength: 1000,
    }),
  );
  expect(mockSharedEditing.mock.calls[0]?.[0].inputRef).toBe(inputRef);
  const measurement = within(field).getByTestId(
    'rag-conversation-placeholder-measurement',
    { includeHiddenElements: true },
  );
  expect(input.parent).toBe(measurement.parent);
  expect(
    within(field).getAllByTestId('rag-conversation-composer-glass'),
  ).toHaveLength(1);
  expect(StyleSheet.flatten(input.props.style).backgroundColor).toBe(
    'transparent',
  );
  await fireEvent.changeText(input, '합성 첫 줄\n합성 둘째 줄');
  expect(change).toHaveBeenCalledTimes(1);
  expect(change).toHaveBeenCalledWith('합성 첫 줄\n합성 둘째 줄');
  await view.rerender(
    <ConversationComposer {...props} value={'합성 첫 줄\n합성 둘째 줄'} />,
  );
  expect(screen.getByTestId('rag-conversation-input')).toBe(input);
  expect(input).toHaveDisplayValue('합성 첫 줄\n합성 둘째 줄');
});

test.each([320, 720])(
  'shared material shell preserves its native layout and accessible composer actions at %dpt',
  async width => {
    mockSharedShell.mockClear();
    const original = Dimensions.get('window');
    Dimensions.set({ window: { ...original, width, fontScale: 1 } });
    try {
      const geometry = {
        setFrameTop: jest.fn(),
        setFieldTop: jest.fn(),
        setOccupied: jest.fn(),
      };
      const onChangeText = jest.fn();
      const onSend = jest.fn();
      const onCancel = jest.fn();
      const label = getRagConversationCopy().placeholder;
      const composer = (value: string, status?: string) => (
        <ComposerFieldGeometry.Provider value={geometry}>
          <ConversationComposer
            busy={false}
            value={value}
            status={status}
            onChangeText={onChangeText}
            onSend={onSend}
            onCancel={onCancel}
          />
        </ComposerFieldGeometry.Provider>
      );
      const view = await render(composer(''));
      const field = screen.getByTestId('rag-conversation-composer-field');
      const input = within(field).getByLabelText(label);
      expect(input).toBe(within(field).getByTestId('rag-conversation-input'));
      expect(geometry.setOccupied).toHaveBeenLastCalledWith(false);
      expect(StyleSheet.flatten(field.props.style)).toEqual({
        position: 'relative',
        borderWidth: 0,
        borderRadius: 28,
        overflow: 'hidden',
      });
      const glass = within(field).getByTestId(
        'rag-conversation-composer-glass',
      );
      expect(glass.parent).toBe(field);
      expect(glass).toHaveProp('pointerEvents', 'none');
      expect(input).toHaveProp('multiline', true);
      expect(input).toHaveDisplayValue('');
      const id = 'rag-conversation-send';
      expect(within(field).getByTestId(id)).toHaveProp('disabled', true);
      await fireEvent(field, 'layout', {
        nativeEvent: { layout: { x: 0, y: 21, width, height: 44 } },
      });
      expect(geometry.setFieldTop).toHaveBeenLastCalledWith(21);
      const content = '합성 첫 줄\n합성 둘째 줄';
      await fireEvent.changeText(input, content);
      expect(onChangeText).toHaveBeenCalledWith(content);
      await view.rerender(composer(content, '합성 상태'));
      expect(geometry.setOccupied).toHaveBeenLastCalledWith(true);
      expect(geometry.setFieldTop).toHaveBeenLastCalledWith(null);
      expect(screen.getByLabelText(label)).toBe(input);
      expect(input).toHaveDisplayValue(content);
      const send = within(field).getByTestId(id);
      expect(send).toHaveProp('disabled', false);
      await fireEvent(send, 'composerPress');
      expect(onSend).toHaveBeenCalledTimes(1);
      expect(onCancel).not.toHaveBeenCalled();
      expect(mockSharedShell).toHaveBeenCalledWith(
        expect.objectContaining({
          containerTestID: 'rag-conversation-composer-field',
          nativeGlass: { onLayout: expect.any(Function) },
        }),
      );
    } finally {
      Dimensions.set({ window: original });
    }
  },
);
