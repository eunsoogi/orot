import { pairRows } from '../../../test-support/pairRows';
import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { getRagConversationFailureCopy } from '../copy';
import { appTextSend, stages, type Model } from '../testSupport/appTextSend';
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

async function sendUntil(...options: Parameters<typeof appTextSend>) {
  f = await appTextSend(...options);
  await type();
  await pressSend();
  await waitFor(() => expect(f.arrived()).toBe(true));
  expect(input().props.value).toBe('');
}
/** The text is in the composer of the shown conversation and says why. */
async function isBack(text = typed) {
  await waitFor(() => expect(f.session().busy).toBeFalsy());
  await waitFor(() => expect(f.session().modelSelectionPending).toBeFalsy());
  expect(screen.getAllByText(notSent)).toHaveLength(1);
  expect(input().props.value).toBe(text);
  expect(f.draftsElsewhere()).toEqual([]);
  expect(f.requests).toEqual([]);
}
const nextSendGoesTo = async (model: Model, text = typed) => {
  await pressSend();
  await waitFor(() => expect(f.requests).toEqual([model]));
  expect(await screen.findByText(/Synthetic model answer/u)).toBeTruthy();
  await waitFor(() => expect(f.session().busy).toBeFalsy());
  expect(await f.questions(f.activeId())).toContain(text);
  expect(input().props.value).toBe('');
  expect(screen.queryByText(notSent)).toBeNull();
  expect(f.requests).toEqual([model]);
};
const changes = [
  ['on-device', 'external'],
  ['external', 'on-device'],
  ['on-device', 'account'],
  ['account', 'on-device'],
] as const;
const ways = [
  'the screen knows',
  'the screen does not know',
  'in the settings, and the Send ends there',
  'in the settings, and the Send ends after the return',
] as const;

const stageWays = pairRows(
  stages.flatMap(stage => ways.map(way => [stage, way] as const)),
  changes,
);
describe.each(stages)('the model changes while %s', stage => {
  describe.each(ways)('%s', way => {
    test.each(
      stageWays
        .filter(([row]) => row[0] === stage && row[1] === way)
        .map(([, change]) => change),
    )('from %s to %s', async (from, to) => {
      await sendUntil(from, stage);
      if (way.startsWith('in the settings')) {
        await f.openSettings();
        f.save(to);
        if (way.endsWith('ends there')) await f.release();
        await f.closeSettings();
        await f.release();
      } else {
        f.save(to);
        if (way === 'the screen knows') await f.synchronize();
        await f.release();
      }
      await waitFor(() => expect(f.activeId()).not.toBe(f.current));
      await isBack();
      // Another visit to the settings takes the notice away neither.
      await f.openSettings();
      await f.closeSettings(false);
      await isBack();
      await nextSendGoesTo(to);
    });
  });
});

test.each(['external', 'account'] as const)(
  'the same model saved again before the request says so too: %s',
  async model => {
    await sendUntil(model, 'device data is read');
    f.save(model);
    await f.release();
    await isBack();
    expect(f.activeId()).toBe(f.current);
    await nextSendGoesTo(model);
  },
);

test.each(changes)(
  'a failed read after an unseen change says "not sent" too: from %s to %s',
  async (from, to) => {
    await sendUntil(from, 'device data is read');
    f.save(to);
    f.failData(true);
    await f.release();
    await waitFor(() => expect(f.activeId()).not.toBe(f.current));
    f.failData(false);
    await isBack();
    await nextSendGoesTo(to);
  },
);

test('a failed read without a change keeps its own text', async () => {
  await sendUntil('external', 'device data is read');
  f.failData(true);
  await f.release();
  await waitFor(() => expect(f.session().busy).toBeFalsy());
  expect(f.session().error).toBe(
    getRagConversationFailureCopy('retrieval_failed'),
  );
  expect(screen.queryByText(notSent)).toBeNull();
  expect(input().props.value).toBe(typed);
});

test.each(changes)(
  'after the request has left nothing says "not sent": from %s to %s',
  async (from, to) => {
    await sendUntil(from, 'the model answers');
    await type(later);
    f.save(to);
    await f.synchronize();
    await f.release();
    await waitFor(() => expect(f.activeId()).not.toBe(f.current));
    await waitFor(() => expect(f.session().busy).toBeFalsy());
    expect(screen.queryByText(notSent)).toBeNull();
    expect(f.session(f.current).error).not.toBe(notSent);
    // The question was sent, so only the new text goes on.
    expect(input().props.value).toBe(later);
    expect(f.requests).toEqual([from]);
  },
);

describe.each(stages)('new text typed while %s', stage => {
  test.each(changes)(
    'follows the returned question: from %s to %s',
    async (from, to) => {
      await sendUntil(from, stage);
      await type(later);
      f.save(to);
      await f.release();
      await waitFor(() => expect(f.activeId()).not.toBe(f.current));
      const both = `${typed}\n${later}`;
      await isBack(both);
      await nextSendGoesTo(to, both);
    },
  );
});

test.each(stages)('Stop by the person stays quiet while %s', async stage => {
  await sendUntil('external', stage);
  await fireEvent.press(screen.getByTestId('rag-conversation-cancel'));
  await f.release();
  await waitFor(() => expect(f.session().busy).toBeFalsy());
  expect(screen.queryByText(notSent)).toBeNull();
  expect(input().props.value).toBe(typed);
  expect(f.requests).toEqual([]);
  // The notice does not appear with a later change of the model either.
  f.save('on-device');
  await f.synchronize();
  expect(input().props.value).toBe(typed);
  expect(screen.queryByText(notSent)).toBeNull();
});

test('an edit takes the notice away', async () => {
  await sendUntil('external', 'the model is checked');
  f.save('on-device');
  await f.release();
  await waitFor(() => expect(f.activeId()).not.toBe(f.current));
  await isBack();
  await act(async () => type(later));
  expect(screen.queryByText(notSent)).toBeNull();
});
