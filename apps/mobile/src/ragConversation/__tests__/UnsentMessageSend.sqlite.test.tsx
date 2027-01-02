import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import { act, screen, waitFor } from '@testing-library/react-native';
import {
  currentQuestion,
  earlierAnswer,
  earlierQuestion,
  photoTransport,
  type EarlierConversationEntry,
} from '../testSupport/earlierConversationFixture';
import {
  attachPhoto,
  input,
  notSent,
  photoReply,
  pressSend,
  preview,
  type,
  typed,
  unsentMessageScreen,
} from '../testSupport/unsentMessageScreen';

jest.mock('../../storage/deviceKeychain', () =>
  require('../../../test-support/keychainMock').emptyWritableKeychainMock(),
);

let f: Awaited<ReturnType<typeof unsentMessageScreen>>;
const open = async (...models: Parameters<typeof unsentMessageScreen>) => {
  f = await unsentMessageScreen(...models);
};
afterEach(() => f.close());

test.each<[EarlierConversationEntry, string, string]>([
  ['reply', 'on-device', 'external'],
  ['daily-reminder', 'external', 'on-device'],
])(
  'a message typed after a %s holds no turn of the earlier conversation (%s, then %s)',
  async (entry, ...models) => {
    await open(models);
    await f.openEarlier(entry);
    const before = await f.stored(f.earlier);
    await type();
    await pressSend();
    await waitFor(() => expect(f.send).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(f.session().busy).toBe(false));
    expect(f.activeId()).toBe(f.current);
    expect(await f.questions(f.current)).toEqual([currentQuestion, typed]);
    const history = JSON.stringify(f.send.mock.calls[0]![1]);
    expect(history).toContain(currentQuestion);
    expect(history).not.toContain(earlierQuestion);
    expect(history).not.toContain(earlierAnswer);
    expect(await f.stored(f.earlier)).toEqual(before);
  },
);

describe('the check of the selected model failed', () => {
  test.each([typed, ''])(
    'a photo Send says so every time and goes out once the check succeeds: "%s"',
    async caption => {
      await open();
      const start = photoTransport();
      await attachPhoto();
      if (caption) await type(caption);
      f.failModel();
      await f.synchronize();
      for (let press = 0; press < 2; press++) {
        await pressSend();
        expect(await screen.findByText(notSent)).toBeTruthy();
        expect(input().props.value).toBe(caption);
        expect(preview()).toBeTruthy();
      }
      expect(start).not.toHaveBeenCalled();
      f.restoreModel();
      await pressSend();
      expect(await screen.findByText(photoReply)).toBeTruthy();
      expect(start).toHaveBeenCalledTimes(1);
      expect(start.mock.calls[0]![2].directPhoto).toMatchObject({
        text: caption,
      });
      expect(f.activeId()).toBe(f.current);
      expect(input().props.value).toBe('');
      expect(preview()).toBeNull();
      expect(screen.queryByText(notSent)).toBeNull();
    },
  );

  test('Stop while a photo Send checks again keeps everything', async () => {
    await open();
    const start = photoTransport();
    await attachPhoto();
    await type();
    f.failModel();
    await f.synchronize();
    f.resolveModel.mockImplementationOnce(() => new Promise(() => {}));
    await pressSend();
    expect(f.session().preparingSend).toBe(true);
    await act(async () => f.store.cancel(f.current));
    expect(f.session().preparingSend).toBe(false);
    expect(screen.queryByText(notSent)).toBeNull();
    expect(input().props.value).toBe(typed);
    expect(preview()).toBeTruthy();
    expect(start).not.toHaveBeenCalled();
  });
});

describe.each([
  ['a model that was used before', 'a'],
  ['a new model', 'c'],
])('the model changed unseen to %s', (_name, model) => {
  test.each([false, true])(
    'the first text Send says that it was not sent and the next one sends (failed check first: %s)',
    async failed => {
      await open();
      await type();
      if (failed) {
        f.failModel();
        await f.synchronize();
        f.restoreModel();
      }
      f.chooseModel(model);
      const before = await f.stored(f.current);
      await pressSend();
      expect(await screen.findByText(notSent)).toBeTruthy();
      expect(f.activeId()).not.toBe(f.current);
      expect(input().props.value).toBe(typed);
      expect(f.send).not.toHaveBeenCalled();
      await pressSend();
      await waitFor(() => expect(f.send).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(f.session().busy).toBe(false));
      expect(await f.questions(f.activeId())).toContain(typed);
      expect(await f.stored(f.current)).toEqual(before);
      expect(input().props.value).toBe('');
      expect(screen.queryByText(notSent)).toBeNull();
    },
  );
});

test('a Send whose check is replaced by another one says so', async () => {
  await open();
  await type();
  let finish!: (model: string) => void;
  f.resolveModel.mockImplementationOnce(
    () => new Promise(resolve => (finish = resolve)),
  );
  await pressSend();
  await f.synchronize();
  await act(async () => finish('b'));
  expect(await screen.findByText(notSent)).toBeTruthy();
  expect(input().props.value).toBe(typed);
  expect(f.send).not.toHaveBeenCalled();
});
