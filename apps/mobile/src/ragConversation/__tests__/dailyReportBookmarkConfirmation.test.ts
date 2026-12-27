import { Alert, AppState, type AppStateStatus } from 'react-native';
import { pressAlertButton } from '../../../test-support/pressAlertButton';
import { openSavedGeneratedReportReferences } from '../../memory/openSavedGeneratedReportReferences';
import { createConversationSessions } from '../conversationSessions';
import { handleExplicitDailyReportBookmark } from '../explicitDailyReportBookmark';

jest.mock('../../memory/openSavedGeneratedReportReferences');
jest.mock('../conversationExecutionNative', () => ({
  conversationExecutionNative: () => ({
    protectedDataAvailable: async () => true,
  }),
}));

test.each([
  ['approves', 1, 1],
  ['declines', 0, 0],
  ['approves after leaving the app and returning', 1, 1],
  ['approves after the draft changed', 1, 0],
] as const)(
  'a Daily Summary link is saved only when the person %s',
  async (moment, button, saves) => {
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
    const save = jest.fn(async () => true);
    jest
      .mocked(openSavedGeneratedReportReferences)
      .mockReset()
      .mockResolvedValue({ bookmarkDailyReport: save } as never);
    try {
      expect(handleExplicitDailyReportBookmark({ store, id })).toBe(true);
      if (moment.includes('returning'))
        for (const state of ['inactive', 'background', 'active'] as const)
          enter(state);
      if (moment.includes('draft')) store.setDraft(id, 'Something else.');
      expect(save).not.toHaveBeenCalled();
      await pressAlertButton(alert, button);
      await new Promise<void>(resolve => setImmediate(() => resolve()));
      expect(save).toHaveBeenCalledTimes(saves);
      // Only a finished save clears the typed command and reports success.
      const { draft } = actual().sessions.find(row => row.id === id)!;
      expect(draft === '').toBe(saves === 1);
      expect(alert).toHaveBeenCalledTimes(1 + saves);
    } finally {
      store.dispose();
      alert.mockRestore();
      listen.mockRestore();
      AppState.currentState = before;
    }
  },
);
