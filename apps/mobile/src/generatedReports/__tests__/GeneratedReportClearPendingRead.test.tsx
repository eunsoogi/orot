import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import { openGeneratedReportReader } from '../readers';
import type { GeneratedReportDetail, GeneratedReportRow } from '../types';
import {
  notifyLocalDataCleared,
  notifyLocalSourceDeleted,
} from '../../storage/localDataClearEvents';

jest.mock('../readers', () => ({ openGeneratedReportReader: jest.fn() }));

const row: GeneratedReportRow = {
  id: 'synthetic-daily',
  key: 'conversation:syn',
  origin: 'conversation',
  kind: 'daily_report',
  createdAt: '2035-01-03T12:00:00.000Z',
  unavailable: false,
};

function Detail({
  ownership,
}: Pick<Parameters<typeof GeneratedReportDetailDestination>[0], 'ownership'>) {
  return (
    <NavigationMotionContext.Provider value={true}>
      <GeneratedReportDetailDestination
        active
        row={row}
        ownership={ownership}
      />
    </NavigationMotionContext.Provider>
  );
}

function harness() {
  // AppState fans out to the report-access guard and the browser trip observer.
  const listeners = new Set<(status: AppStateStatus) => void>();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_event, next) => {
      listeners.add(next);
      return {
        remove: () => {
          listeners.delete(next);
        },
      };
    });
  const read = jest.fn<
    Promise<GeneratedReportDetail | null>,
    [GeneratedReportRow, AbortSignal]
  >();
  jest.mocked(openGeneratedReportReader).mockResolvedValue({
    list: jest.fn(),
    read,
    readBookmarkedDiseasePossibilities: jest.fn(),
  });
  return {
    read,
    phase: async (phase: AppStateStatus) => {
      await act(() => {
        AppState.currentState = phase;
        for (const listener of listeners) listener(phase);
      });
    },
    restore: () => {
      AppState.currentState = previous;
      jest.restoreAllMocks();
    },
  };
}

function hold<T>() {
  let resolve!: (value: T) => void;
  return {
    promise: new Promise<T>(done => {
      resolve = done;
    }),
    resolve: (value: T) => resolve(value),
  };
}

test.each(['no clear', 'clear'] as const)(
  'pending restart after a deletion then %s',
  async mode => {
    const f = harness();
    const held = hold<GeneratedReportDetail>();
    f.read
      .mockReturnValueOnce(held.promise)
      .mockResolvedValue({ paragraphs: ['new store result'] });
    const ui = await render(<Detail />);
    try {
      await waitFor(() => expect(f.read).toHaveBeenCalledTimes(1));
      await f.phase('background');
      await act(() => notifyLocalSourceDeleted('healthkit', new Set(['one'])));
      expect(f.read.mock.calls[0][1].aborted).toBe(true);
      if (mode === 'clear') await act(() => notifyLocalDataCleared());
      await f.phase('active');
      await act(async () => held.resolve({ paragraphs: ['old result'] }));
      expect(screen.queryByText('old result')).toBeNull();
      if (mode === 'clear') {
        expect({
          calls: f.read.mock.calls.length,
          shown: !!screen.queryByText('new store result'),
        }).toEqual({ calls: 1, shown: false });
      } else expect(screen.getByText('new store result')).toBeVisible();
    } finally {
      await ui.unmount();
      f.restore();
    }
  },
);
