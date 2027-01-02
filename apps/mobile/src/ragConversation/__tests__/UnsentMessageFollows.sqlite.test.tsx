import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import { act, screen, waitFor } from '@testing-library/react-native';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import { mockDirectPhotoAppState } from '../testSupport/mockDirectPhotoAppState';
import {
  currentQuestion,
  photoTransport,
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
jest.mock('../conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
const waiting = 'Synthetic waiting text';
let f: Awaited<ReturnType<typeof unsentMessageScreen>>;
const open = async (...models: Parameters<typeof unsentMessageScreen>) => {
  f = await unsentMessageScreen(...models);
};
afterEach(() => f.close());

describe('the model changes while a message waits in the composer', () => {
  test.each([
    ['a model that was used before', ['on-device', 'external', 'on-device']],
    ['a model that was used before', ['external', 'on-device', 'external']],
    ['a new model', ['on-device', 'external', 'third']],
  ] as const)(
    'text and photo are in the composer after a change to %s and nothing is sent: %j',
    async (_name, [earlier, current, next]) => {
      await open([earlier, current]);
      const start = photoTransport();
      await attachPhoto();
      await type();
      const before = [await f.stored(f.earlier), await f.stored(f.current)];
      f.chooseModel(next);
      await f.synchronize();
      expect(f.activeId()).not.toBe(f.current);
      expect(input().props.value).toBe(typed);
      expect(preview()).toBeTruthy();
      expect(f.draftsElsewhere()).toEqual([]);
      expect(screen.queryByText(notSent)).toBeNull();
      expect(f.send).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
      expect([await f.stored(f.earlier), await f.stored(f.current)]).toEqual(
        before,
      );
      // One Send takes both along.
      await pressSend();
      expect(await screen.findByText(photoReply)).toBeTruthy();
      expect(start).toHaveBeenCalledTimes(1);
      expect(start.mock.calls[0]![2].directPhoto).toMatchObject({
        text: typed,
      });
    },
  );

  test('text that already waits there stays first', async () => {
    await open();
    photoTransport();
    await act(async () => f.store.select(f.earlier));
    await attachPhoto();
    await type();
    await act(async () => f.store.setDraft(f.current, waiting));
    await f.synchronize();
    expect(f.activeId()).toBe(f.current);
    expect(input().props.value).toBe(`${waiting}\n${typed}`);
    expect(preview()).toBeTruthy();
    expect(f.draftsElsewhere()).toEqual([]);
    // Another change takes the same message along once.
    f.chooseModel('c');
    await f.synchronize();
    expect(f.activeId()).not.toBe(f.current);
    expect(input().props.value).toBe(`${waiting}\n${typed}`);
    expect(preview()).toBeTruthy();
    expect(f.draftsElsewhere()).toEqual([]);
    expect(f.send).not.toHaveBeenCalled();
  });

  test('a Send that finds another loaded conversation says so there', async () => {
    await open();
    await act(async () => f.store.select(f.earlier));
    await type();
    await pressSend();
    expect(await screen.findByText(notSent)).toBeTruthy();
    expect(f.activeId()).toBe(f.current);
    expect(input().props.value).toBe(typed);
    expect(f.send).not.toHaveBeenCalled();
    await pressSend();
    await waitFor(() => expect(f.send).toHaveBeenCalledTimes(1));
  });

  test.each([
    ['another model', 'a'],
    ['the same model', 'b'],
  ])(
    'a photo message that is being prepared returns to the composer (%s)',
    async (_name, model) => {
      await open();
      const start = photoTransport();
      jest.mocked(ports.grant).mockImplementation(() => new Promise(() => {}));
      await attachPhoto();
      await type();
      await pressSend();
      expect(input().props.value).toBe('');
      f.chooseModel(model);
      await f.synchronize();
      expect(input().props.value).toBe(typed);
      expect(preview()).toBeTruthy();
      expect(screen.getByText(notSent)).toBeTruthy();
      expect(start).not.toHaveBeenCalled();
    },
  );

  test('photos stay while a new choice is still open', async () => {
    await open();
    photoTransport();
    await attachPhoto();
    jest.mocked(ports.pick).mockImplementation(() => new Promise(() => {}));
    await attachPhoto();
    f.chooseModel('a');
    await f.synchronize();
    expect(preview()).toBeTruthy();
  });
});

test.each(['deleted', 'cleared'])(
  'a message in a %s conversation does not move on',
  async how => {
    await open();
    photoTransport();
    await attachPhoto();
    await type();
    await act(async () => {
      if (how === 'deleted') await f.store.remove(f.current);
      else f.store.invalidateAll();
    });
    expect(f.activeId()).not.toBe(f.current);
    expect(input().props.value).toBe('');
    expect(preview()).toBeNull();
  },
);

test.each([false, true])(
  'leaving, locking and returning change nothing in the composer (failed check first: %s)',
  async failed => {
    const app = mockDirectPhotoAppState();
    try {
      await open();
      const start = photoTransport();
      await attachPhoto();
      await type();
      if (failed) {
        f.failModel();
        await f.synchronize();
        await pressSend();
        expect(await screen.findByText(notSent)).toBeTruthy();
        f.restoreModel();
      }
      const same = () => {
        expect(f.activeId()).toBe(f.current);
        expect(input().props.value).toBe(typed);
        expect(preview()).toBeTruthy();
        expect(f.draftsElsewhere()).toEqual([]);
      };
      const step = async (foreground: boolean, change: () => void) => {
        f.setForeground(foreground);
        await act(async () => change());
        await act(async () => {
          await screen.rerender(f.renderScreen());
        });
        same();
      };
      same();
      await step(false, () => app.phase('inactive'));
      await step(true, () => app.phase('active'));
      await step(false, () => app.phase('background'));
      await step(false, () => app.loseProtection());
      await step(true, () => app.phase('active'));
      expect(f.send).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
      expect(await f.questions(f.current)).toEqual([currentQuestion]);
    } finally {
      app.restore();
    }
  },
);
