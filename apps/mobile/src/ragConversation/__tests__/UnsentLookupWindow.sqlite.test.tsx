import { pairRows } from '../../../test-support/pairRows';
import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import { act, screen, waitFor } from '@testing-library/react-native';
import {
  appTextSend,
  type Model,
  type Stage,
} from '../testSupport/appTextSend';
import {
  input,
  notSent,
  pressSend,
  type,
  typed,
} from '../testSupport/unsentMessageScreen';

jest.mock('react-native-keychain', () =>
  require('../../../test-support/keychainMock').emptyWritableKeychainMock(),
);

const later = 'Synthetic later text';
let f: Awaited<ReturnType<typeof appTextSend>>;
afterEach(() => {
  f.close();
  jest.restoreAllMocks();
});

async function sendUntil(first: Model, stage: Stage) {
  f = await appTextSend(first, stage);
  await type();
  await pressSend();
  await waitFor(() => expect(f.arrived()).toBe(true));
  expect(input().props.value).toBe('');
}

/** Holds or fails the first continuousSession lookup so synchronizeModel stays
 * running or ends failed while the in-flight Send finishes. */
function holdContinuousSession(mode: 'running' | 'failed') {
  let release = () => {};
  const hold = new Promise<void>(resolve => {
    release = resolve;
  });
  const real = f.storage.continuousSession.bind(f.storage);
  let first = true;
  jest
    .spyOn(f.storage, 'continuousSession')
    .mockImplementation(async (...args) => {
      if (first) {
        first = false;
        if (mode === 'failed') throw new Error('Synthetic lookup failure');
        await hold;
      }
      return real(...args);
    });
  return release;
}

/** Holds or fails the first selection lookup inside continuousSessionOption. */
function holdSelectionLookup(mode: 'running' | 'failed') {
  let release = () => {};
  const hold = new Promise<void>(resolve => {
    release = resolve;
  });
  let first = true;
  f.onSelectionLookup(async () => {
    if (!first) return;
    first = false;
    if (mode === 'failed') throw new Error('Synthetic selection failure');
    await hold;
  });
  return release;
}

async function isBack(text = typed) {
  await waitFor(() => expect(f.session().busy).toBeFalsy());
  await waitFor(() => expect(f.session().modelSelectionPending).toBeFalsy());
  expect(screen.getAllByText(notSent)).toHaveLength(1);
  expect(input().props.value).toBe(text);
  expect(f.draftsElsewhere()).toEqual([]);
  expect(f.requests).toEqual([]);
}

async function nextSendGoesTo(model: Model, text = typed) {
  await pressSend();
  await waitFor(() => expect(f.requests).toEqual([model]));
  expect(await screen.findByText(/Synthetic model answer/u)).toBeTruthy();
  await waitFor(() => expect(f.session().busy).toBeFalsy());
  expect(await f.questions(f.activeId())).toContain(text);
  expect(input().props.value).toBe('');
  expect(screen.queryByText(notSent)).toBeNull();
}

const dataReadPairs = [
  ['external', 'on-device'],
  ['on-device', 'external'],
  ['account', 'on-device'],
  ['external', 'account'],
] as const;

describe('device data read fails while a model lookup is running or failed', () => {
  test.each(
    pairRows(
      dataReadPairs,
      (['running', 'failed'] as const).flatMap(lookup =>
        (['', later] as const).map(more => [lookup, more] as const),
      ),
    ).map(([[from, to], [lookup, more]]) => [from, to, lookup, more] as const),
  )('from %s to %s, lookup %s, later "%s"', async (from, to, lookup, more) => {
    await sendUntil(from, 'device data is read');
    if (more) await type(more);
    f.save(to);
    f.failData(true);
    const releaseLookup = holdContinuousSession(lookup);
    let sync!: Promise<void>;
    await act(async () => {
      sync = f.store.synchronizeModel(true);
      if (lookup === 'failed') await sync;
    });
    await f.release();
    await act(async () => {
      releaseLookup();
      await sync;
    });
    f.failData(false);
    const expected = more ? `${typed}\n${more}` : typed;
    await isBack(expected);
    await nextSendGoesTo(to, expected);
  });
});

describe('no request leaks to the old model while the new model lookup is running', () => {
  test.each([
    ['external', 'on-device'],
    ['on-device', 'external'],
    ['account', 'external'],
  ] as const)('from %s to %s during device data read', async (from, to) => {
    await sendUntil(from, 'device data is read');
    f.save(to);
    const releaseLookup = holdContinuousSession('running');
    let sync!: Promise<void>;
    await act(async () => {
      sync = f.store.synchronizeModel(true);
    });
    await f.release();
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 80));
    });
    expect(f.requests).toEqual([]);
    await act(async () => {
      releaseLookup();
      await sync;
    });
    await isBack();
    await nextSendGoesTo(to);
  });
});

describe('consent refusal during a running or failed model lookup still shows the notice', () => {
  test.each(
    (
      [
        ['external', 'on-device'],
        ['account', 'on-device'],
      ] as const
    ).flatMap(([from, to]) =>
      (['running', 'failed'] as const).map(
        lookup => [from, to, lookup] as const,
      ),
    ),
  )('from %s to %s, lookup %s', async (from, to, lookup) => {
    await sendUntil(from, 'consent is checked');
    f.save(to);
    f.denyConsent(true);
    const releaseLookup = holdSelectionLookup(lookup);
    let sync!: Promise<void>;
    await act(async () => {
      sync = f.store.synchronizeModel(true);
      if (lookup === 'failed') await sync;
    });
    await f.release();
    await act(async () => {
      releaseLookup();
      await sync;
    });
    f.denyConsent(false);
    await isBack();
    await nextSendGoesTo(to);
  });
});
