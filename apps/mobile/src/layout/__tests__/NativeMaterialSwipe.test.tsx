import { fireEvent, render, screen } from '@testing-library/react-native';
import { PanResponder, Text } from 'react-native';
import { NativeMaterialSwipe } from '../NativeMaterialSwipe';

test('native dispatch stays with the owning callbacks and ignores disabled or invalid actions', async () => {
  const remove = jest.fn();
  const share = jest.fn();
  const reveal = jest.fn();
  const actions = [
    {
      caption: 'Share',
      label: 'Share recording',
      symbol: 'square.and.arrow.up',
      tone: 'primary' as const,
      testID: 'share',
      onPress: share,
    },
    {
      label: 'Delete recording',
      symbol: 'trash',
      tone: 'destructive' as const,
      testID: 'delete',
      onPress: remove,
    },
  ];
  const props = {
    actions,
    revealed: false,
    onRevealedChange: reveal,
    testID: 'row',
  };
  const view = await render(
    <NativeMaterialSwipe {...props} disabled={false}>
      <Text>Original row</Text>
    </NativeMaterialSwipe>,
  );
  const row = screen.getByTestId('row');
  expect(screen.getByText('Original row')).toBeTruthy();
  expect(row.props.materialActions).toEqual([
    {
      caption: 'Share',
      label: 'Share recording',
      symbol: 'square.and.arrow.up',
      tone: 'primary',
      testID: 'share',
    },
    {
      caption: '삭제',
      label: 'Delete recording',
      symbol: 'trash',
      tone: 'destructive',
      testID: 'delete',
    },
  ]);
  await fireEvent(row, 'materialSwipeReveal', {
    nativeEvent: { revealed: true },
  });
  expect(reveal).toHaveBeenCalledWith(true);
  expect(share).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  await fireEvent(row, 'materialSwipeAction', {
    nativeEvent: { index: 1, actionID: 'delete' },
  });
  expect(remove).toHaveBeenCalledTimes(1);
  await fireEvent(row, 'materialSwipeAction', {
    nativeEvent: { index: 0, actionID: 'delete' },
  });
  expect(share).not.toHaveBeenCalled();
  await fireEvent(row, 'materialSwipeAction', {
    nativeEvent: { index: 100, actionID: 'delete' },
  });
  expect(share).not.toHaveBeenCalled();
  await view.rerender(
    <NativeMaterialSwipe {...props} disabled>
      <Text>Original row</Text>
    </NativeMaterialSwipe>,
  );
  await fireEvent(screen.getByTestId('row'), 'materialSwipeAction', {
    nativeEvent: { index: 0, actionID: 'share' },
  });
  expect(share).not.toHaveBeenCalled();
});

test('native swipe takes React presses only during a horizontal single-finger drag', async () => {
  const responder = jest.spyOn(PanResponder, 'create');
  try {
    const props = {
      actions: [],
      revealed: false,
      onRevealedChange: jest.fn(),
      testID: 'row',
    };
    const view = await render(
      <NativeMaterialSwipe {...props} disabled={false}>
        <Text>Original row</Text>
      </NativeMaterialSwipe>,
    );
    const shouldTakePress = (
      dx: number,
      dy: number,
      numberActiveTouches = 1,
    ) => {
      const config = responder.mock.lastCall![0];
      const claim = config.onMoveShouldSetPanResponderCapture!;
      return claim(
        {} as Parameters<typeof claim>[0],
        { dx, dy, numberActiveTouches } as Parameters<typeof claim>[1],
      );
    };
    expect(shouldTakePress(-30, 2)).toBe(true);
    expect(shouldTakePress(30, 2)).toBe(true);
    expect(shouldTakePress(4, 0)).toBe(false);
    expect(shouldTakePress(15, 30)).toBe(false);
    expect(shouldTakePress(-30, 2, 2)).toBe(false);
    await view.rerender(
      <NativeMaterialSwipe {...props} disabled>
        <Text>Original row</Text>
      </NativeMaterialSwipe>,
    );
    expect(shouldTakePress(-30, 2)).toBe(false);
  } finally {
    responder.mockRestore();
  }
});
