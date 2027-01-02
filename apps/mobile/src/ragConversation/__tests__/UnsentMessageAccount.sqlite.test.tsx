import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import { act, screen, waitFor } from '@testing-library/react-native';
import { continuousSessionOption } from '../../aiFeatures/integration/continuousSessionOption';
import { nativeChatGPTSelectionServices } from '../../providers/selection/chatGPTServices';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import {
  input,
  notSent,
  pressSend,
  type,
  typed,
  unsentMessageScreen,
} from '../testSupport/unsentMessageScreen';

jest.mock('../../storage/deviceKeychain', () =>
  require('../../../test-support/keychainMock').emptyWritableKeychainMock(),
);

let f: Awaited<ReturnType<typeof unsentMessageScreen>>;
afterEach(() => {
  f.close();
  jest.restoreAllMocks();
});

/** A ChatGPT account model on the selection route of the app. Only the saved
 * choice and the answer of the account are synthetic. */
async function accountScreen() {
  let modelId = 'first';
  let epoch = 0;
  const saved = () => ({ providerId: `chatgpt-plan:acct:${modelId}`, modelId });
  jest
    .spyOn(providerSelectionStore, 'load')
    .mockImplementation(async () => saved() as never);
  const answer = {
    issuedClientID: 'acct',
    hasDirectPlanAccess: true,
    requiresSignIn: false,
  } as never;
  const account = jest
    .spyOn(nativeChatGPTSelectionServices, 'loadAccountSummary')
    .mockResolvedValue(answer);
  const selected = async () => {
    const option = { provider: { id: saved().providerId }, modelId };
    return { ...option, option } as never;
  };
  f = await unsentMessageScreen(undefined, storage =>
    continuousSessionOption(
      selected,
      async () => storage as never,
      () => {
        const started = epoch;
        return () => () => epoch === started;
      },
    ),
  );
  await type();
  return {
    account,
    /** The next account check waits for the returned function. */
    hold() {
      let finish!: () => void;
      account.mockImplementationOnce(
        () => new Promise(resolve => (finish = () => resolve(answer))),
      );
      return () => act(async () => finish());
    },
    change(value: string) {
      modelId = value;
      epoch++;
    },
  };
}
const sendsOnce = async () => {
  await waitFor(() => expect(f.send).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(f.session().busy).toBe(false));
  expect(await f.questions(f.activeId())).toContain(typed);
  expect(input().props.value).toBe('');
  expect(screen.queryByText(notSent)).toBeNull();
};
const saysNotSent = async () => {
  expect(await screen.findByText(notSent)).toBeTruthy();
  await waitFor(() => expect(f.session().preparingSend).toBeFalsy());
  expect(input().props.value).toBe(typed);
  expect(f.send).not.toHaveBeenCalled();
};

test('an unchanged account model sends once after its account check', async () => {
  const { account } = await accountScreen();
  await pressSend();
  await sendsOnce();
  expect(account).toHaveBeenCalled();
  expect(f.activeId()).toBe(f.current);
});

test('a failed account check says so and the next Send goes out', async () => {
  const { account } = await accountScreen();
  account.mockRejectedValueOnce(new Error('Synthetic account failure'));
  await pressSend();
  await saysNotSent();
  await pressSend();
  await sendsOnce();
  expect(f.activeId()).toBe(f.current);
});

test('Stop during the full check after a failed account check stays quiet', async () => {
  const { account } = await accountScreen();
  account.mockRejectedValueOnce(new Error('Synthetic account failure'));
  await pressSend();
  await saysNotSent();
  jest
    .spyOn(f.storage, 'continuousSession')
    .mockImplementationOnce(() => new Promise(() => {}));
  await pressSend();
  await waitFor(() => expect(f.session().preparingSend).toBe(true));
  await act(async () => f.store.cancel(f.current));
  expect(f.session().preparingSend).toBe(false);
  expect(screen.queryByText(notSent)).toBeNull();
  expect(input().props.value).toBe(typed);
  expect(f.send).not.toHaveBeenCalled();
});

test('a model change during the account check says so and the next Send goes to the new model', async () => {
  const model = await accountScreen();
  const before = await f.stored(f.current);
  const finish = model.hold();
  await pressSend();
  await waitFor(() => expect(f.session().preparingSend).toBe(true));
  model.change('second');
  await finish();
  await saysNotSent();
  expect(f.activeId()).not.toBe(f.current);
  await pressSend();
  await sendsOnce();
  expect(await f.stored(f.current)).toEqual(before);
});

test('a new check of the same model during the account check does not stop the Send silently', async () => {
  const model = await accountScreen();
  const finish = model.hold();
  await pressSend();
  await waitFor(() => expect(f.session().preparingSend).toBe(true));
  await f.synchronize();
  await finish();
  await sendsOnce();
  expect(f.activeId()).toBe(f.current);
});

describe.each([
  ['its question is saved', 'startRequest', 1],
  ['the last check before the request runs', 'validateWarmLease', 2],
] as const)('the model changes while %s', (_name, step, arrival) => {
  test.each([true, false])(
    'the text returns with a notice, and the next Send makes one request (screen knows: %s)',
    async known => {
      const model = await accountScreen();
      const prior = (await f.stored(f.current)).conversation_requests;
      if (step !== 'startRequest') jest.spyOn(f.storage, 'startRequest');
      const real = f.storage[step].bind(f.storage) as (
        ...args: unknown[]
      ) => Promise<never>;
      let proceed!: () => void;
      let arrived = 0;
      const held = new Promise<void>(resolve => (proceed = resolve));
      jest.spyOn(f.storage, step).mockImplementation(async (...args) => {
        if (++arrived === arrival) await held;
        return real(...args);
      });
      await pressSend();
      await waitFor(() => expect(arrived).toBe(arrival));
      expect(input().props.value).toBe('');
      const originalId = jest.mocked(f.storage.startRequest).mock.calls[0]?.[0]
        .id;
      expect(originalId).toBeTruthy();
      model.change('second');
      if (known) await f.synchronize();
      await act(async () => proceed());
      await waitFor(() => expect(f.activeId()).not.toBe(f.current));
      await saysNotSent();
      const original = async () =>
        (await f.stored(f.current)).conversation_requests.find(
          row => row.id === originalId,
        );
      await waitFor(async () =>
        expect(await original()).toMatchObject({
          id: originalId,
          status: 'cancelled',
          question: '',
        }),
      );
      const cancelled = await original();
      expect(await f.questions(f.current)).not.toContain(typed);
      await pressSend();
      await sendsOnce();
      expect(await original()).toEqual(cancelled);
      expect(
        (await f.stored(f.activeId())).conversation_requests.filter(
          row => row.question === typed,
        ),
      ).toEqual([expect.objectContaining({ status: 'completed' })]);
      const after = (await f.stored(f.current)).conversation_requests;
      for (const row of prior)
        expect(after.find(value => value.id === row.id)).toEqual(row);
      expect(f.send.mock.calls[0]![3]?.expectedConversationModel).toMatchObject(
        { modelId: 'second' },
      );
    },
  );
});
