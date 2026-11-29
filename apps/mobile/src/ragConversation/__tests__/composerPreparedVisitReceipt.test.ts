import type { DisplayMessage } from '../conversationDisplayMessage';
import type { Appointment } from '@orot/domain';
import {
  appointment,
  candidate,
} from '../../agent/visitQuestions/testing/persistenceFixtures';
import { createInlineVisitReview } from '../../nextVisitQuestions/inlineVisitReview';
import { createComposerPreparedVisitReceipt } from '../composerPreparedVisitReceipt';

const generated = {
  id: 1,
  role: 'assistant',
  content: 'Synthetic generated candidate',
  retainedTurnId: 'owned-turn',
  visitQuestions: {
    appointment,
    review: createInlineVisitReview(
      'generated',
      [],
      [candidate],
      [],
      () => 'q',
    ),
    validateSource: async () => true,
  },
} satisfies DisplayMessage;

test('composer receipt outlives Overview mount but not the exact active lease or a replacement card', () => {
  let messages: DisplayMessage[] = [generated];
  let lease = { id: 'owned-session', version: 0 };
  let active = true;
  const select = createComposerPreparedVisitReceipt({
    mountedSession: 7,
    original: messages,
    messages: () => messages,
    lease: () => lease,
    current: () => active,
  });
  expect(
    select?.({ ...appointment, id: 'unrelated' } as Appointment),
  ).toBeUndefined();
  const receipt = select?.(appointment);
  expect(receipt?.displayReceipt()).toEqual({
    role: 'live_generated',
    mountedSession: 7,
    turnId: 'owned-turn',
  });
  expect(JSON.stringify(receipt?.displayReceipt())).not.toContain('Synthetic');
  messages = [{ ...generated, retainedTurnId: 'replaced-turn' }];
  expect(receipt?.displayReceipt()).toBeUndefined();
  expect(select?.(appointment)).toBeUndefined();
  messages = [{ ...generated, savedHistoryDisplayOnly: true }];
  expect(receipt?.displayReceipt()).toBeUndefined();
  messages = [generated];
  lease = { ...lease, version: 1 };
  expect(receipt?.displayReceipt()).toBeUndefined();
  active = false;
  expect(select?.(appointment)).toBeUndefined();
});
