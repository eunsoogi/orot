import { act, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { now } from '../src/agent/visitQuestions/testing/persistenceFixtures';
import {
  mountVisitDeletionScope,
  unrelatedObservationId,
} from '../test-support/overviewVisitDeletionScopeFixture';
import { savedOnResearch } from '../test-support/overviewVisitResearchParent';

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

/** #3142: a saved research result and the saved question resting on it stay
 * as saved when a health row that only falls inside the research period is
 * deleted. Only the stored rows are asserted for that case; what the display
 * shows after its own recheck is outside this storage rule. */
test.each([
  ['a health row the research counted', true],
  ['an unrelated health row', false],
] as const)(
  'a shown saved Visit on a research result keeps its saved rows after deleting %s',
  async (_name, counted) => {
    const parent = savedOnResearch();
    const f = await mountVisitDeletionScope('saved', {
      afterSave: parent.afterSave,
    });
    try {
      await waitFor(() => expect(f.body()).not.toBeNull());
      await act(async () => {
        await f.remove(
          counted ? f.saved.observation.id : unrelatedObservationId,
        );
        await jest.advanceTimersByTimeAsync(1000);
      });
      const research = await f.saved.database.execute(
        'SELECT COUNT(*) AS n FROM research_artifacts',
      );
      expect(Number(research.rows[0]?.n)).toBe(1);
      expect(await f.saved.records.list('visit_question')).toHaveLength(1);
      if (!counted) {
        expect(await parent.research().read(1)).toBeTruthy();
        expect(f.body()).toBeVisible();
        expect(f.reads().saved).toBe(1);
      }
    } finally {
      await f.close();
    }
  },
);
