import { act, renderHook } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import {
  dayClassificationPercent,
  useDayProgressAnnouncements,
} from '../useDayProgressAnnouncements';

test('computes clamped floor percentage for inline progress', () => {
  expect(dayClassificationPercent(0, 0)).toBe(0);
  expect(dayClassificationPercent(0, 4)).toBe(0);
  expect(dayClassificationPercent(1, 3)).toBe(33);
  expect(dayClassificationPercent(3, 4)).toBe(75);
  expect(dayClassificationPercent(5, 4)).toBe(100);
});

test('announces the latest batch percentage at 5s intervals without repeating stalled progress or speaking after cancellation', async () => {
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
    expect(speak).toHaveBeenCalledWith('사진 분류 중, 25% 완료 (12장 중 3장)');
    await advance(5000);
    expect(speak).toHaveBeenCalledTimes(1);
    await view.rerender({ sending: true, count: 6 });
    await advance(5000);
    expect(speak).toHaveBeenLastCalledWith(
      '사진 분류 중, 50% 완료 (12장 중 6장)',
    );
    await view.rerender({ sending: false, count: 9 });
    await advance(10000);
    expect(speak).toHaveBeenCalledTimes(2);
  } finally {
    speak.mockRestore();
    jest.useRealTimers();
  }
});
