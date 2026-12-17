import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet, TextInput } from 'react-native';
import { appColorPalettes, appColors } from '../appColors';
import { appRadii } from '../appRadii';
import { PillTextInput, PillTextInputShell } from '../PillTextInput';

test('keeps secure single-line callers on the unmodified borderless field', async () => {
  const change = jest.fn();
  await render(
    <PillTextInput
      containerTestID="field"
      testID="input"
      secureTextEntry
      autoCapitalize="none"
      autoCorrect={false}
      keyboardType="ascii-capable"
      onChangeText={change}
    />,
  );
  const shell = screen.getByTestId('field');
  const input = within(shell).getByTestId('input');
  expect(shell).toHaveStyle({
    borderRadius: appRadii.full,
    backgroundColor: appColors.surface,
    minHeight: 44,
  });
  expect(StyleSheet.flatten(shell.props.style).borderWidth).toBeUndefined();
  expect(input).toHaveProp('secureTextEntry', true);
  expect(input).toHaveProp('autoCapitalize', 'none');
  expect(input).toHaveProp('autoCorrect', false);
  expect(input).toHaveProp('keyboardType', 'ascii-capable');
  expect(input.props.multiline).toBeUndefined();
  await fireEvent.changeText(input, 'synthetic secret');
  expect(change).toHaveBeenCalledWith('synthetic secret');
});

test('bounded multiline native input keeps callbacks and an opt-in focus mark', async () => {
  const size = jest.fn();
  const focus = jest.fn();
  const change = jest.fn();
  const view = (focused: boolean) => (
    <PillTextInput
      containerTestID="field"
      testID="input"
      tone="background"
      multiline
      multilineMinHeight={88}
      multilineMaxHeight={180}
      onContentSizeChange={size}
      onFocus={focus}
      onChangeText={change}
      focused={focused}
    />
  );
  const mounted = await render(view(false));
  const input = screen.getByTestId('input');
  expect(input).toHaveStyle({
    minHeight: 88,
    maxHeight: 180,
    textAlignVertical: 'top',
  });
  expect(StyleSheet.flatten(input.props.style).height).toBeUndefined();
  await fireEvent(input, 'focus');
  await fireEvent(input, 'contentSizeChange', {
    nativeEvent: { contentSize: { width: 300, height: 123 } },
  });
  await fireEvent.changeText(input, 'first line\nsecond line');
  expect(focus).toHaveBeenCalledTimes(1);
  expect(size).toHaveBeenCalledTimes(1);
  expect(change).toHaveBeenCalledWith('first line\nsecond line');
  await mounted.rerender(view(true));
  expect(screen.getByTestId('input')).toBe(input);
  const shell = screen.getByTestId('field');
  expect(shell).toHaveStyle({ backgroundColor: appColors.primarySoft });
  expect(shell.children[0]).toHaveProp('pointerEvents', 'none');
  expect(shell.children[0]).toHaveStyle({
    position: 'absolute',
    width: 2,
    backgroundColor: appColors.primaryText,
  });
});

test('the shell neither replaces nor styles the specialized native input', async () => {
  await render(
    <PillTextInputShell containerTestID="field">
      <TextInput multiline testID="raw" style={{ height: 94 }} />
    </PillTextInputShell>,
  );
  expect(within(screen.getByTestId('field')).getByTestId('raw')).toHaveStyle({
    height: 94,
  });
});

/** Relative contrast of the actual semantic palette colors. */
function luminance(hex: string) {
  const channels = Array.from(hex.slice(1).matchAll(/../g), ([c]) => {
    const value = Number.parseInt(c, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(a: string, b: string) {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

test.each(['light', 'dark'] as const)(
  '%s palette preserves focused text and indicator contrast',
  scheme => {
    const colors = appColorPalettes[scheme];
    expect(contrast(colors.text, colors.primarySoft)).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(
      contrast(colors.primaryText, colors.primarySoft),
    ).toBeGreaterThanOrEqual(3);
  },
);
