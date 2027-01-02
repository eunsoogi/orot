import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import '../../../test-support/mocks/conversationExecution';
import { pressSend, typed } from '../testSupport/unsentMessageScreen';
import { visitAnotherScreen } from '../testSupport/visitAnotherScreen';
import {
  interrupted,
  photoMessageDeparture,
  photoModels,
  unavailable,
  type PhotoSendStage,
} from '../testSupport/photoMessageDeparture';

jest.mock('../../storage/deviceKeychain', () =>
  require('../../../test-support/keychainMock').emptyWritableKeychainMock(),
);

type Departure = Awaited<ReturnType<typeof photoMessageDeparture>>;
let sent: Departure;
afterEach(() => sent.close());

const everyMessage = photoModels.flatMap(model =>
  [1, 2].map(count => ({ model, count })),
);

/** What ends a Send, and whether iOS had given it background time. */
const stops = {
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
} as const satisfies Record<string, readonly [boolean, () => Promise<void>]>;
type Stop = keyof typeof stops;
const everyStop = Object.keys(stops) as Stop[];

/** Nothing has left the phone yet, or the transfer still runs. */
const goingOn: readonly (readonly [PhotoSendStage, Stop])[] = [
  ...everyStop.map(stop => ['consent check', stop] as const),
  ...everyStop.map(stop => ['permission request', stop] as const),
  ['transfer', 'left without background time'],
];
/** iOS took back the time of a transfer that was running. */
const returned: readonly (readonly [PhotoSendStage, Stop, number])[] = [
  ['transfer', 'left, then the background time ended', 1],
  ['transfer', 'suspended until the background time was gone', 1],
];
/** The person is back on the conversation before the wait ends. */
const roundTrips = (
  ['consent check', 'permission request', 'transfer'] as const
).flatMap(stage =>
  (['closed', 'covered'] as const).flatMap(screenOf =>
    [true, false].map(permission => [stage, screenOf, permission] as const),
  ),
);

describe.each(everyMessage)('$model, $count photo(s)', message => {
  test.each(goingOn)(
    'waiting for the %s, %s: the message is answered once',
    async (stage, stop) => {
      const [permission, end] = stops[stop];
      sent = await photoMessageDeparture({ ...message, stage, permission });
      await end();
      await sent.comeBack();
      expect(sent.shown()).toMatchObject({ sending: 1, text: '', photos: [] });
      await sent.proceed();
      await sent.settle();
      expect(sent.shown()).toEqual({
        sending: 0,
        answers: 1,
        questions: 1,
        text: '',
        photos: [],
        notices: [],
      });
      expect(await sent.savedRows()).toHaveLength(1);
      expect(sent.requests()).toBe(1);
    },
  );

  test.each(roundTrips)(
    'waiting for the %s, %s and back first, background time %s: the message is answered once',
    async (stage, screenOf, permission) => {
      sent = await photoMessageDeparture({ ...message, stage, permission });
      await visitAnotherScreen(sent, screenOf);
      expect(sent.shown()).toMatchObject({
        sending: 1,
        questions: 1,
        text: '',
        photos: [],
        notices: [],
      });
      await sent.proceed();
      await sent.settle();
      expect(sent.shown()).toEqual({
        sending: 0,
        answers: 1,
        questions: 1,
        text: '',
        photos: [],
        notices: [],
      });
      expect(await sent.savedRows()).toHaveLength(1);
      expect(sent.requests()).toBe(1);
    },
  );

  test.each(returned)(
    'waiting for the %s, %s: the whole message returns',
    async (stage, stop, requests) => {
      const [permission, end] = stops[stop];
      sent = await photoMessageDeparture({ ...message, stage, permission });
      expect(sent.shown()).toMatchObject({ sending: 1, text: '', photos: [] });
      await end();
      await sent.comeBack();
      await sent.proceed();
      const back = {
        sending: 0,
        answers: 0,
        text: typed,
        photos: sent.images,
        notices: [interrupted],
      };
      expect(sent.shown()).toMatchObject(back);
      expect(await sent.savedRows()).toHaveLength(0);
      expect(sent.requests()).toBe(requests);
      // Another departure changes nothing of what is shown.
      await sent.leave();
      expect(sent.shown()).toMatchObject(back);
      await sent.comeBack();
      expect(sent.shown()).toMatchObject(back);

      await pressSend();
      await sent.settle();
      expect(sent.shown()).toEqual({
        sending: 0,
        answers: 1,
        questions: 1,
        text: '',
        photos: [],
        notices: [],
      });
      expect(await sent.savedRows()).toHaveLength(1);
      expect(sent.requests()).toBe(requests + 1);
    },
  );

  test.each(['left', 'left and locked'] as const)(
    'a request that fails while the app is %s returns the message with its reason',
    async how => {
      sent = await photoMessageDeparture({ ...message, stage: 'transfer' });
      await sent.leave();
      if (how === 'left and locked') await sent.lock();
      await sent.proceed('failure');
      await sent.comeBack();
      const back = { sending: 0, answers: 0, text: typed, photos: sent.images };
      expect(sent.shown()).toMatchObject({ ...back, notices: [unavailable] });
      expect(await sent.savedRows()).toHaveLength(0);
      await pressSend();
      await sent.settle();
      expect(sent.shown()).toMatchObject({
        answers: 1,
        questions: 1,
        text: '',
        photos: [],
        notices: [],
      });
      expect(await sent.savedRows()).toHaveLength(1);
      expect(sent.requests()).toBe(2);
    },
  );
});
