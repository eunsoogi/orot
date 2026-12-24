import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SavedMemorySwipeRow } from '../../memory/SavedMemorySwipeRow';
import RecordingLibrarySummaryRow from '../../recording/RecordingLibrarySummaryRow';
import { source as recording } from '../../transcription/testSupport/transcriptEvidenceServiceFixtures';
import { GeneratedReportRows } from '../../generatedReports/GeneratedReportRows';
import type { GeneratedReportRow } from '../../generatedReports/types';
import { SwipeActionIconTiles } from '../SwipeActionIconTiles';

const report = {
  id: 'synthetic-report',
  key: 'conversation:synthetic-report',
  kind: 'possibilities',
  origin: 'conversation',
  unavailable: false,
  createdAt: '2035-01-01T00:00:00Z',
} satisfies GeneratedReportRow;

test('all three iOS material routes use the same native action surface without sharing callbacks', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    if (recording.sourceKind !== 'audio_recording')
      throw new Error('Missing synthetic recording');
    const removeReport = jest.fn();
    const deleteRecording = jest.fn();
    const deleteMemory = jest.fn();
    const openReport = jest.fn();
    const openRecording = jest.fn();
    const openMemory = jest.fn();
    const recordingReveal = jest.fn();
    const memoryReveal = jest.fn();
    const view = await render(
      <>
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
          onOpen={openRecording}
          onPlay={jest.fn()}
          onDelete={deleteRecording}
          onRevealedChange={recordingReveal}
        />
        <SavedMemorySwipeRow
          row={{
            sourceKind: 'saved_conversation_answer',
            id: 'synthetic-memory',
            artifactId: 'synthetic-original',
            text: 'Synthetic saved memory',
            createdAt: 0,
          }}
          enabled
          disabled={false}
          divider={false}
          revealed={false}
          onReveal={memoryReveal}
          onOpen={openMemory}
          onDelete={deleteMemory}
        />
        <GeneratedReportRows
          pagination="idle"
          onOpen={openReport}
          onMore={jest.fn()}
          rows={[
            report,
            {
              ...report,
              id: 'unavailable',
              key: 'conversation:unavailable',
              unavailable: true,
            },
          ]}
          onRemove={removeReport}
        />
      </>,
    );
    const id = 'generated-report-remove-' + report.key;
    const reportSwipeID = 'generated-report-swipe-' + report.key;
    const savedRecording = screen.getByTestId(
      'recording-library-item-' + recording.id,
    );
    const memory = screen.getByTestId('saved-memory-swipe-synthetic-memory');
    const material = screen.getByTestId(reportSwipeID);

    for (const [surface, expected] of [
      [savedRecording, 'recording-delete-' + recording.id],
      [memory, 'saved-memory-delete-synthetic-memory'],
      [material, id],
      // A row that cannot be opened is deleted in the same way.
      [
        screen.getByTestId('generated-report-swipe-conversation:unavailable'),
        'generated-report-remove-conversation:unavailable',
      ],
    ] as const) {
      expect(surface.type).toBe(savedRecording.type);
      expect(surface.props.materialActions).toMatchObject([
        {
          testID: expected,
          caption: '삭제',
          symbol: 'trash',
          tone: 'destructive',
        },
      ]);
      expect(surface.props.materialDisabled).toBe(false);
      expect(surface.props.materialRevealed).toBe(false);
    }
    expect(savedRecording.props.materialActions[0]).not.toHaveProperty(
      'appearance',
    );
    expect(memory.props.materialActions[0]).not.toHaveProperty('appearance');
    expect(material.props.materialActions[0]).toMatchObject({
      appearance: 'full-size-delete',
      label: '삭제',
    });
    expect(
      screen.getByTestId('generated-report-' + report.key + '-face'),
    ).toHaveStyle({
      minHeight: 80,
      justifyContent: 'center',
    });
    expect(
      screen.getByTestId('recording-row-content-' + recording.id),
    ).not.toHaveStyle({ minHeight: 80 });
    expect(
      screen.getByTestId('saved-memory-entry-synthetic-memory-face'),
    ).not.toHaveStyle({ minHeight: 80 });
    expect(screen.queryByTestId(reportSwipeID + '-action-clip')).toBeNull();
    for (const surface of [savedRecording, memory, material]) {
      await fireEvent(surface, 'materialSwipeReveal', {
        nativeEvent: { revealed: true },
      });
      await fireEvent(surface, 'materialSwipeReveal', {
        nativeEvent: { revealed: false },
      });
    }
    await fireEvent(material, 'materialSwipeReveal', {
      nativeEvent: { revealed: true },
    });
    expect(screen.getByTestId(reportSwipeID).props.materialRevealed).toBe(true);
    await fireEvent(material, 'materialSwipeReveal', {
      nativeEvent: { revealed: false },
    });
    expect(screen.getByTestId(reportSwipeID).props.materialRevealed).toBe(
      false,
    );
    expect(recordingReveal.mock.calls).toEqual([[true], [false]]);
    expect(memoryReveal.mock.calls).toEqual([[true], [false]]);
    expect(removeReport).not.toHaveBeenCalled();
    expect(deleteMemory).not.toHaveBeenCalled();
    expect(deleteRecording).not.toHaveBeenCalled();
    expect(openReport).not.toHaveBeenCalled();
    expect(openMemory).not.toHaveBeenCalled();
    expect(openRecording).not.toHaveBeenCalled();

    await fireEvent(material, 'materialSwipeAction', {
      nativeEvent: { index: 0, actionID: 'stale-id' },
    });
    expect(removeReport).not.toHaveBeenCalled();
    await fireEvent(material, 'materialSwipeAction', {
      nativeEvent: { index: 0, actionID: id },
    });
    expect(removeReport).toHaveBeenCalledTimes(1);
    expect(removeReport).toHaveBeenCalledWith(report);
    expect(deleteMemory).not.toHaveBeenCalled();
    expect(deleteRecording).not.toHaveBeenCalled();
    expect(openReport).not.toHaveBeenCalled();

    await view.rerender(
      <GeneratedReportRows
        pagination="idle"
        rows={[report]}
        onOpen={openReport}
        onMore={jest.fn()}
      />,
    );
    expect(screen.queryByTestId(reportSwipeID)).toBeNull();
  } finally {
    platform.restore();
  }
});

test('fallback tile hides the visual caption from accessibility and preserves the owning label', async () => {
  const onPress = jest.fn();
  await render(
    <SwipeActionIconTiles
      disabled={false}
      testID="fixture"
      actions={[
        {
          tone: 'destructive',
          label: '이 목록에서 삭제',
          testID: 'delete',
          symbol: 'trash',
          onPress,
        },
      ]}
    />,
  );
  const action = screen.getByRole('button', { name: '이 목록에서 삭제' });
  const caption = screen.getByTestId('delete-caption', {
    includeHiddenElements: true,
  });
  expect(caption).toHaveTextContent('삭제');
  expect(caption.props.accessibilityElementsHidden).toBe(true);
  expect(caption.props.importantForAccessibility).toBe('no');
  expect(onPress).not.toHaveBeenCalled();
  await fireEvent.press(action);
  expect(onPress).toHaveBeenCalledTimes(1);
});
