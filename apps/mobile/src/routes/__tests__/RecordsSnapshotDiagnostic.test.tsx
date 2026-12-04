import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  AppState,
  NativeModules,
  Text,
  type AppStateStatus,
} from 'react-native';
import { RecordsSnapshotSurface } from '../RecordsSnapshotSurface';
import {
  bindRecentDiagnosticPage,
  startRecentReadAttempt,
  traceRecentFirstRow,
  traceRecentReadAttempt,
} from '../../providers/recentReadAttempt';
import {
  groupRecentRecords,
  type RecentRecordEntry,
} from '../RecordsRecentTimeline';

jest.mock('react-native', () => {
  const native = jest.requireActual('react-native');
  const mocked = Object.create(native);
  Object.defineProperties(mocked, {
    Platform: { value: { ...native.Platform, OS: 'ios' } },
    UIManager: { value: { hasViewManagerConfig: () => true } },
    requireNativeComponent: { value: () => native.View },
  });
  return mocked;
});

test('records only rendered top-five contributors after the exact native release', async () => {
  const previous = NativeModules.OrotProviderDiagnostics;
  const phase = AppState.currentState;
  const report = jest.fn();
  NativeModules.OrotProviderDiagnostics = {
    enabled: true,
    reportRecentAttempt: report,
  };
  AppState.currentState = 'active';
  try {
    const media = Array.from({ length: 5 }, () => ({}));
    const clipped = {};
    const mediaSignal = new AbortController().signal;
    const clippedSignal = new AbortController().signal;
    const emptySignal = new AbortController().signal;
    for (const signal of [mediaSignal, clippedSignal, emptySignal])
      startRecentReadAttempt(signal);
    traceRecentReadAttempt(mediaSignal, 'source_read', 'completed');
    const mediaToken = report.mock.calls[0]![2];
    report.mockClear();
    bindRecentDiagnosticPage(mediaSignal, media);
    bindRecentDiagnosticPage(clippedSignal, [clipped]);
    bindRecentDiagnosticPage(emptySignal, []);
    const entries = [...media, clipped].map((row, index) => ({
      id: String(index),
      kind: 'recording',
      timestamp: '2035-01-01T00:00:00.000Z',
      title: 'synthetic',
      source: row,
    })) as RecentRecordEntry[];
    const groups = groupRecentRecords(entries, new Date(), 5);
    const onBound = jest.fn();
    const view = (revision?: string, hasRows = revision !== undefined) => (
      <RecordsSnapshotSurface
        testID="surface"
        active
        revision={revision}
        onBound={onBound}
        neutral={<Text>Neutral</Text>}
        terminal={false}
        onRowsCommitted={
          hasRows
            ? () => {
                for (const group of groups)
                  for (const row of group.records)
                    traceRecentFirstRow(row.source!);
              }
            : undefined
        }
      >
        {hasRows && <Text>Rows</Text>}
      </RecordsSnapshotSurface>
    );
    const mounted = await render(view());
    const coverage = async (kind: string, generation: number) => {
      await act(async () => {
        await fireEvent(screen.getByTestId('surface'), 'recordsCoverage', {
          nativeEvent: { kind, generation },
        });
      });
    };
    await coverage('bound', 1);
    // UIKit is already covered, but JS has not received the coverage event.
    await mounted.rerender(view('late-cover-event'));
    const coveredPaint =
      screen.getByTestId('surface').props.diagnosticPaintToken;
    expect(coveredPaint).toEqual(expect.any(Number));
    expect(screen.getByText('Rows')).toBeTruthy();
    expect(report).not.toHaveBeenCalled();
    await coverage('covered', 2);
    await coverage('localized', 2);
    await mounted.rerender(view('late-cover-event', true));
    expect(screen.getByText('Neutral')).toBeTruthy();
    expect(screen.queryByText('Rows')).toBeNull();
    expect(
      screen.getByTestId('surface').props.diagnosticPaintToken,
    ).toBeUndefined();
    expect(report).not.toHaveBeenCalled();
    await mounted.rerender(view('fresh'));
    expect(screen.getByText('Rows')).toBeTruthy();
    const freshPaint = screen.getByTestId('surface').props.diagnosticPaintToken;
    expect(freshPaint).not.toBe(coveredPaint);
    await coverage('diagnostic_presented', coveredPaint);
    expect(report).not.toHaveBeenCalled();
    await coverage('diagnostic_presented', freshPaint);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenLastCalledWith(
      'first_row',
      'completed',
      mediaToken,
      expect.any(Number),
    );
    await mounted.rerender(view('fresh'));
    await coverage(
      'diagnostic_presented',
      screen.getByTestId('surface').props.diagnosticPaintToken,
    );
    expect(report).toHaveBeenCalledTimes(1);
  } finally {
    NativeModules.OrotProviderDiagnostics = previous;
    AppState.currentState = phase;
  }
});

test('native return cover waits for delayed JS and a certified frame', async () => {
  const original = AppState.currentState;
  let appStateChanged: ((phase: AppStateStatus) => void) | undefined;
  const appState = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_, listener) => {
      appStateChanged = listener;
      return { remove: () => {} };
    });
  AppState.currentState = 'active';
  const onBound = jest.fn();
  const frame = (
    revision?: string,
    confirmedReturnGeneration?: number,
    terminal = false,
  ) => (
    <RecordsSnapshotSurface
      testID="return-surface"
      active
      confirmedReturnGeneration={confirmedReturnGeneration}
      revision={revision}
      onBound={onBound}
      neutral={<Text>Neutral retry</Text>}
      terminal={terminal}
    >
      <Text>Old synthetic card</Text>
    </RecordsSnapshotSurface>
  );
  const mounted = await render(frame('published:0'));
  const surface = () =>
    screen.getByTestId('return-surface', { includeHiddenElements: true });
  const concealed = () => {
    expect(surface().props.presentationGeneration).toBeUndefined();
    expect(surface()).toHaveProp('pointerEvents', 'none');
    expect(surface()).toHaveProp('accessibilityElementsHidden', true);
    expect(
      screen.queryByText('Old synthetic card', { includeHiddenElements: true }),
    ).toBeNull();
    expect(
      screen.queryByText('Neutral retry', { includeHiddenElements: true }),
    ).toBeNull();
  };
  try {
    for (const kind of ['covered', 'localized']) {
      await fireEvent(surface(), 'recordsCoverage', {
        nativeEvent: { kind, generation: 2, ordinaryReturn: true },
      });
    }
    // UIKit is active with the old JS frame still current.
    concealed();
    await act(async () => {
      AppState.currentState = 'background';
      appStateChanged?.('background');
      AppState.currentState = 'active';
      appStateChanged?.('active');
    });
    await mounted.rerender(frame());
    concealed();
    for (const kind of ['covered', 'localized']) {
      await fireEvent(surface(), 'recordsCoverage', {
        nativeEvent: { kind, generation: 3, ordinaryReturn: true },
      });
    }
    // The previous return completes before JS sees the newer suspension.
    await mounted.rerender(frame('published:1', 2));
    concealed();
    await act(async () => {
      AppState.currentState = 'background';
      appStateChanged?.('background');
      AppState.currentState = 'active';
      appStateChanged?.('active');
    });
    await mounted.rerender(frame());
    concealed();
    await mounted.rerender(frame('neutral:2:2:0', undefined, true));
    expect(surface()).toHaveProp('presentationGeneration', 3);
    expect(surface()).toHaveProp('pointerEvents', 'auto');
    expect(screen.getByText('Neutral retry')).toBeVisible();
    await mounted.rerender(frame('3:3:0'));
    concealed();
    await mounted.rerender(frame('published:2', 3));
    expect(surface()).toHaveProp('presentationGeneration', 3);
    expect(screen.getByText('Old synthetic card')).toBeVisible();
    await mounted.rerender(frame('published:2', 3));
    expect(screen.getByText('Old synthetic card')).toBeVisible();
  } finally {
    await mounted.unmount();
    appState.mockRestore();
    AppState.currentState = original;
  }
});
