import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { ClassificationPagedStage } from '../ClassificationPagedStage';

test('reopened reader rejects delayed measurements from the previous owner', async () => {
  const copy = {
    title: 'Synthetic title',
    supporting: 'Synthetic support',
    privacy: 'Synthetic privacy',
    warning: 'Synthetic warning',
  };
  const document = Object.values(copy).join('\n\n');
  const action = jest.fn();
  const stage = (hideAction = false) => (
    <ClassificationPagedStage
      documents={[document]}
      caption={copy}
      testID="stage"
      actionTitle="시작"
      actionLabel="분류 시작"
      onAction={action}
      hideAction={hideAction}
    />
  );
  const view = await render(stage());
  const primary = () => screen.getByTestId('medical-appointment-import');
  const node = (id: string) =>
    screen.getByTestId(id, { includeHiddenElements: true });
  const layout = (id: string, height: number) =>
    fireEvent(node(id), 'layout', {
      nativeEvent: { layout: { width: 272, height } },
    });
  const lines = (text: string, height: number) => ({
    nativeEvent: { lines: [{ text, height }] },
  });
  const measureRoute = async () => {
    await layout('stage', 110);
    await layout('classification-stage-footer', 80);
    await layout('classification-caption-measurement', 400);
    await fireEvent(
      node('classification-text-measurement'),
      'textLayout',
      lines(document, 140),
    );
    expect(primary()).toHaveProp(
      'accessibilityLabel',
      '전체 화면으로 내용 보기',
    );
  };
  await measureRoute();
  await fireEvent.press(primary());
  await layout('stage', 480);
  await layout('classification-stage-footer', 80);
  await layout('classification-caption-measurement', 400);
  await fireEvent(
    node('classification-text-measurement'),
    'textLayout',
    lines(document, 140),
  );
  const oldStage = node('stage').props.onLayout;
  const oldFooter = node('classification-stage-footer').props.onLayout;
  const oldCaption = node('classification-caption-measurement').props.onLayout;
  const oldText = node('classification-text-measurement').props.onTextLayout;
  expect(screen.getByTestId('classification-page-text')).toHaveTextContent(
    document,
    { normalizer: value => value },
  );

  const emitRetiredMeasurements = () =>
    act(async () => {
      oldStage({ nativeEvent: { layout: { width: 1000, height: 900 } } });
      oldFooter({ nativeEvent: { layout: { height: 900 } } });
      oldCaption({ nativeEvent: { layout: { height: 1 } } });
      oldText(lines('Stale modal line', 2000));
    });
  const dismiss = screen.getByTestId('classification-expanded-reader').props
    .onDismiss;
  await fireEvent.press(screen.getByTestId('classification-close-reader'));
  await act(async () => dismiss());
  await measureRoute();
  await emitRetiredMeasurements();
  expect(primary()).toHaveProp('accessibilityLabel', '전체 화면으로 내용 보기');
  expect(screen.queryByTestId('classification-page-text')).toBeNull();
  expect(
    screen.queryByTestId('classification-confirmation-caption'),
  ).toBeNull();
  await fireEvent.press(primary());
  await layout('stage', 110);
  await emitRetiredMeasurements();
  expect(screen.queryByTestId('classification-page-text')).toBeNull();
  expect(
    screen.queryByTestId('classification-confirmation-caption'),
  ).toBeNull();
  await layout('classification-stage-footer', 80);
  await layout('classification-caption-measurement', 400);
  await fireEvent(
    node('classification-text-measurement'),
    'textLayout',
    lines(document, 140),
  );
  expect(
    StyleSheet.flatten(
      screen.getByTestId('classification-reader-scroll-content').props.style,
    ).height,
  ).toBe(272);
  expect(screen.getByTestId('classification-page-text')).toHaveTextContent(
    document,
    { normalizer: value => value },
  );
  await emitRetiredMeasurements();
  expect(
    StyleSheet.flatten(
      screen.getByTestId('classification-reader-scroll-content').props.style,
    ).height,
  ).toBe(272);
  expect(screen.getByTestId('classification-page-text')).toHaveTextContent(
    document,
    { normalizer: value => value },
  );
  expect(screen.queryByText('Stale modal line')).toBeNull();
  expect(screen.getByTestId('medical-appointment-import')).toBeEnabled();
  expect(screen.getByTestId('classification-close-reader')).toBeEnabled();
  await layout('stage', 480);
  expect(
    StyleSheet.flatten(
      screen.getByTestId('classification-reader-scroll-content').props.style,
    ).height,
  ).toBe(480);
  await view.rerender(stage(true));
  expect(screen.queryByTestId('medical-appointment-import')).toBeNull();
  expect(screen.getByTestId('classification-page-text')).toHaveTextContent(
    document,
    { normalizer: value => value },
  );
  expect(action).not.toHaveBeenCalled();
});
