import { act, renderHook } from '@testing-library/react-native';
import type { RecentRecordEntry } from '../RecordsRecentTimeline';
import { useRecentMergeAnchor } from '../useRecentMergeAnchor';

let mockOffset = 0;
let mockTouch = 0;
let mockContent = {};
let mockViewportY = 20;
let mockWidth = 360;
const mockApply = jest.fn();
const mockFocusedOrdinal = jest.fn<
  Promise<number | null>,
  [number | null, readonly number[]]
>();
const mockScroll = {
  readViewport: () => ({
    offset: mockOffset,
    content: mockContent,
    x: 0,
    y: mockViewportY,
    width: mockWidth,
    height: 180,
  }),
  capture: (yieldToNewTouch: boolean) => {
    const sampled = mockOffset;
    const touch = mockTouch;
    return (owns: () => boolean, delta = 0) => {
      requestAnimationFrame(() => {
        if (
          owns() &&
          (!yieldToNewTouch || touch === mockTouch) &&
          Math.abs(mockOffset - sampled) <= 1
        )
          mockApply(sampled + delta);
      });
    };
  },
};
jest.mock('../../navigation/NavigationRouteScrollView', () => ({
  useNavigationRouteScrollPosition: () => mockScroll,
}));
jest.mock('../../navigation/navigationContentFrame', () => ({
  useNavigationContentFrame: () => ({
    viewportFrame: { y: 20, x: 0, height: 180, width: 360 },
    availableContentFrame: { y: 30, x: 0, height: 170, width: mockWidth },
  }),
}));
jest.mock('../recentRecordNativeFocus', () => ({
  focusedRecentRecordOrdinal: (scope: number | null, tags: readonly number[]) =>
    mockFocusedOrdinal(scope, tags),
}));

function entry(id: string): RecentRecordEntry {
  return { id, kind: 'medical_document' } as RecentRecordEntry;
}

test.each([
  'settled',
  'focused second row',
  'slow unrelated row',
  'new touch',
  'offset moved',
  'content replaced',
  'geometry moved',
  'geometry changed at merge',
  'row gone',
  'inactive',
] as const)(
  'retains the same native row at the scrolled position: %s',
  async mode => {
    mockOffset = mockTouch = 0;
    mockContent = {};
    mockViewportY = 20;
    mockWidth = 360;
    mockApply.mockClear();
    jest.useFakeTimers();
    mockFocusedOrdinal
      .mockReset()
      .mockResolvedValue(mode === 'focused second row' ? 1 : null);
    jest
      .spyOn(require('react-native'), 'findNodeHandle')
      .mockImplementation(
        node => (node as { nativeTag?: number } | null)?.nativeTag ?? null,
      );
    try {
      const anchor = entry('already-visible');
      const other = entry('other-row');
      const newRow = entry('ready-second-stream');
      const records = [other, anchor];
      let y = 140;
      let focusedY = 165;
      const pending: (() => void)[] = [];
      const makeNode = (
        nativeTag: number,
        position: () => number,
        hold = false,
      ) => ({
        nativeTag,
        measureLayout(
          _parent: object,
          done: (x: number, y: number, width: number, height: number) => void,
        ) {
          const measured = position();
          if (hold) pending.push(() => done(0, measured, 100, 40));
          else done(0, measured, 100, 40);
        },
      });
      const view = await renderHook(
        (props: {
          records: RecentRecordEntry[];
          provisional: boolean;
          ready: boolean;
        }) =>
          useRecentMergeAnchor(props.records, props.provisional, props.ready),
        { initialProps: { ready: false, provisional: true, records } },
      );
      function attach(
        record: RecentRecordEntry,
        node: ReturnType<typeof makeNode> | null,
      ) {
        const ref = view.result.current.refFor(record);
        ref(node as unknown as Parameters<typeof ref>[0]);
      }
      attach(
        other,
        makeNode(
          1,
          () => (mode === 'focused second row' ? y : 0),
          mode === 'slow unrelated row',
        ),
      );
      attach(
        anchor,
        makeNode(2, () => (mode === 'focused second row' ? focusedY : y)),
      );
      view.result.current.scope.current = {
        nativeTag: 3,
      } as unknown as typeof view.result.current.scope.current;
      await view.rerender({ ready: true, provisional: true, records });
      expect(pending).toHaveLength(mode === 'slow unrelated row' ? 1 : 0);
      // Scroll offset changes without any new layout sample; the old window
      // coordinates would be stale, but measuring against inner content is not.
      mockOffset = 120;
      mockTouch++;
      y = 200;
      focusedY = 255;
      if (mode === 'geometry changed at merge') {
        mockViewportY += 10;
        mockWidth -= 80;
      }
      await view.rerender({
        ready: true,
        provisional: false,
        records: [newRow, ...records],
      });
      if (mode === 'inactive')
        await view.rerender({
          ready: false,
          provisional: false,
          records: [newRow, ...records],
        });
      await act(async () => {
        if (mode === 'new touch') mockTouch++;
        if (mode === 'offset moved') mockOffset += 30;
        if (mode === 'content replaced') mockContent = {};
        if (mode === 'geometry moved') mockViewportY += 10;
        if (mode === 'row gone') attach(anchor, null);
        for (const resume of pending) resume();
        await jest.runAllTimersAsync();
      });
      if (mode === 'settled' || mode === 'slow unrelated row') {
        expect(mockApply).toHaveBeenCalledTimes(1);
        expect(mockApply).toHaveBeenCalledWith(180);
      } else if (mode === 'focused second row') {
        expect(mockFocusedOrdinal).toHaveBeenCalledWith(3, [1, 2]);
        expect(mockApply).toHaveBeenCalledTimes(1);
        expect(mockApply).toHaveBeenCalledWith(210);
      } else expect(mockApply).not.toHaveBeenCalled();
    } finally {
      jest.restoreAllMocks();
      jest.useRealTimers();
    }
  },
);
