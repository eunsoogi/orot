import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet, Text, TextInput } from 'react-native';
import { appColorPalettes, appColors } from '../appColors';
import { appRadii } from '../appRadii';
import { appFontSizes } from '../appTypography';
import { PillTextInput, PillTextInputShell } from '../PillTextInput';

test('keeps secure single-line callers on the unmodified borderless field', async () => {
  const change = jest.fn();
  await render(
    <PillTextInput
      containerTestID="field"
      testID="input"
      secureTextEntry
      textContentType="password"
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
    paddingHorizontal: 16,
  });
  expect(input).toHaveStyle({
    padding: 0,
    minHeight: 44,
    fontSize: appFontSizes.body,
  });
  expect(StyleSheet.flatten(input.props.style).lineHeight).toBeUndefined();
  expect(StyleSheet.flatten(shell.props.style).borderWidth).toBeUndefined();
  expect(input).toHaveProp('secureTextEntry', true);
  expect(input).toHaveProp('textContentType', 'password');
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
    paddingVertical: 10,
    fontSize: appFontSizes.body,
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
  '%s palette preserves focused, body, and placeholder text contrast',
  scheme => {
    const colors = appColorPalettes[scheme];
    expect(contrast(colors.text, colors.primarySoft)).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(
      contrast(colors.primaryText, colors.primarySoft),
    ).toBeGreaterThanOrEqual(3);
    for (const fg of [colors.text, colors.secondary]) {
      for (const bg of [colors.surface, colors.background]) {
        expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
      }
    }
  },
);

test.each([
  ['한글 비서', 'default', false],
  ['Assistant name', 'default', false],
  ['검색어', 'web-search', true],
  ['250', 'decimal-pad', true],
] as const)(
  'single-line %s uses native metrics, keeps selection and companion spacing',
  async (value, keyboardType, companion) => {
    await render(
      <PillTextInput
        containerTestID="field"
        testID="input"
        value={value}
        keyboardType={keyboardType}
        selection={{ start: 1, end: 2 }}
        maxFontSizeMultiplier={2}
        leading={companion ? <Text testID="companion">·</Text> : undefined}
      />,
    );
    const shell = screen.getByTestId('field');
    const input = within(shell).getByTestId('input');
    expect(shell).toHaveStyle({
      paddingHorizontal: 16,
      gap: 8,
      alignItems: 'center',
    });
    expect(input).toHaveProp('value', value);
    expect(input).toHaveProp('keyboardType', keyboardType);
    expect(input).toHaveProp('selection', { start: 1, end: 2 });
    expect(input).toHaveProp('maxFontSizeMultiplier', 2);
    expect(StyleSheet.flatten(input.props.style)).toMatchObject({
      minHeight: 44,
      padding: 0,
    });
    expect(StyleSheet.flatten(input.props.style).lineHeight).toBeUndefined();
    expect(StyleSheet.flatten(input.props.style).textAlign).toBeUndefined();
    expect(Boolean(within(shell).queryByTestId('companion'))).toBe(companion);
  },
);
