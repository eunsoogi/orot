import { act, render, screen, waitFor } from '@testing-library/react-native';
import {
  AppState,
  DeviceEventEmitter,
  type AppStateStatus,
} from 'react-native';
import { savedHealthPattern } from '../../storage/testSupport/savedHealthPatternFixture';
import { presentSavedHealthPattern } from '../../routes/overview/healthPatternResultPresentation';
import { GeneratedReportBrowser } from '../GeneratedReportBrowser';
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

function harness(list: () => Promise<GeneratedReportRow[]> = jest.fn()) {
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
    list,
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

test.each(['inactive-only', 'background'] as const)(
  'keeps the same saved Daily Report after %s without reading again',
  async mode => {
    const fixture = harness();
    fixture.read.mockResolvedValueOnce({ paragraphs: ['first report'] });
    const view = await render(<Detail />);
    try {
      const body = await screen.findByText('first report');
      await fixture.phase('inactive');
      if (mode === 'background') await fixture.phase('background');
      expect(screen.getByText('first report')).toBe(body);
      await fixture.phase('active');
      expect(screen.getByText('first report')).toBe(body);
      expect(fixture.read.mock.calls[0]?.[1].aborted).toBe(false);
      expect(fixture.read).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
      fixture.restore();
    }
  },
);

test.each([
  ['actual source deletion', notifyLocalSourceDeleted],
  ['actual local clear', notifyLocalDataCleared],
] as const)(
  '%s does not expose old protected material',
  async (_name, revoke) => {
    const fixture = harness();
    const old = hold<GeneratedReportDetail>();
    fixture.read.mockReturnValueOnce(old.promise).mockResolvedValueOnce(null);
    const view = await render(<Detail />);
    try {
      await waitFor(() => expect(fixture.read).toHaveBeenCalledTimes(1));
      await fixture.phase('background');
      expect(fixture.read.mock.calls[0]?.[1].aborted).toBe(false);
      await act(() => revoke());
      expect(fixture.read.mock.calls[0]?.[1].aborted).toBe(true);
      await fixture.phase('active');
      await act(() =>
        old.resolve({ paragraphs: ['late cancelled protected report'] }),
      );
      expect(
        await screen.findByText('현재 열 수 없는 자료예요.'),
      ).toBeVisible();
      expect(screen.queryByText('late cancelled protected report')).toBeNull();
      // A source deletion rereads once on return and finds no report; a data
      // clear retires the selection without reading.
      expect(fixture.read).toHaveBeenCalledTimes(
        revoke === notifyLocalSourceDeleted ? 2 : 1,
      );
    } finally {
      await view.unmount();
      fixture.restore();
    }
  },
);

test('a route that loses ownership while suspended cannot renew on a later active event', async () => {
  const fixture = harness();
  fixture.read.mockResolvedValue({ paragraphs: ['prior synthetic body'] });
  let owned = true;
  // The controller notifies every subscriber, including access and removal.
  const listeners = new Set<() => void>();
  const ownership = {
    isCurrent: () => owned,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const view = await render(<Detail ownership={ownership} />);
  try {
    await screen.findByText('prior synthetic body');
    await fixture.phase('background');
    await act(() => {
      owned = false;
      listeners.forEach(listener => listener());
      owned = true;
      listeners.forEach(listener => listener());
    });
    await fixture.phase('active');
    expect(await screen.findByText('현재 열 수 없는 자료예요.')).toBeVisible();
    expect(screen.queryByText('prior synthetic body')).toBeNull();
    expect(fixture.read).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    fixture.restore();
  }
});

test.each(['list', 'detail'] as const)(
  'keeps the saved pattern %s mounted at each transition without a new read',
  async surface => {
    const pattern = { ...row, kind: 'health_pattern' as const };
    const list = jest.fn(async () => [pattern]);
    const fixture = harness(list);
    const ownership = { isCurrent: () => true, subscribe: () => () => {} };
    fixture.read.mockResolvedValue({
      paragraphs: [],
      healthPattern: savedHealthPattern,
    });
    const view = await render(
      <NavigationMotionContext.Provider value={true}>
        {surface === 'list' ? (
          <GeneratedReportBrowser
            destination
            ownership={ownership}
            onOpenDestination={jest.fn()}
          />
        ) : (
          <GeneratedReportDetailDestination
            active
            row={pattern}
            ownership={ownership}
          />
        )}
      </NavigationMotionContext.Provider>,
    );
    try {
      const text =
        surface === 'list'
          ? '건강 패턴 찾기'
          : presentSavedHealthPattern(savedHealthPattern)!.statement;
      const shown = await screen.findByText(text);
      const check = () => {
        expect(screen.getByText(text)).toBe(shown);
        expect(shown).toBeVisible();
        expect(fixture.read).toHaveBeenCalledTimes(surface === 'list' ? 0 : 1);
        expect(list).toHaveBeenCalledTimes(surface === 'list' ? 1 : 0);
      };
      const away = ['inactive', 'active', 'inactive', 'background'] as const;
      for (const next of [...away, false, true, 'active'] as const) {
        if (typeof next === 'boolean') {
          await act(() => {
            DeviceEventEmitter.emit('ConversationExecutionChanged', {
              kind: 'protectedData',
              available: next,
            });
          });
        } else {
          await fixture.phase(next);
        }
        check();
      }
    } finally {
      await view.unmount();
      fixture.restore();
    }
  },
);
