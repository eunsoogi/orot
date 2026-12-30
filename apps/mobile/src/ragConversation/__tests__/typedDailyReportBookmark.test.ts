import { Alert, AppState, type AppStateStatus } from 'react-native';
import { openSavedGeneratedReportReferences } from '../../memory/openSavedGeneratedReportReferences';
import { createConversationSessions } from '../conversationSessions';
import { handleExplicitDailyReportBookmark } from '../explicitDailyReportBookmark';
import { tellReportBookmark } from '../tellReportBookmark';

jest.mock('../../memory/openSavedGeneratedReportReferences');
jest.mock('../tellReportBookmark');
const told = jest.mocked(tellReportBookmark);
jest.mock('../conversationExecutionNative', () => ({
  conversationExecutionNative: () => ({
    protectedDataAvailable: async () => true,
  }),
}));

test.each([
  ['stays', 1],
  ['leaves the app and returns', 1],
  ['changes the draft at once', 0],
] as const)(
  'a typed command saves a Daily Summary link at once when the person %s',
  async (moment, saves) => {
    const before = AppState.currentState;
    const phases = new Set<(state: AppStateStatus) => void>();
    const listen = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_event, listener) => {
        phases.add(listener as (state: AppStateStatus) => void);
        return { remove: () => phases.delete(listener as never) } as never;
      });
    const enter = (state: AppStateStatus) => {
      AppState.currentState = state;
      for (const notify of [...phases]) notify(state);
    };
    AppState.currentState = 'active';
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const store = createConversationSessions();
    const id = store.getSnapshot().activeId;
    store.setDraft(id, 'Save this report.');
    jest
      .spyOn(store, 'savedReportLease')
      .mockReturnValue({ id: 'synthetic-session', version: 0 });
    const actual = store.getSnapshot;
    const messages = [
      {
        id: 10,
        role: 'assistant',
        content: 'Synthetic completed report.',
        retainedTurnId: 'live-report',
        dailyReport: { runId: 'run', identity: { localDate: '2035-01-01' } },
      },
    ] as never;
    jest.spyOn(store, 'getSnapshot').mockImplementation(() => {
      const snapshot = actual();
      return {
        ...snapshot,
        sessions: snapshot.sessions.map(row => ({ ...row, messages })),
      };
    });
    told.mockReset().mockResolvedValue();
    const save = jest.fn(async () => true);
    jest
      .mocked(openSavedGeneratedReportReferences)
      .mockReset()
      .mockResolvedValue({ bookmarkDailyReport: save } as never);
    try {
      expect(handleExplicitDailyReportBookmark({ store, id })).toBe(true);
      if (moment.includes('returns'))
        for (const state of ['inactive', 'background', 'active'] as const)
          enter(state);
      if (moment.includes('draft')) store.setDraft(id, 'Something else.');
      await new Promise<void>(resolve => setImmediate(() => resolve()));
      expect(save).toHaveBeenCalledTimes(saves);
      // Only a finished save clears the typed command and reports success.
      const { draft } = actual().sessions.find(row => row.id === id)!;
      expect(draft === '').toBe(saves === 1);
      expect(told).toHaveBeenCalledTimes(saves);
      expect(alert).not.toHaveBeenCalled();
    } finally {
      store.dispose();
      alert.mockRestore();
      listen.mockRestore();
      AppState.currentState = before;
    }
  },
);
