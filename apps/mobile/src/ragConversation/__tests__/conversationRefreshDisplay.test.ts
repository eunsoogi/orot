import {
  admittedDisplayLease,
  visibleSavedHistoryDisplay,
} from '../conversationRefreshDisplay';
import type { ConversationSession } from '../conversationSessionTypes';

test('same-selection refresh failures retain shown rows, until the choice or lease changes', () => {
  const retained = {
    id: 1,
    savedHistoryDisplay: [],
  } as unknown as ConversationSession;
  let choiceCurrent = true;
  let version = 1;
  const owner = admittedDisplayLease(retained, {
    captureSentSaveSelection: () => () => choiceCurrent,
    retention: {
      activeLease: () => ({ id: 'stored-session', version }),
    } as unknown as NonNullable<
      Parameters<typeof admittedDisplayLease>[1]['retention']
    >,
  });
  expect(owner).toBeDefined();
  const refreshing = {
    ...retained,
    modelSelectionPending: true,
    modelSelectionKeepsDisplay: true,
    modelSelectionDisplayCurrent: owner?.current,
  };
  const failed = {
    ...refreshing,
    modelSelectionPending: false,
    modelSelectionFailed: true,
  };
  expect(visibleSavedHistoryDisplay(refreshing)).toBe(
    retained.savedHistoryDisplay,
  );
  expect(visibleSavedHistoryDisplay(failed)).toBe(retained.savedHistoryDisplay);
  expect(visibleSavedHistoryDisplay(failed, false)).toBeUndefined();
  expect(
    visibleSavedHistoryDisplay({ ...failed, quarantined: true }),
  ).toBeUndefined();
  choiceCurrent = false;
  expect(visibleSavedHistoryDisplay(failed)).toBeUndefined();
  choiceCurrent = true;
  version++;
  expect(visibleSavedHistoryDisplay(failed)).toBeUndefined();
});
