import { pairRows } from '../../../test-support/pairRows';
import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import '../../../test-support/mocks/conversationExecution';
import { pressSend, type, typed } from '../testSupport/unsentMessageScreen';
import {
  interrupted,
  photoMessageDeparture,
  photoModels,
  type PhotoSendStage,
} from '../testSupport/photoMessageDeparture';

jest.mock('react-native-keychain', () =>
  require('../../../test-support/keychainMock').emptyWritableKeychainMock(),
);

let sent: Awaited<ReturnType<typeof photoMessageDeparture>>;
afterEach(() => sent.close());

const everyMessage = photoModels.flatMap(model =>
  [1, 2].map(count => ({ model, count })),
);
const answered = {
  sending: 0,
  answers: 1,
  questions: 1,
  text: '',
  photos: [],
  notices: [],
};
const stillSending = { ...answered, sending: 1, answers: 0 };

/** The answer is on the screen and in storage once, also after another message. */
async function isAnsweredOnce() {
  expect(sent.shown()).toEqual(answered);
  expect(await sent.savedRows()).toHaveLength(1);
  expect(sent.requests()).toBe(1);
  expect(sent.writesWhileLocked()).toBe(0);
  await type('Synthetic next message');
  await pressSend();
  await sent.settle();
  expect(sent.shown()).toEqual(answered);
  expect(await sent.savedRows()).toHaveLength(1);
}

/** Departures that a Send survives once its answer is there. */
const departures = {
  'left without background time': [false, () => sent.leave()],
  'left, then the background time ended': [
    true,
    async () => {
      await sent.leave();
      await sent.endPermission();
    },
  ],
  'suspended until the background time was gone': [
    true,
    async () => {
      await sent.leave();
      await sent.endPermission(true);
    },
  ],
  'background time ended in front': [true, () => sent.endPermission()],
  'locked in front': [
    true,
    async () => {
      await sent.lock();
      await sent.leave();
    },
  ],
  'left, then locked': [
    true,
    async () => {
      await sent.leave();
      await sent.lock();
    },
  ],
  'left, locked, then the background time ended': [
    true,
    async () => {
      await sent.leave();
      await sent.lock();
      await sent.endPermission();
    },
  ],
} as const satisfies Record<string, readonly [boolean, () => Promise<void>]>;
type Departure = keyof typeof departures;
const arrived: readonly PhotoSendStage[] = [
  'answer check',
  'saving',
  'saved but not shown',
];

describe.each(everyMessage)('$model, $count photo(s)', message => {
  /** The rows this message is paired with. */
  const own = <Row,>(rows: readonly Row[]) =>
    pairRows(rows, everyMessage)
      .filter(([, paired]) => paired === message)
      .map(([row]) => row);
  test.each(
    own(
      arrived.flatMap(stage =>
        (Object.keys(departures) as Departure[]).map(
          departure => [stage, departure] as const,
        ),
      ),
    ),
  )('%s, %s: the answer is saved and shown once', async (stage, departure) => {
    const [permission, go] = departures[departure];
    sent = await photoMessageDeparture({ ...message, stage, permission });
    await go();
    expect(sent.shown()).toEqual(stillSending);
    await sent.comeBack();
    await sent.proceed();
    await isAnsweredOnce();
  });

  test.each(
    own([
      ['in the lock event', false, false],
      ['only when asked', true, false],
      ['in the lock event, and the background time ends', false, true],
    ] as const),
  )(
    'an answer that arrives while locked waits for the unlock (iOS reports it %s)',
    async (_name, silent, ends) => {
      sent = await photoMessageDeparture({ ...message, stage: 'transfer' });
      await sent.leave();
      await sent.lock(silent);
      await sent.proceed();
      if (ends) await sent.endPermission();
      expect(sent.shown()).toEqual(stillSending);
      expect(await sent.savedRows()).toHaveLength(0);
      await sent.comeBack();
      await isAnsweredOnce();
    },
  );

  test('an answer that arrives while the app is left is saved there', async () => {
    sent = await photoMessageDeparture({ ...message, stage: 'transfer' });
    await sent.leave();
    await sent.proceed();
    expect(await sent.savedRows()).toHaveLength(1);
    await sent.comeBack();
    await isAnsweredOnce();
  });

  test.each(own(['locked', 'locked without background time'] as const))(
    'a transfer goes on while the phone is %s in front, and answers after the unlock',
    async how => {
      const permission = how === 'locked';
      sent = await photoMessageDeparture({
        ...message,
        stage: 'transfer',
        permission,
      });
      await sent.lock();
      expect(sent.shown()).toEqual(stillSending);
      await sent.comeBack();
      expect(sent.shown()).toEqual(stillSending);
      await sent.proceed();
      await isAnsweredOnce();
    },
  );

  test.each(
    own(
      (['consent check', 'permission request', 'transfer'] as const).flatMap(
        stage => [
          [stage, true] as const,
          // Without background time there is nothing to wait for but the refusal.
          [stage, false] as const,
        ],
      ),
    ),
  )(
    'the app switcher does not end the Send: %s (background time: %s)',
    async (stage, permission) => {
      sent = await photoMessageDeparture({ ...message, stage, permission });
      await sent.phase('inactive');
      expect(sent.shown()).toEqual(stillSending);
      await sent.phase('active');
      expect(sent.shown()).toEqual(stillSending);
      await sent.phase('inactive');
      await sent.proceed();
      if (stage !== 'transfer') expect(sent.requests()).toBe(0);
      await sent.phase('active');
      await isAnsweredOnce();
    },
  );

  test.each(
    own([
      ['a model that was used before', 'a'],
      ['a new model', 'c'],
    ] as const),
  )('a saved answer is shown once after a change to %s', async (_name, id) => {
    sent = await photoMessageDeparture({
      ...message,
      stage: 'saved but not shown',
    });
    sent.f.chooseModel(id);
    await sent.f.changeRevision();
    await sent.f.synchronize();
    await sent.settle();
    expect(sent.shown()).toEqual(answered);
    await sent.proceed();
    expect(sent.f.activeId()).not.toBe(sent.f.current);
    await isAnsweredOnce();
  });

  test('an answer that a model change keeps from being saved returns the message', async () => {
    sent = await photoMessageDeparture({ ...message, stage: 'saving' });
    sent.f.chooseModel('c');
    await sent.f.changeRevision();
    await sent.f.synchronize();
    await sent.proceed();
    expect(sent.shown()).toEqual({
      ...answered,
      answers: 0,
      questions: 0,
      text: typed,
      photos: sent.images,
      notices: [interrupted],
    });
    expect(await sent.savedRows()).toHaveLength(0);
  });
});
