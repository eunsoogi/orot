import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import { screen, waitFor } from '@testing-library/react-native';
import { appTextSend } from '../testSupport/appTextSend';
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

test('explicit draft discard leaves exact retirement owed without gating a different deliberate question', async () => {
  f = await appTextSend('external', 'device data is read');
  let unavailable = true;
  let release!: () => void;
  const cleanupHeld = new Promise<void>(resolve => {
    release = resolve;
  });
  const real = f.storage.retireReturnedTypedRequest.bind(f.storage);
  const attempts = jest
    .spyOn(f.storage, 'retireReturnedTypedRequest')
    .mockImplementation(async receipt => {
      if (unavailable)
        throw new Error('Synthetic protected storage unavailable');
      await cleanupHeld;
      return real(receipt);
    });
  await type();
  await pressSend();
  await waitFor(() => expect(f.arrived()).toBe(true));
  f.save('on-device');
  await f.synchronize();
  await f.release();
  await waitFor(() => expect(input().props.value).toBe(typed));
  expect(screen.getAllByText(notSent)).toHaveLength(1);
  await waitFor(() => expect(attempts).toHaveBeenCalled());
  const original = jest.mocked(f.storage.startRequest).mock.calls[0]![0].id;
  const old = async () =>
    (await f.stored(f.current)).conversation_requests.find(
      row => row.id === original,
    );
  const before = await old();
  expect(before).toMatchObject({ question: typed });
  expect(f.requests).toEqual([]);
  await type('');
  expect(input().props.value).toBe('');
  expect(screen.queryByText(notSent)).toBeNull();
  unavailable = false;
  const later = 'Synthetic different deliberate question';
  await type(later);
  await pressSend();
  await waitFor(() => expect(f.requests).toEqual(['on-device']));
  expect(await screen.findByText(/Synthetic model answer/u)).toBeTruthy();
  await waitFor(() => expect(f.session().busy).toBe(false));
  // The unrelated new answer must complete while the exact detached cleanup is held.
  expect(await old()).toEqual(before);
  await waitFor(() => expect(attempts.mock.calls.length).toBeGreaterThan(1));
  release();
  await waitFor(async () =>
    expect(await old()).toMatchObject({
      id: original,
      status: 'cancelled',
      question: '',
    }),
  );
  const after = await old();
  const rows = (await f.stored(f.activeId())).conversation_requests;
  expect(rows.filter(row => row.question === later)).toEqual([
    expect.objectContaining({ status: 'completed' }),
  ]);
  expect(input().props.value).toBe('');
  console.log(
    'DISCARD_AFTER_UNRESOLVED ' +
      JSON.stringify({
        old: before,
        after,
        requests: f.requests,
        attempts: attempts.mock.calls.length,
        visibleDraft: input().props.value,
      }),
  );
  // Both retirement attempts use precisely the same originally committed receipt.
  expect(new Set(attempts.mock.calls.map(([receipt]) => receipt)).size).toBe(1);
  expect(after).toMatchObject({
    id: original,
    status: 'cancelled',
    question: '',
  });
});
