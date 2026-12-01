import { createComposerOverviewPossibilityReceipt } from '../composerOverviewPossibilityReceipt';
import type { DisplayMessage } from '../conversationDisplayMessage';

const live: DisplayMessage = {
  id: 7,
  role: 'assistant',
  content: 'Synthetic typed report',
  committedPossibilityOriginal: true,
  committedPossibilityCreatedAt: '2035-01-02T00:00:00.000Z',
  retainedTurnId: 'synthetic-exact-turn',
};

test('a cold owner needs a real attached lease and never borrows an incomplete live marker', () => {
  let history: readonly DisplayMessage[] = [];
  let lease: { id: string; version: number } | undefined;
  const create = () =>
    createComposerOverviewPossibilityReceipt({
      original: history,
      messages: () => history,
      lease: () => lease,
      current: () => true,
    });
  expect(create()).toBeUndefined();
  lease = { id: 'attached', version: 0 };
  const cold = create();
  expect(cold?.stamp).toBeUndefined();
  expect(cold?.current()).toBe(true);
  history = [live];
  expect(cold?.current()).toBe(false);
  history = [];
  expect(cold?.current()).toBe(false);
  history = [{ ...live, retainedTurnId: undefined }];
  expect(create()).toBeUndefined();
  history = [live];
  const selected = create();
  expect(selected?.stamp?.artifactId).toBe(live.retainedTurnId);
  lease = { id: 'previous-session', version: 0 };
  expect(selected?.current()).toBe(false);
  lease = { id: 'attached', version: 0 };
  expect(selected?.current()).toBe(false);
});
