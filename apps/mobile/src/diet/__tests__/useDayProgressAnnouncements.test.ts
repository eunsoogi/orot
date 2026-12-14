import { act, renderHook } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { useDayProgressAnnouncements } from '../useDayProgressAnnouncements';

test('announces the latest batch at intervals without repeating stalled progress or speaking after cancellation', async () => {
  jest.useFakeTimers();
  const speak = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {});
  try {
    const view = await renderHook(
      ({ sending, count }: { sending: boolean; count: number }) =>
        useDayProgressAnnouncements(sending, count, 12),
      { initialProps: { sending: true, count: 0 } },
    );
    const advance = async (ms: number) =>
      act(async () => {
        jest.advanceTimersByTime(ms);
      });
    await advance(3000);
    await view.rerender({ sending: true, count: 3 });
    expect(speak).not.toHaveBeenCalled();
    await advance(2000);
    expect(speak).toHaveBeenCalledWith('사진 분류 중, 12장 중 3장 완료');
    await advance(5000);
    expect(speak).toHaveBeenCalledTimes(1);
    await view.rerender({ sending: true, count: 6 });
    await advance(5000);
    expect(speak).toHaveBeenLastCalledWith('사진 분류 중, 12장 중 6장 완료');
    await view.rerender({ sending: false, count: 9 });
    await advance(10000);
    expect(speak).toHaveBeenCalledTimes(2);
  } finally {
    speak.mockRestore();
    jest.useRealTimers();
  }
});
