import { fireEvent, render, screen } from '@testing-library/react-native';
import { appColors } from '../../layout/appColors';
import { appRadii } from '../../layout/appRadii';
import { AutoGrowingQuestionInput } from '../AutoGrowingQuestionInput';

/** Synthetic layout events cover wiring, not UIKit wrapping or Dynamic Type geometry. */
test.each([140, 500])(
  'fits the independent text layout and preserves editing in the shared pill at width %s',
  async width => {
    const onChangeText = jest.fn();
    const { rerender } = await render(
      <AutoGrowingQuestionInput
        testID="synthetic-growing-question"
        value="합성 긴 질문의 마지막 문장입니다."
        onChangeText={onChangeText}
        style={{ minHeight: 44, padding: 12, fontSize: 16 }}
      />,
    );
    const input = screen.getByTestId('synthetic-growing-question');
    const mirror = screen.getByTestId(
      'synthetic-growing-question-measurement',
      {
        includeHiddenElements: true,
      },
    );
    const field = screen.getByTestId('synthetic-growing-question-field');
    expect(field).toHaveStyle({ borderRadius: appRadii.full });
    expect(field).not.toHaveStyle({ borderWidth: 1 });
    expect(field).toContainElement(input);
    expect(field).toContainElement(mirror);
    expect(input.props.multiline).toBe(true);
    expect(input.props.scrollEnabled).toBe(false);
    expect(mirror.props.accessibilityElementsHidden).toBe(true);
    expect(mirror.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(mirror.props.children).toBe(input.props.value);
    await fireEvent(mirror, 'layout', {
      nativeEvent: { layout: { width, height: 701.2 } },
    });
    expect(input).toHaveStyle({
      height: 702,
      minHeight: 44,
      padding: 12,
      lineHeight: 24,
    });
    await fireEvent.changeText(input, '짧은 질문');
    expect(onChangeText).toHaveBeenCalledWith('짧은 질문');
    await rerender(
      <AutoGrowingQuestionInput
        testID="synthetic-growing-question"
        value="짧은 질문"
        onChangeText={onChangeText}
        style={{ minHeight: 44, padding: 12, fontSize: 16 }}
      />,
    );
    expect(mirror.props.children).toBe('짧은 질문');
    expect(input.props.value).toBe('짧은 질문');
    await fireEvent(mirror, 'layout', {
      nativeEvent: { layout: { width, height: 80 } },
    });
    expect(input).toHaveStyle({ height: 80 });
    await fireEvent(mirror, 'layout', {
      nativeEvent: { layout: { width, height: NaN } },
    });
    expect(input).toHaveStyle({ height: 80 });
  },
);

test('keeps the exact native input properties while question editing becomes unavailable', async () => {
  const onChangeText = jest.fn();
  const onFocus = jest.fn();
  const onBlur = jest.fn();
  const onSelectionChange = jest.fn();
  const selection = { start: 1, end: 4 };
  const nativeProps = {
    testID: 'synthetic-visit-native-props',
    accessibilityLabel: 'Synthetic visit question',
    allowFontScaling: true,
    maxFontSizeMultiplier: 2.4,
    autoComplete: 'off' as const,
    textContentType: 'none' as const,
    keyboardType: 'default' as const,
    submitBehavior: 'newline' as const,
    inputAccessoryViewID: 'synthetic-visit-question-accessory',
    value: '합성 질문\nLatin',
    selection,
    onChangeText,
    onFocus,
    onBlur,
    onSelectionChange,
    style: { minHeight: 48, fontSize: 14, color: appColors.secondary },
  };
  const { rerender } = await render(
    <AutoGrowingQuestionInput {...nativeProps} editable />,
  );
  const input = screen.getByTestId(nativeProps.testID);
  const measurement = screen.getByTestId(`${nativeProps.testID}-measurement`, {
    includeHiddenElements: true,
  });
  expect(screen.getAllByTestId(nativeProps.testID)).toHaveLength(1);
  expect(input.props).toMatchObject({
    ...nativeProps,
    style: expect.any(Array),
    editable: true,
    multiline: true,
    scrollEnabled: false,
  });
  expect(input).toHaveStyle({ ...nativeProps.style, lineHeight: 21 });
  expect(measurement.props).toMatchObject({
    allowFontScaling: true,
    maxFontSizeMultiplier: 2.4,
    accessibilityElementsHidden: true,
    importantForAccessibility: 'no-hide-descendants',
  });

  await fireEvent.changeText(input, '수정된 질문');
  expect(onChangeText).toHaveBeenCalledWith('수정된 질문');
  const selectionEvent = { nativeEvent: { selection: { start: 2, end: 5 } } };
  await fireEvent(input, 'selectionChange', selectionEvent);
  expect(onSelectionChange).toHaveBeenCalledWith(selectionEvent);
  await fireEvent(input, 'focus');
  await fireEvent(input, 'blur');
  expect(onFocus).toHaveBeenCalledTimes(1);
  expect(onBlur).toHaveBeenCalledTimes(1);

  await rerender(
    <AutoGrowingQuestionInput {...nativeProps} editable={false} />,
  );
  expect(screen.getByTestId(nativeProps.testID).props).toMatchObject({
    editable: false,
    value: nativeProps.value,
    selection,
    inputAccessoryViewID: nativeProps.inputAccessoryViewID,
  });
});
