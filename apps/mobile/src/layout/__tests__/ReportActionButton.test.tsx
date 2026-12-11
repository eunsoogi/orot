import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { ReportActionButton } from '../ReportActionButton';

type Node = ReturnType<typeof screen.getByRole>;
const any = (node: Node, predicate: (node: Node) => boolean): boolean =>
  predicate(node) ||
  node.children.some(
    child => typeof child !== 'string' && any(child, predicate),
  );
const isChevron = (node: Node) => node.props.symbolName === 'chevron.forward';

test('saved Details has a decorative chevron and one unchanged accessible name', async () => {
  const onPress = jest.fn();
  await render(
    <ReportActionButton label="자세히 보기" forward onPress={onPress} />,
  );
  const button = screen.getByRole('button', { name: '자세히 보기' });
  expect(
    any(
      button,
      node =>
        isChevron(node) && node.props.accessibilityElementsHidden === true,
    ),
  ).toBe(true);
  expect(StyleSheet.flatten(button.props.style).minHeight).toBe(44);
  await fireEvent.press(button);
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('busy keeps its progress slot and hit target but ignores presses', async () => {
  const onPress = jest.fn();
  await render(
    <ReportActionButton
      label="분석 중"
      busy
      forward
      testID="report"
      onPress={onPress}
    />,
  );
  const button = screen.getByRole('button', { name: '분석 중' });
  expect(StyleSheet.flatten(button.props.style).minHeight).toBe(44);
  expect(
    screen.getByTestId('report-progress', { includeHiddenElements: true }),
  ).toBeTruthy();
  expect(any(button, isChevron)).toBe(false);
  expect(button.props.accessibilityState).toEqual({
    busy: true,
    disabled: true,
  });
  await fireEvent.press(button);
  expect(onPress).not.toHaveBeenCalled();
});
