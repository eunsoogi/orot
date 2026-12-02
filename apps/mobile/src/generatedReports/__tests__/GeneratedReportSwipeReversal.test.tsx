import { act, render, screen } from '@testing-library/react-native';
import { AppState, Platform } from 'react-native';
import { GeneratedReportRows } from '../GeneratedReportRows';
import { dragReportSwipe } from '../testSupport/dragReportSwipe';
import type { GeneratedReportRow } from '../types';

const report = {
  id: 'synthetic-report',
  key: 'conversation:synthetic-report',
  kind: 'possibilities',
  origin: 'conversation',
  unavailable: false,
  createdAt: '2035-01-01T00:00:00Z',
} satisfies GeneratedReportRow;

const visibleActions = () =>
  screen.queryAllByRole('button', { name: '이 목록에서 삭제' });

test.each([
  { endY: 50, shouldRemainOpen: false },
  { endY: 190, shouldRemainOpen: true },
])(
  'settles an open row after reversing to the same horizontal position at y=$endY',
  async ({ endY, shouldRemainOpen }) => {
    jest.useFakeTimers();
    const previous = AppState.currentState;
    const platform = jest.replaceProperty(Platform, 'OS', 'ios');
    AppState.currentState = 'active';
    try {
      const onRemove = jest.fn();
      const onOpen = jest.fn();
      await render(
        <GeneratedReportRows
          rows={[report]}
          pagination="idle"
          onOpen={onOpen}
          onMore={jest.fn()}
          onRemove={onRemove}
        />,
      );
      const open = await dragReportSwipe(report.key);
      await open();
      await act(() => jest.advanceTimersByTime(1000));
      expect(visibleActions()).toHaveLength(1);

      // One continuous touch pulls farther left, reverses, and returns to its claimed x.
      const release = await dragReportSwipe(report.key, [[72], [132, endY]]);
      expect(visibleActions()).toHaveLength(0);
      await release();
      await act(() => jest.advanceTimersByTime(1000));
      expect(visibleActions()).toHaveLength(shouldRemainOpen ? 1 : 0);
      expect(onRemove).not.toHaveBeenCalled();
      expect(onOpen).not.toHaveBeenCalled();
    } finally {
      AppState.currentState = previous;
      platform.restore();
      jest.useRealTimers();
    }
  },
);
