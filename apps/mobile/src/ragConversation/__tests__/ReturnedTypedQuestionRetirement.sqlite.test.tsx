import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import { screen, waitFor } from '@testing-library/react-native';
import { appTextSend, type Model } from '../testSupport/appTextSend';
import {
  input,
  notSent,
  pressSend,
  type,
  typed,
} from '../testSupport/unsentMessageScreen';

jest.mock('../../storage/deviceKeychain', () =>
  require('../../../test-support/keychainMock').emptyWritableKeychainMock(),
);

let f: Awaited<ReturnType<typeof appTextSend>>;
afterEach(() => {
  f?.close();
  jest.restoreAllMocks();
});
const rows = async (id: number) => (await f.stored(id)).conversation_requests;
const id = () => jest.mocked(f.storage.startRequest).mock.calls[0]?.[0].id;
const original = async () =>
  (await rows(f.current)).find(row => row.id === id());
async function begin(
  from: Model,
  stage: 'its question is saved' | 'device data is read',
) {
  f = await appTextSend(from, stage);
}
async function sendHeld() {
  await type();
  await pressSend();
  await waitFor(() => expect(f.arrived()).toBe(true));
  expect(f.requests).toEqual([]);
}
async function change(to: Model) {
  f.save(to);
  await f.synchronize();
  await waitFor(() => expect(input().props.value).toBe(typed));
  expect(screen.getAllByText(notSent)).toHaveLength(1);
}
async function finished(to: Model, carried: readonly number[] = []) {
  await waitFor(() => expect(f.requests).toEqual([to]));
  expect(await screen.findByText(/Synthetic model answer/u)).toBeTruthy();
  await waitFor(() => expect(f.session().busy).toBe(false));
  expect(await original()).toMatchObject({ status: 'cancelled', question: '' });
  const all = new Map<unknown, Awaited<ReturnType<typeof rows>>[number]>();
  for (const sessionId of new Set([f.current, ...carried, f.activeId()])) {
    for (const row of await rows(sessionId)) {
      if (all.has(row.id)) expect(row).toEqual(all.get(row.id));
      all.set(row.id, row);
    }
  }
  const submitted = [...all.values()].filter(row => row.question === typed);
  expect(submitted).toHaveLength(1);
  expect(submitted[0]).toMatchObject({ status: 'completed' });
  expect(submitted[0]!.id).not.toBe(id());
}

test.each([
  ['external', 'on-device'],
  ['on-device', 'external'],
] as const)(
  'a new explicit Send waits for an exact held original write: %s → %s',
  async (from, to) => {
    await begin(from, 'its question is saved');
    await sendHeld();
    await change(to);
    await pressSend();
    expect(f.session().preparingSend).toBe(true);
    expect(f.requests).toEqual([]);
    expect(jest.mocked(f.storage.startRequest)).toHaveBeenCalledTimes(1);
    expect(input().props.value).toBe(typed);
    await f.release();
    await finished(to);
  },
);

test('unresolved retirement follows the composer across two actual model-selection owners', async () => {
  await begin('external', 'its question is saved');
  await sendHeld();
  await change('on-device');
  const middle = f.activeId();
  expect(middle).not.toBe(f.current);
  expect(f.store.toolSourceSessionId(middle)).toBeTruthy();
  await change('external');
  expect(f.activeId()).not.toBe(middle);
  expect(f.store.toolSourceSessionId(f.activeId())).toBeTruthy();
  expect(f.draftsElsewhere()).toEqual([]);
  await pressSend();
  expect(f.session().preparingSend).toBe(true);
  expect(f.requests).toEqual([]);
  expect(jest.mocked(f.storage.startRequest)).toHaveBeenCalledTimes(1);
  await f.release();
  await finished('external', [middle]);
});

test('a refused exact protected retirement leaves the current draft unsent, then retries the same receipt only', async () => {
  await begin('external', 'device data is read');
  const retire = f.storage.retireReturnedTypedRequest.bind(f.storage);
  let unavailable = true;
  const attempts = jest
    .spyOn(f.storage, 'retireReturnedTypedRequest')
    .mockImplementation(async receipt => {
      if (unavailable)
        throw new Error('Synthetic protected storage unavailable');
      return retire(receipt);
    });
  await sendHeld();
  await change('on-device');
  await f.release();
  await waitFor(() => expect(attempts).toHaveBeenCalled());
  const before = await original();
  expect(before).toMatchObject({ question: typed });
  await pressSend();
  await waitFor(() => expect(f.session().preparingSend).toBe(false));
  expect(input().props.value).toBe(typed);
  expect(f.requests).toEqual([]);
  expect(await original()).toEqual(before);
  expect(jest.mocked(f.storage.startRequest)).toHaveBeenCalledTimes(1);
  unavailable = false;
  await pressSend();
  await finished('on-device');
  expect(new Set(attempts.mock.calls.map(([receipt]) => receipt)).size).toBe(1);
});
