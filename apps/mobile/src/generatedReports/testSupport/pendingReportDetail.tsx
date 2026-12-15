import { act } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import { openGeneratedReportReader } from '../readers';
import type { GeneratedReportDetail, GeneratedReportRow } from '../types';

jest.mock('../readers', () => ({ openGeneratedReportReader: jest.fn() }));

const row: GeneratedReportRow = {
  id: 'synthetic-daily',
  key: 'conversation:syn',
  origin: 'conversation',
  kind: 'daily_report',
  createdAt: '2035-01-03T12:00:00.000Z',
  unavailable: false,
};

export function Detail({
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

export function harness() {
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
