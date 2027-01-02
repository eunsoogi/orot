import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import { screen, waitFor } from '@testing-library/react-native';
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
  f?.close();
  jest.restoreAllMocks();
});
const rows = async () => (await f.stored(f.current)).conversation_requests;
async function firstRefusal() {
  await type();
  await pressSend();
  expect(await screen.findByText(notSent)).toBeTruthy();
  expect(input().props.value).toBe(typed);
  expect(f.send).not.toHaveBeenCalled();
  await waitFor(() => expect(f.session().busy).toBe(false));
  const original = jest.mocked(f.storage.startRequest).mock.calls[0]![0];
  expect(original.id).toBeTruthy();
  return original;
}
async function nextSend() {
  await pressSend();
  await waitFor(() => expect(f.send).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(f.session().busy).toBe(false));
  expect(input().props.value).toBe('');
  expect(screen.queryByText(notSent)).toBeNull();
  expect((await rows()).filter(row => row.question === typed)).toEqual([
    expect.objectContaining({ status: 'completed' }),
  ]);
}

test('a rejected start with actual no identity or row admits one explicit retry', async () => {
  f = await unsentMessageScreen();
  const start = jest
    .spyOn(f.storage, 'startRequest')
    .mockRejectedValueOnce(new Error('Synthetic before-write rejection'));
  const absence = jest.spyOn(f.storage, 'proveReturnedTypedRequestAbsent');
  const original = await firstRefusal();
  expect((await rows()).find(row => row.id === original.id)).toBeUndefined();
  await nextSend();
  expect((await rows()).find(row => row.id === original.id)).toBeUndefined();
  expect(start).toHaveBeenCalledTimes(2);
  expect(absence).toHaveBeenCalledWith(
    original.id,
    original.sessionId,
    original.sessionVersion,
  );
});

test('a real committed original whose receipt was lost is not guessed absent or erased', async () => {
  f = await unsentMessageScreen();
  const real = f.storage.startRequest.bind(f.storage);
  const start = jest
    .spyOn(f.storage, 'startRequest')
    .mockImplementationOnce(async value => {
      await real({ ...value, onCommittedAdmission: undefined });
      throw new Error('Synthetic acknowledgment lost after commit');
    });
  const absence = jest.spyOn(f.storage, 'proveReturnedTypedRequestAbsent');
  const original = await firstRefusal();
  const before = (await rows()).find(row => row.id === original.id);
  expect(before).toMatchObject({ id: original.id, question: typed });
  await pressSend();
  await waitFor(() => expect(f.session().preparingSend).toBe(false));
  expect(input().props.value).toBe(typed);
  expect(screen.getByText(notSent)).toBeTruthy();
  expect(f.send).not.toHaveBeenCalled();
  expect(start).toHaveBeenCalledTimes(1);
  expect((await rows()).find(row => row.id === original.id)).toEqual(before);
  expect(absence).toHaveBeenCalledWith(
    original.id,
    original.sessionId,
    original.sessionVersion,
  );
});

test('an actual committed receipt still retires the original if the outer start call later rejects', async () => {
  f = await unsentMessageScreen();
  const real = f.storage.startRequest.bind(f.storage);
  const start = jest
    .spyOn(f.storage, 'startRequest')
    .mockImplementationOnce(async value => {
      await real(value);
      throw new Error('Synthetic rejection after acknowledged commit');
    });
  const absence = jest.spyOn(f.storage, 'proveReturnedTypedRequestAbsent');
  const retire = jest.spyOn(f.storage, 'retireReturnedTypedRequest');
  const original = await firstRefusal();
  await nextSend();
  expect((await rows()).find(row => row.id === original.id)).toMatchObject({
    status: 'cancelled',
    question: '',
  });
  expect(retire).toHaveBeenCalled();
  expect(absence).not.toHaveBeenCalled();
  expect(start).toHaveBeenCalledTimes(2);
});

test('unavailable absence read cannot admit a retry; later same-owner proof can', async () => {
  f = await unsentMessageScreen();
  const start = jest
    .spyOn(f.storage, 'startRequest')
    .mockRejectedValueOnce(new Error('Synthetic before-write rejection'));
  const real = f.storage.proveReturnedTypedRequestAbsent.bind(f.storage);
  let unavailable = true;
  const absence = jest
    .spyOn(f.storage, 'proveReturnedTypedRequestAbsent')
    .mockImplementation(async (...args) => {
      if (unavailable) throw new Error('Synthetic protected read unavailable');
      return real(...args);
    });
  const original = await firstRefusal();
  await pressSend();
  await waitFor(() => expect(f.session().preparingSend).toBe(false));
  expect(f.send).not.toHaveBeenCalled();
  expect(start).toHaveBeenCalledTimes(1);
  expect(input().props.value).toBe(typed);
  unavailable = false;
  await nextSend();
  expect(absence.mock.calls.length).toBeGreaterThan(1);
  expect(absence.mock.calls).toEqual(
    absence.mock.calls.map(() => [
      original.id,
      original.sessionId,
      original.sessionVersion,
    ]),
  );
  expect(start).toHaveBeenCalledTimes(2);
});
