import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { ClassificationPagedStage } from '../ClassificationPagedStage';

const line = (text: string, height: number) => ({ text, height });

test('short expanded reader keeps every original line, document and direction reachable', async () => {
  const first = ['First source line', 'Second source line'];
  const second = ['Third source line'];
  const onAction = jest.fn();
  const settings = jest.fn();
  await render(
    <ClassificationPagedStage
      documents={[first.join('\n'), second.join('\n')]}
      testID="stage"
      actionTitle="시작"
      actionLabel="분류 시작"
      onAction={onAction}
      disabled
      supplementaryAction={{
        title: 'Settings',
        onPress: settings,
        testID: 'classification-reader-settings',
      }}
    />,
  );
  let width = 272;
  const measure = async (texts: readonly string[]) => {
    await fireEvent(screen.getByTestId('stage'), 'layout', {
      nativeEvent: { layout: { width, height: 110 } },
    });
    await fireEvent(
      screen.getByTestId('classification-stage-footer'),
      'layout',
      {
        nativeEvent: { layout: { height: 80 } },
      },
    );
    await fireEvent(
      screen.getByTestId('classification-text-measurement', {
        includeHiddenElements: true,
      }),
      'textLayout',
      { nativeEvent: { lines: texts.map(text => line(text, 100)) } },
    );
  };
  const primary = () => screen.getByTestId('medical-appointment-import');
  const page = () => screen.getByTestId('classification-page-text');
  const next = () => screen.getByTestId('medical-appointment-next-result');
  const previous = () =>
    screen.getByTestId('medical-appointment-previous-result');

  await measure(first);
  expect(screen.queryByTestId('classification-page-text')).toBeNull();
  expect(primary()).toHaveProp('accessibilityLabel', '전체 화면으로 내용 보기');
  await fireEvent.press(primary());
  await fireEvent(screen.getByTestId('stage'), 'layout', {
    nativeEvent: { layout: { width, height: 110 } },
  });
  // A current line alone must not admit the page before its visible footer
  // belongs to the same measured surface.
  await fireEvent(
    screen.getByTestId('classification-text-measurement', {
      includeHiddenElements: true,
    }),
    'textLayout',
    { nativeEvent: { lines: first.map(text => line(text, 100)) } },
  );
  expect(screen.queryByTestId('classification-page-text')).toBeNull();
  expect(next()).toBeDisabled();
  expect(primary()).toBeDisabled();
  width = 273;
  await fireEvent(screen.getByTestId('stage'), 'layout', {
    nativeEvent: { layout: { width, height: 110 } },
  });
  await fireEvent(screen.getByTestId('classification-stage-footer'), 'layout', {
    nativeEvent: { layout: { height: 80 } },
  });
  const measurement = screen.getByTestId('classification-text-measurement', {
    includeHiddenElements: true,
  });
  const ancestors: unknown[] = [];
  for (let parent = measurement.parent; parent; parent = parent.parent)
    ancestors.push(parent.props.testID);
  expect(ancestors).toContain('classification-reader-measurement-owner');
  expect(ancestors).not.toContain('classification-text-viewport');
  const ownerStyle = StyleSheet.flatten(
    screen.getByTestId('classification-reader-measurement-owner', {
      includeHiddenElements: true,
    }).props.style,
  );
  expect(ownerStyle).toMatchObject({ position: 'absolute', left: 0, right: 0 });
  expect(ownerStyle.height).toBeUndefined();
  expect(measurement.props.numberOfLines).toBeUndefined();
  expect(
    StyleSheet.flatten(
      screen.getByTestId('classification-text-viewport').props.style,
    ).height,
  ).toBe(0);
  expect(screen.queryByTestId('classification-page-text')).toBeNull();
  expect(next()).toBeDisabled();
  expect(primary()).toBeDisabled();
  expect(screen.getByTestId('classification-close-reader')).toBeEnabled();
  expect(measurement.props.children).toBe(first.join('\n'));
  await fireEvent.press(next());
  expect(
    screen.getByTestId('classification-text-measurement', {
      includeHiddenElements: true,
    }).props.children,
  ).toBe(first.join('\n'));
  await measure(first);
  expect(screen.getByTestId('classification-reader-scroll')).toBeTruthy();
  expect(page()).toHaveTextContent(first[0]);
  expect(previous()).toBeDisabled();
  expect(primary()).toBeDisabled();
  await fireEvent.press(next());
  expect(page()).toHaveTextContent(first[1]);
  await fireEvent.press(next());
  await measure(second);
  expect(page()).toHaveTextContent(second[0]);
  expect(next()).toBeDisabled();
  await fireEvent.press(previous());
  await measure(first);
  expect(page()).toHaveTextContent(first[1]);
  await fireEvent.press(previous());
  expect(page()).toHaveTextContent(first[0]);
  expect(screen.getByTestId('classification-close-reader')).toBeEnabled();
  await fireEvent.press(screen.getByTestId('classification-reader-settings'));
  expect(settings).toHaveBeenCalledTimes(1);
  expect(onAction).not.toHaveBeenCalled();
});
