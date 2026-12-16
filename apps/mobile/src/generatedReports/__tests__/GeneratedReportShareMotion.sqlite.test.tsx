import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, View } from 'react-native';
import * as layout from '../../layout/MaterialLibrarySwipeRow';
import RecordingLibrarySummaryRow from '../../recording/RecordingLibrarySummaryRow';
import { source as recording } from '../../transcription/testSupport/transcriptEvidenceServiceFixtures';
import { GeneratedReportRows } from '../GeneratedReportRows';
import { conversationShareFixture } from '../testSupport/conversationShareFixture';
import { dragReportSwipe } from '../testSupport/dragReportSwipe';

const key = 'conversation:target';
const item = 'generated-report-swipe-' + key;
const style = (id: string) =>
  StyleSheet.flatten(
    screen.getByTestId(id, { includeHiddenElements: true }).props.style,
  );
const lane = () => style(item + '-action-clip');
const offset = () => style(item + '-content').transform[0].translateX;

test.each([320, 1024])(
  'shared progressive fallback clips both generated icons during a %i pt drag',
  async width => {
    if (recording.sourceKind !== 'audio_recording')
      throw Error('Invalid fixture');
    const f = await conversationShareFixture();
    const share = jest.fn();
    const remove = jest.fn();
    // Drive the production JS gesture renderer on both real row descriptors.
    // UIKit's gesture and final bounds need separate on-device verification.
    const SharedRow = layout.MaterialLibrarySwipeRow;
    const renderer = jest
      .spyOn(layout, 'MaterialLibrarySwipeRow')
      .mockImplementation(props => <SharedRow {...props} accessibleFallback />);
    jest.useFakeTimers();
    try {
      const ui = await render(
        <View style={{ width }}>
          <RecordingLibrarySummaryRow
            summary={{
              source: recording,
              durationMs: 2000,
              transcriptReviewState: 'unreviewed',
            }}
            materialRow
            disabled={false}
            divider={false}
            revealed={false}
            onOpen={jest.fn()}
            onPlay={jest.fn()}
            onShare={jest.fn()}
            onDelete={jest.fn()}
            onRevealedChange={jest.fn()}
          />
          <GeneratedReportRows
            rows={[f.row]}
            pagination="idle"
            onOpen={jest.fn()}
            onMore={jest.fn()}
            onRemove={remove}
            onShare={share}
          />
        </View>,
      );
      expect(style(item + '-action-lane')).toEqual(
        style('recording-library-item-' + recording.id + '-action-lane'),
      );
      expect(style(item + '-tiles')).toEqual(
        style('recording-delete-slot-' + recording.id),
      );
      expect(lane()).toMatchObject({ width: 0, overflow: 'hidden' });
      expect(offset()).toBe(0);
      const cancel = await dragReportSwipe(key, true);
      expect(offset()).toBe(-46.75);
      expect(lane().width).toBe(46.75);
      await cancel(true);
      expect(lane().width).toBe(0);
      const release = await dragReportSwipe(key);
      expect(offset()).toBe(-47);
      expect(lane().width).toBe(47);
      expect(screen.queryByRole('button', { name: '공유' })).toBeNull();
      await release();
      await act(() => jest.advanceTimersByTime(1000));
      expect(offset()).toBe(-132);
      expect(lane().width).toBe(132);
      expect(share).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
      const button = screen.getByRole('button', { name: '공유' });
      const removeButton = screen.getByRole('button', { name: '삭제' });
      for (const action of [button, removeButton]) {
        expect(style(action.props.testID + '-icon')).toMatchObject({
          width: 48,
          height: 48,
          borderRadius: 24,
        });
        expect(
          screen.queryByTestId(action.props.testID + '-caption'),
        ).toBeNull();
      }
      await fireEvent.press(button);
      expect(share).toHaveBeenCalledWith(f.row, expect.stringContaining(key));
      expect(remove).not.toHaveBeenCalled();
      await ui.unmount();
    } finally {
      renderer.mockRestore();
      jest.useRealTimers();
      f.close();
    }
  },
);

test('relisting the same ID replaces its native action identity and revokes retained callbacks', async () => {
  const f = await conversationShareFixture();
  const share = jest.fn();
  const remove = jest.fn();
  const renderRows = (rows: (typeof f.row)[]) => (
    <GeneratedReportRows
      rows={rows}
      pagination="idle"
      onOpen={jest.fn()}
      onMore={jest.fn()}
      onRemove={remove}
      onShare={share}
    />
  );
  try {
    const ui = await render(renderRows([f.row]));
    const surface = () => screen.getByTestId(item);
    const reveal = () =>
      fireEvent(surface(), 'materialSwipeReveal', {
        nativeEvent: { revealed: true },
      });
    await reveal();
    const old = surface().props;
    const stale = {
      nativeEvent: { index: 0, actionID: old.materialActions[0].testID },
    };
    const replacement = (await f.reader.list()).find(row => row.key === key)!;
    expect(replacement).not.toBe(f.row);
    await ui.rerender(renderRows([replacement]));
    expect(surface().props.materialRevealed).toBe(false);
    expect(surface().props.materialActions[0].testID).not.toBe(
      stale.nativeEvent.actionID,
    );
    await reveal();
    await act(() => old.onMaterialSwipeAction(stale));
    await fireEvent(surface(), 'materialSwipeAction', stale);
    expect(share).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(surface().props.materialRevealed).toBe(true);
    await ui.unmount();
  } finally {
    f.close();
  }
});
