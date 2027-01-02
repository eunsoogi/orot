import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import { act, screen, waitFor } from '@testing-library/react-native';
import { t } from '../../i18n';
import { photoTransport } from '../testSupport/earlierConversationFixture';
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

const interrupted = t('ragConversation.photo.imageInterrupted');
const second = 'Synthetic second message';
let f: Awaited<ReturnType<typeof unsentMessageScreen>>;
beforeEach(async () => {
  f = await unsentMessageScreen();
});
afterEach(() => {
  f.close();
  jest.restoreAllMocks();
});
const photos = () => f.store.directPhotoDrafts.read(f.activeId()) ?? [];

test('a delivered photo message stays where it is when the next one returns', async () => {
  photoTransport();
  await attachPhoto();
  await type();
  await pressSend();
  expect(await screen.findByText(photoReply)).toBeTruthy();
  await waitFor(() => expect(f.session().busy).toBeFalsy());
  const start = photoTransport(true, { holdNative: true });
  await attachPhoto();
  await type(second);
  await pressSend();
  await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
  f.chooseModel('c');
  await f.synchronize();
  expect(await screen.findByText(interrupted)).toBeTruthy();
  expect(input().props.value).toBe(second);
  expect(photos()).toHaveLength(1);
  expect(f.draftsElsewhere()).toEqual([]);
});

test('a change of the model after a delivered photo message returns nothing', async () => {
  photoTransport();
  await attachPhoto();
  await type();
  await pressSend();
  expect(await screen.findByText(photoReply)).toBeTruthy();
  await waitFor(() => expect(f.session().busy).toBeFalsy());
  f.chooseModel('c');
  await f.synchronize();
  expect(f.activeId()).not.toBe(f.current);
  expect(input().props.value).toBe('');
  expect(preview()).toBeNull();
  expect(screen.queryByText(interrupted)).toBeNull();
  expect(screen.queryByText(notSent)).toBeNull();
});

test('a Send that another conversation ends while it is checked says so there', async () => {
  f.resolveModel.mockImplementationOnce(() => new Promise(() => {}));
  await type();
  await pressSend();
  await waitFor(() => expect(f.session().preparingSend).toBe(true));
  await act(async () => f.store.select(f.earlier));
  expect(f.activeId()).toBe(f.earlier);
  expect(screen.getAllByText(notSent)).toHaveLength(1);
  expect(input().props.value).toBe(typed);
  expect(f.draftsElsewhere()).toEqual([]);
  expect(f.send).not.toHaveBeenCalled();
});

test('a question that cannot be stored says so, and the next Send goes out', async () => {
  jest
    .spyOn(f.storage, 'startRequest')
    .mockRejectedValueOnce(new Error('Synthetic storage failure'));
  await type();
  await pressSend();
  expect(await screen.findByText(notSent)).toBeTruthy();
  expect(input().props.value).toBe(typed);
  expect(f.send).not.toHaveBeenCalled();
  await waitFor(() => expect(f.session().busy).toBeFalsy());
  await pressSend();
  await waitFor(() => expect(f.send).toHaveBeenCalledTimes(1));
  expect(input().props.value).toBe('');
  expect(screen.queryByText(notSent)).toBeNull();
});
