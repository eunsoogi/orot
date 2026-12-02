import { NativeModules } from 'react-native';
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
    select?.select({ ...appointment, id: 'unrelated' } as Appointment),
  ).toBeUndefined();
  const receipt = select?.select(appointment);
  expect(receipt?.displayReceipt()).toEqual({
    role: 'live_generated',
    mountedSession: 7,
    turnId: 'owned-turn',
  });
  expect(JSON.stringify(receipt?.displayReceipt())).not.toContain('Synthetic');
  messages = [{ ...generated, retainedTurnId: 'replaced-turn' }];
  expect(receipt?.displayReceipt()).toBeUndefined();
  expect(select?.select(appointment)).toBeUndefined();
  messages = [{ ...generated, savedHistoryDisplayOnly: true }];
  expect(receipt?.displayReceipt()).toBeUndefined();
  messages = [generated];
  lease = { ...lease, version: 1 };
  expect(receipt?.displayReceipt()).toBeUndefined();
  active = false;
  expect(select?.select(appointment)).toBeUndefined();
});

test('the mounted composer lends a fresh sticky native protection witness, not an inferred Boolean', async () => {
  const original = NativeModules.ConversationExecutionModule;
  const first = '11111111-1111-4111-8111-111111111111';
  const next = '22222222-2222-4222-8222-222222222222';
  let active = true;
  const receipt = createComposerPreparedVisitReceipt({
    mountedSession: 7,
    original: [generated],
    messages: () => [generated],
    lease: () => ({ id: 'owned-session', version: 0 }),
    current: () => active,
  });
  try {
    const read = jest.fn().mockResolvedValue(first);
    NativeModules.ConversationExecutionModule = {
      addListener: jest.fn(),
      removeListeners: jest.fn(),
      encounterProtectedDataGeneration: read,
    };
    const confirm = receipt?.openProtection();
    expect(confirm).toBeDefined();
    expect(read).not.toHaveBeenCalled();
    expect(await confirm?.()).toBe(true);
    read.mockResolvedValueOnce(next);
    expect(await confirm?.()).toBe(false);
    expect(await confirm?.()).toBe(false);
    expect(read).toHaveBeenCalledTimes(2);
    active = false;
    expect(receipt?.openProtection()).toBeUndefined();
  } finally {
    if (original === undefined)
      delete NativeModules.ConversationExecutionModule;
    else NativeModules.ConversationExecutionModule = original;
  }
});

test('an exact retained turn orders unchanged questions and refuses ambiguous identities', () => {
  const review = createInlineVisitReview(
    'generated-two',
    [],
    [candidate, { ...candidate, questionText: 'Second synthetic question' }],
    [],
    (() => {
      let id = 0;
      return () => 'synthetic-question-' + ++id;
    })(),
  );
  const original = {
    ...generated,
    visitQuestions: { ...generated.visitQuestions, review },
  };
  let messages: DisplayMessage[] = [original];
  const receipt = createComposerPreparedVisitReceipt({
    mountedSession: 7,
    original: messages,
    messages: () => messages,
    lease: () => ({ id: 'owned-session', version: 0 }),
    current: () => true,
  })?.select(appointment);
  const questions = review.items.map(item => item.question);
  expect(receipt?.orderQuestions(questions)).toEqual(questions);

  const replace = (items: typeof review.items) => {
    messages = [
      {
        ...original,
        visitQuestions: {
          ...original.visitQuestions,
          review: { ...review, items },
        },
      },
    ];
  };
  replace([...review.items].reverse());
  expect(receipt?.orderQuestions(questions)).toEqual([...questions].reverse());
  const [first, second] = review.items;
  expect(
    receipt?.orderQuestions([questions[0]!, questions[0]!]),
  ).toBeUndefined();
  replace([first!, first!]);
  expect(receipt?.orderQuestions(questions)).toBeUndefined();
  replace([
    first!,
    {
      ...second!,
      question: { ...second!.question, identity: { id: 'missing' } },
    },
  ]);
  expect(receipt?.orderQuestions(questions)).toBeUndefined();
  replace([
    {
      ...first!,
      question: { ...first!.question, questionText: 'Edited locally' },
    },
    second!,
  ]);
  expect(receipt?.orderQuestions(questions)).toBeUndefined();
});
