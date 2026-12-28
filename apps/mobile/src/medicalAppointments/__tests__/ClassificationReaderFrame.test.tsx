import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';
import { ClassificationPagedStage } from '../ClassificationPagedStage';
import {
  ClassificationReaderObservationContext,
  useClassificationReaderFrame,
} from '../ClassificationReaderFrame';

test('offers full-window reading rather than overflowing a line into actions', async () => {
  await render(
    <ClassificationReaderObservationContext.Provider
      value={<Text testID="synthetic-reader-observation">fixture only</Text>}
    >
      <ClassificationPagedStage
        documents={['One large line']}
        testID="stage"
        actionTitle="시작"
        actionLabel="분류 시작"
        onAction={jest.fn()}
      />
    </ClassificationReaderObservationContext.Provider>,
  );
  const measure = async (height: number) => {
    await fireEvent(screen.getByTestId('stage'), 'layout', {
      nativeEvent: { layout: { width: 272, height } },
    });
    await fireEvent(
      screen.getByTestId('classification-stage-footer'),
      'layout',
      { nativeEvent: { layout: { height: 44 } } },
    );
    await fireEvent(
      screen.getByTestId('classification-text-measurement', {
        includeHiddenElements: true,
      }),
      'textLayout',
      {
        nativeEvent: { lines: [{ text: 'One large line', height: 100 }] },
      },
    );
  };
  await measure(110);
  const oldTextLayout = screen.getByTestId('classification-text-measurement', {
    includeHiddenElements: true,
  }).props.onTextLayout;
  const oldFooter = screen.getByTestId('classification-stage-footer').props
    .onLayout;
  expect(screen.queryByTestId('synthetic-reader-observation')).toBeNull();
  expect(screen.queryByTestId('classification-page-text')).toBeNull();
  expect(screen.getByTestId('medical-appointment-import')).toHaveProp(
    'accessibilityLabel',
    '전체 화면으로 내용 보기',
  );
  await fireEvent.press(screen.getByTestId('medical-appointment-import'));
  expect(screen.getByTestId('synthetic-reader-observation')).toHaveTextContent(
    'fixture only',
  );
  expect(screen.getByTestId('classification-expanded-reader')).toHaveProp(
    'supportedOrientations',
    ['portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right'],
  );
  expect(screen.getByTestId('classification-close-reader')).toBeEnabled();
  // The new modal deliberately has the same width. Neither the route's
  // delayed line nor footer callback can populate this reader.
  await fireEvent(screen.getByTestId('stage'), 'layout', {
    nativeEvent: { layout: { width: 272, height: 480 } },
  });
  await act(async () => {
    oldTextLayout({
      nativeEvent: { lines: [{ text: 'Stale route text', height: 2000 }] },
    });
    oldFooter({ nativeEvent: { layout: { height: 900 } } });
  });
  expect(screen.queryByTestId('classification-page-text')).toBeNull();
  await measure(480);
  expect(screen.getByText('One large line')).toBeTruthy();
  expect(
    StyleSheet.flatten(
      screen.getByTestId('classification-reader-scroll-content').props.style,
    ).height,
  ).toBe(480);
  expect(screen.getByTestId('medical-appointment-import')).toBeEnabled();
  await act(async () => {
    oldTextLayout({
      nativeEvent: { lines: [{ text: 'Stale route text', height: 2000 }] },
    });
    oldFooter({ nativeEvent: { layout: { height: 900 } } });
  });
  expect(screen.getByTestId('classification-page-text')).toHaveTextContent(
    'One large line',
  );
  expect(
    StyleSheet.flatten(
      screen.getByTestId('classification-reader-scroll-content').props.style,
    ).height,
  ).toBe(480);
  expect(screen.getByTestId('medical-appointment-import')).toBeEnabled();
  // The full reader keeps its measured line and controls in one scroll-owned
  // extent when the physical window is too short; never shrink or hide text.
  await measure(110);
  expect(screen.getByTestId('classification-page-text')).toHaveTextContent(
    'One large line',
  );
  expect(
    screen.getByTestId('classification-page-text').props.numberOfLines,
  ).toBeUndefined();
  expect(
    StyleSheet.flatten(
      screen.getByTestId('classification-reader-scroll-content').props.style,
    ).height,
  ).toBe(196);
  expect(
    StyleSheet.flatten(
      screen.getByTestId('classification-text-viewport').props.style,
    ).height,
  ).toBe(100);
  expect(screen.getByTestId('medical-appointment-import')).toBeEnabled();
  expect(screen.getByTestId('classification-close-reader')).toBeEnabled();
});

let frame!: ReturnType<typeof useClassificationReaderFrame>;
function Harness({
  action,
  documents = ['source'],
}: {
  action: () => void;
  documents?: readonly string[];
}) {
  frame = useClassificationReaderFrame(action, documents);
  return <Text>{frame.expanded ? 'expanded' : 'normal'}</Text>;
}

test('does not start inference until native modal dismissal and dispatches at most once', async () => {
  const action = jest.fn();
  await render(<Harness action={action} />);
  await act(async () => frame.expand());
  await act(async () => {
    frame.execute();
    frame.execute();
  });
  expect(action).not.toHaveBeenCalled();
  expect(frame.closing).toBe(true);
  await act(async () => {
    frame.dismissed();
    frame.dismissed();
  });
  expect(action).toHaveBeenCalledTimes(1);
});

test.each(['cancel', 'unmount', 'action', 'documents'] as const)(
  'revokes queued action after %s',
  async interruption => {
    const action = jest.fn();
    const replacement = jest.fn();
    const view = await render(<Harness action={action} />);
    await act(async () => frame.expand());
    await act(async () => frame.execute());
    const lateDismiss = frame.dismissed;
    if (interruption === 'cancel') await act(async () => frame.close());
    if (interruption === 'unmount') await view.unmount();
    if (interruption === 'action')
      await view.rerender(<Harness action={replacement} />);
    if (interruption === 'documents')
      await view.rerender(
        <Harness action={action} documents={['new source']} />,
      );
    await act(async () => lateDismiss());
    expect(action).not.toHaveBeenCalled();
    expect(replacement).not.toHaveBeenCalled();
  },
);

// Exercise the rendered Modal callbacks, not the hook harness: incorrect prop wiring must fail.
test.each(['primary', 'close', 'requestClose'] as const)(
  'rendered reader waits for dismissal and respects %s',
  async intent => {
    const action = jest.fn();
    await render(
      <ClassificationPagedStage
        documents={['One large line']}
        testID="stage"
        actionTitle="시작"
        actionLabel="분류 시작"
        onAction={action}
      />,
    );
    const measure = async (height: number) => {
      await fireEvent(screen.getByTestId('stage'), 'layout', {
        nativeEvent: { layout: { width: 272, height } },
      });
      await fireEvent(
        screen.getByTestId('classification-stage-footer'),
        'layout',
        {
          nativeEvent: { layout: { height: 44 } },
        },
      );
      await fireEvent(
        screen.getByTestId('classification-text-measurement', {
          includeHiddenElements: true,
        }),
        'textLayout',
        {
          nativeEvent: { lines: [{ text: 'One large line', height: 100 }] },
        },
      );
    };
    await measure(110);
    await fireEvent.press(screen.getByTestId('medical-appointment-import'));
    await measure(480);
    expect(screen.queryByTestId('synthetic-reader-observation')).toBeNull();
    const modal = screen.getByTestId('classification-expanded-reader');
    expect(modal).toHaveProp('visible', true);
    const dismiss = modal.props.onDismiss;
    expect(action).not.toHaveBeenCalled();
    if (intent === 'primary') {
      await fireEvent.press(screen.getByTestId('medical-appointment-import'));
    } else if (intent === 'close') {
      await fireEvent.press(screen.getByTestId('classification-close-reader'));
    } else {
      await fireEvent(modal, 'requestClose');
    }
    expect(action).not.toHaveBeenCalled();
    // Native timing is not simulated here; only production callback wiring and ordering are proved.
    // RN's Jest Modal removes its host once visible=false; retain the actual registered callback.
    expect(screen.queryByTestId('classification-expanded-reader')).toBeNull();
    await act(async () => {
      dismiss();
      dismiss();
    });
    expect(action).toHaveBeenCalledTimes(intent === 'primary' ? 1 : 0);
  },
);
