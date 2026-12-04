import { act, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { now } from '../src/agent/visitQuestions/testing/persistenceFixtures';
import { mountVisitDeletionScope } from '../test-support/overviewVisitDeletionScopeFixture';
import { savedOnPreviousConversation } from '../test-support/overviewVisitGeneratedParent';

jest.mock(
  '../src/appointmentReminders/appointmentReminderDefaultLoader',
  () => ({ defaultReminderAppointmentLoader: jest.fn() }),
);
jest.mock('../src/ragConversation/conversationExecutionNative');
jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

let originalPhase = AppState.currentState;
beforeEach(() => {
  originalPhase = AppState.currentState;
  AppState.currentState = 'active';
  jest.useFakeTimers({ now: new Date(now) });
});
afterEach(() => {
  AppState.currentState = originalPhase;
  jest.useRealTimers();
});

/** Deleting a conversation (hide, then finalize) removes saved questions
 * that rest on it in SQLite; the card follows that commit event and keeps
 * questions when another conversation is deleted. */
test.each([
  ['the cited conversation during the first read', 'during', false],
  ['the cited conversation after the card is shown', 'after', false],
  ['another conversation after the card is shown', 'other', true],
] as const)(
  'a saved Visit on a previous conversation after deleting %s',
  async (_name, when, kept) => {
    const parent = savedOnPreviousConversation(remove =>
      when === 'during' ? remove() : undefined,
    );
    const f = await mountVisitDeletionScope('saved', {
      afterSave: parent.afterSave,
    });
    try {
      if (when !== 'during') {
        await waitFor(() => expect(f.body()).not.toBeNull());
        await act(async () => {
          await parent.remove(
            when === 'after' ? 'parent-session' : 'second-session',
          );
        });
      }
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1000);
      });
      expect(await f.saved.records.list('visit_question')).toHaveLength(
        kept ? 1 : 0,
      );
      expect(!!f.body()).toBe(kept);
    } finally {
      await f.close();
    }
  },
);
