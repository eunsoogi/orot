import { pairRows } from '../../../test-support/pairRows';
import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import '../../../test-support/mocks/conversationExecution';
import { pressSend, typed } from '../testSupport/unsentMessageScreen';
import {
  interrupted,
  photoMessageDeparture,
  photoModels,
  unavailable,
  type PhotoSendStage,
} from '../testSupport/photoMessageDeparture';

jest.mock('react-native-keychain', () =>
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
const away = [
  'left without background time',
  'left, then the background time ended',
  'suspended until the background time was gone',
] as const;
const everyStop = Object.keys(stops) as Stop[];

const returned: readonly (readonly [PhotoSendStage, Stop, number])[] = [
  ...everyStop.map(stop => ['consent check', stop, 0] as const),
  ...everyStop.map(stop => ['permission request', stop, 0] as const),
  // A lock after the handover does not end the transfer.
  ...away.map(stop => ['transfer', stop, 1] as const),
];

describe.each(everyMessage)('$model, $count photo(s)', message => {
  /** The rows this message is paired with. */
  const own = <Row,>(rows: readonly Row[]) =>
    pairRows(rows, everyMessage)
      .filter(([, paired]) => paired === message)
      .map(([row]) => row);
  test.each(own(returned))(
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

  test.each(own(['left', 'left and locked'] as const))(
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
