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
import RecordingLibrarySummaryRow from '../../recording/RecordingLibrarySummaryRow';
import { source } from '../../routes/testSupport/savedRecordingsRouteAdaptiveTestSupport';
import { SavedMemorySwipeRow } from '../SavedMemorySwipeRow';
import type { HistorySavedMemory } from '../unifiedSavedMemories';

let mockWidth = 320;
let mockScale = 1;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({
    width: mockWidth,
    height: 758,
    scale: 2,
    fontScale: mockScale,
  }),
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
  mockScale = 1;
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
      const hidden = { includeHiddenElements: true };
      expect(
        screen.queryByTestId(action(name) + '-caption', hidden),
      ).toBeNull();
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

// Compare the instructions on both mounted iOS surfaces. UIKit draws the final images.
test.each([320, 834])(
  'Memory and Recordings at %i pt and font scale 2 use matching icons only when Share is available',
  async width => {
    mockWidth = width;
    mockScale = 2;
    jest.replaceProperty(Platform, 'OS', 'ios');
    const owner = () => ({
      disabled: false,
      divider: false,
      revealed: false,
      onOpen: jest.fn(),
      onDelete: jest.fn(),
      onShare: jest.fn(),
      onReveal: jest.fn(),
    });
    const memory = owner();
    const audio = owner();
    const target = { row, attachment: 'paired', share: jest.fn() };
    const recordingID = 'recording-library-item-' + source.id;
    const recordingDetails = 'recording-details-' + source.id;
    const memoryDetails = 'saved-memory-entry-' + row.id;
    const rows = (shareable: boolean) => (
      <MaterialLibraryScreen style={{ width }} testID="pair">
        <RecordingLibrarySummaryRow
          {...audio}
          materialRow
          onShare={shareable ? audio.onShare : undefined}
          onPlay={jest.fn()}
          onRevealedChange={audio.onReveal}
          summary={{
            source,
            durationMs: 2000,
            transcriptReviewState: 'unreviewed',
          }}
        />
        <SavedMemorySwipeRow
          {...memory}
          enabled
          row={row}
          share={shareable ? target : undefined}
          onAccessibleDelete={jest.fn()}
        />
      </MaterialLibraryScreen>
    );
    const view = await render(rows(true));
    expect(screen.getByTestId('pair')).toHaveStyle({
      paddingHorizontal: width === 320 ? 0 : hubSpacing.horizontal,
    });
    const pairs = [
      [recordingID, recordingDetails, audio, '공유', '녹음 삭제'],
      [surface, memoryDetails, memory, '기억 공유', '기억 삭제'],
    ] as const;
    for (const [id, details, callbacks, share, remove] of pairs) {
      const host = screen.getByTestId(id);
      expect(host.props.materialFaceRadius).toBe(20);
      const actions = host.props.materialActions;
      expect(actions).toMatchObject([
        { symbol: 'square.and.arrow.up', tone: 'primary', iconOnly: true },
        { symbol: 'trash', tone: 'destructive', iconOnly: true },
      ]);
      expect(actions[0].label).toBe(share);
      expect(actions[1].label).toBe(id === surface ? remove : '삭제');
      expect(actions[1].caption).toBe('삭제');
      expect(screen.getByTestId(details).props.accessibilityActions).toEqual([
        { name: 'share', label: share },
        { name: 'delete', label: remove },
      ]);
      for (const revealed of [true, false]) {
        await fireEvent(host, 'materialSwipeReveal', {
          nativeEvent: { revealed },
        });
      }
      expect(callbacks.onReveal.mock.calls).toEqual([[true], [false]]);
      expect(callbacks.onShare).not.toHaveBeenCalled();
      expect(callbacks.onDelete).not.toHaveBeenCalled();
      expect(callbacks.onOpen).not.toHaveBeenCalled();
      const press = (index: number) =>
        fireEvent(host, 'materialSwipeAction', {
          nativeEvent: { index, actionID: actions[index].testID },
        });
      await press(0);
      expect(callbacks.onShare).toHaveBeenCalledTimes(1);
      expect(callbacks.onDelete).not.toHaveBeenCalled();
      await press(1);
      expect(callbacks.onDelete).toHaveBeenCalledTimes(1);
      expect(callbacks.onOpen).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByTestId(details));
      expect(callbacks.onOpen).toHaveBeenCalledTimes(1);
      expect(callbacks.onShare).toHaveBeenCalledTimes(1);
    }
    expect(memory.onShare).toHaveBeenCalledWith(target);
    await view.rerender(rows(false));
    for (const [id, details, , , remove] of pairs) {
      const actions = screen.getByTestId(id).props.materialActions;
      expect(actions).toMatchObject([{ symbol: 'trash', caption: '삭제' }]);
      expect(actions[0]).not.toHaveProperty('iconOnly');
      expect(screen.getByTestId(details).props.accessibilityActions).toEqual([
        { name: 'delete', label: remove },
      ]);
    }
  },
);
