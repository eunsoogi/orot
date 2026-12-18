import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet, type TextInputProps } from 'react-native';
import { ConversationComposer } from '../ConversationComposer';

const mockSharedEditing = jest.fn();
jest.mock('../../layout/PillTextInput', () => {
  const actual = jest.requireActual('../../layout/PillTextInput');
  return {
    ...actual,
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
