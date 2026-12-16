import '../../../test-support/mocks/hiddenSymbols';
import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  PanResponder,
  Platform,
  PlatformColor,
  StyleSheet,
} from 'react-native';
import { MaterialLibraryScreen } from '../../layout/MaterialLibraryRows';
import { hubSpacing } from '../../layout/hubSpacing';
import { swipeActionIconTileLaneWidth } from '../../layout/SwipeActionIconTiles';
import { SavedMemorySwipeRow } from '../SavedMemorySwipeRow';
import type { HistorySavedMemory } from '../unifiedSavedMemories';

let mockWidth = 320;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: mockWidth, height: 758, scale: 2, fontScale: 1 }),
}));

const row: HistorySavedMemory = {
  sourceKind: 'manual_history',
  id: 'manual-history:manual-history-synthetic',
  createdAt: 0,
  text: '합성 제목\n줄바꿈이 있는 합성 기록',
  record: {
    id: 'manual-history-synthetic',
    kind: 'note',
    title: '합성 제목',
    details: '줄바꿈이 있는 합성 기록',
    recordedAt: '2026-01-02T00:00:00Z',
    effectiveDate: { status: 'unknown' },
    provenance: { origin: 'user_reported' },
    reviewState: { status: 'unreviewed' },
  },
};
const surface = 'saved-memory-swipe-' + row.id;
const action = (name: string) => 'saved-memory-' + name + '-' + row.id;

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

// Exercise the shared animated geometry. Native row layout needs a UIKit host.
test.each([320, 834])(
  'a %i pt host progressively reveals two independent icons behind the Memory face',
  async width => {
    mockWidth = width;
    jest.replaceProperty(Platform, 'OS', 'android');
    jest.useFakeTimers();
    const pan = jest.spyOn(PanResponder, 'create');
    const share = jest.fn();
    const remove = jest.fn();
    const open = jest.fn();
    const target = { row, attachment: 'fixture', share: jest.fn() };
    function Host() {
      const [revealed, setRevealed] = useState(false);
      return (
        <MaterialLibraryScreen style={{ width }} testID="width">
          <SavedMemorySwipeRow
            enabled
            divider
            row={row}
            share={target}
            disabled={false}
            revealed={revealed}
            onReveal={setRevealed}
            onShare={share}
            onDelete={remove}
            onOpen={open}
          />
        </MaterialLibraryScreen>
      );
    }
    await render(<Host />);
    const handlers = pan.mock.lastCall![0];
    type Pan = Parameters<NonNullable<typeof handlers.onPanResponderMove>>;
    const motion = (dx: number): Pan => [
      {} as Pan[0],
      { dx, dy: 0, numberActiveTouches: 1 } as Pan[1],
    ];
    const part = (name: string) =>
      screen.getByTestId(surface + '-' + name, { includeHiddenElements: true });
    const lane = swipeActionIconTileLaneWidth(2);
    const gutter = width === 320 ? 0 : hubSpacing.horizontal;
    expect(screen.getByTestId('width')).toHaveStyle({
      width,
      paddingHorizontal: gutter,
    });
    expect(lane).toBeLessThan(width - gutter * 2);
    expect(part('action-lane')).toHaveStyle({ width: lane });
    expect(part('action-clip')).toHaveStyle({ width: 0 });
    await act(() => {
      handlers.onPanResponderGrant?.(...motion(-12));
      handlers.onPanResponderMove?.(...motion(-46));
    });
    expect(part('action-clip')).toHaveStyle({ width: 46 });
    expect(part('action-clip').props.pointerEvents).toBe('none');
    expect(
      StyleSheet.flatten(part('content').props.style).transform[0].translateX,
    ).toBe(-46);
    await act(() => handlers.onPanResponderMove?.(...motion(-104)));
    expect(part('action-clip')).toHaveStyle({ width: 104 });
    await act(() => handlers.onPanResponderRelease?.(...motion(-104)));
    await act(() => jest.runAllTimers());
    expect(part('action-clip')).toHaveStyle({ width: lane });
    expect(part('action-clip').props.pointerEvents).toBe('auto');
    expect(open).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(share).not.toHaveBeenCalled();
    for (const [name, color] of [
      ['share', 'systemBlue'],
      ['delete', 'systemRed'],
    ] as const) {
      expect(screen.queryByTestId(action(name) + '-caption')).toBeNull();
      expect(screen.getByTestId(action(name) + '-icon')).toHaveStyle({
        width: 48,
        height: 48,
        backgroundColor: PlatformColor(color),
      });
    }
    await fireEvent.press(screen.getByRole('button', { name: '기억 공유' }));
    expect(share).toHaveBeenCalledWith(target);
    expect(remove).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: '기억 삭제' }));
    expect(remove).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
  },
);
