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

/** The card follows the saved question rows whatever removed them: here the
 * storage rule removes a research result (and the question resting on it)
 * when a health row it counted is deleted. */
test.each([
  ['a health row the research counted', true],
  ['an unrelated health row', false],
] as const)(
  'a shown saved Visit on a research result after deleting %s',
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
      expect(!!(await parent.research().read(1))).toBe(!counted);
      expect(await f.saved.records.list('visit_question')).toHaveLength(
        counted ? 0 : 1,
      );
      expect(!!f.body()).toBe(!counted);
      if (!counted) expect(f.reads().saved).toBe(1);
    } finally {
      await f.close();
    }
  },
);
