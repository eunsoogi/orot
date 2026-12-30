import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import '../../../test-support/mocks/conversationExecution';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  beginConsentReset,
  finishConsentReset,
} from '../../agent/execution/consentRevision';
import { t } from '../../i18n';
import { conversationExecutionNative } from '../conversationExecutionNative';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import { appPhotoAuthority } from '../testSupport/appPhotoAuthority';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { photoTransport } from '../testSupport/earlierConversationFixture';
import { mockDirectPhotoAppState } from '../testSupport/mockDirectPhotoAppState';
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

jest.mock(
  'react-native-keychain',
  () =>
    require('../../../test-support/keychainMock').syntheticKeychain().module,
);
jest.mock('../../aiFeatures/integration/provider', () => ({
  ...jest.requireActual('../../aiFeatures/integration/provider'),
  resolveSelectedAiProvider: jest.fn(),
}));

const interrupted = t('ragConversation.photo.imageInterrupted');
let f: Awaited<ReturnType<typeof unsentMessageScreen>>;
let phone: ReturnType<typeof mockDirectPhotoAppState>;
beforeEach(() => {
  phone = mockDirectPhotoAppState();
});
afterEach(() => {
  f.close();
  phone.restore();
});

const moments = [
  'consent check',
  'background permission',
  'transfer',
  'transfer with background permission',
  'answer before it is saved',
] as const;
type Moment = (typeof moments)[number];

/** A photo with text that waits at one moment of its Send. */
async function sendUntil(moment: Moment, images?: readonly string[]) {
  f = await unsentMessageScreen();
  const native = conversationExecutionNative()!;
  const leased = moment !== 'transfer' && moment !== 'consent check';
  let release = () => {};
  const hold = (value: boolean) =>
    new Promise<boolean>(resolve => (release = () => resolve(value)));
  let waiting = false;
  const start = photoTransport(true, {
    // Only this model has the photo permission of the settings.
    modelId: 'gpt-6.2-sol',
    holdNative: moment.startsWith('transfer'),
  });
  jest.mocked(conversationExecutionNative).mockReturnValue(
    leased
      ? {
          ...native,
          begin: async () => {
            if (moment !== 'background permission') return true;
            waiting = true;
            return hold(true);
          },
          isActive: async () => {
            if (!start.mock.calls.length || moment.startsWith('transfer'))
              return true;
            waiting = true;
            return hold(true);
          },
        }
      : null,
  );
  const selected = (await ports.authorization())!.selected;
  const app = await appPhotoAuthority(selected);
  if (moment === 'consent check') {
    const grant = jest.mocked(ports.grant).getMockImplementation()!;
    jest.mocked(ports.grant).mockImplementationOnce(async (...args) => {
      const granted = await grant(...args);
      waiting = true;
      await hold(true);
      return granted;
    });
  }
  if (images)
    await act(async () =>
      f.store.directPhotoDrafts.replace(f.activeId(), images),
    );
  else await attachPhoto();
  await type();
  await pressSend();
  await waitFor(() =>
    expect(
      moment.startsWith('transfer') ? start.mock.calls.length : waiting,
    ).toBeTruthy(),
  );
  expect(input().props.value).toBe('');
  const sent =
    moment === 'consent check' || moment === 'background permission' ? 0 : 1;
  return { app, start, sent, release: () => act(async () => release()) };
}
/** Text, photo and reason are in the composer. */
async function isBack(sent: number, reason = sent ? interrupted : notSent) {
  expect(await screen.findByText(reason)).toBeTruthy();
  expect(screen.queryByText(sent ? notSent : interrupted)).toBeNull();
  expect(input().props.value).toBe(typed);
  expect(preview()).toBeTruthy();
  expect(f.draftsElsewhere()).toEqual([]);
}

/** The answer that had already arrived is shown, and the message stays sent. */
async function isAnswered() {
  expect(await screen.findByText(photoReply)).toBeTruthy();
  expect(screen.queryByText(interrupted)).toBeNull();
  expect(input().props.value).toBe('');
  expect(preview()).toBeNull();
}
const received = (moment: Moment) => moment === 'answer before it is saved';

const onDevice = { providerId: 'apple-foundation-models', modelId: 'system' };
const cloud = {
  providerId: 'chatgpt-plan:other:synthetic',
  modelId: 'synthetic',
};
const orders = ['the Send', 'the screen'] as const;

describe.each(moments)('a model is saved during: %s', moment => {
  test.each(
    orders.flatMap(first =>
      (['on-device', 'cloud', 'same'] as const).map(
        choice => [first, choice] as const,
      ),
    ),
  )('%s hears it first, %s model', async (first, choice) => {
    const { app, start, sent, release } = await sendUntil(moment);
    const save = () =>
      act(() =>
        app.save(
          choice === 'same'
            ? app.choice
            : choice === 'cloud'
              ? cloud
              : onDevice,
        ),
      );
    if (first === 'the Send') await save();
    if (choice !== 'same') f.chooseModel(choice);
    await f.changeRevision();
    await f.synchronize();
    if (first === 'the screen') await save();
    await release();
    // Another model opens another conversation; the same one keeps this answer.
    if (received(moment) && choice === 'same') await isAnswered();
    else await isBack(sent);
    expect(start).toHaveBeenCalledTimes(sent);
  });
});

const changes = ['sign-out', 'consent withdrawn', 'consent reset'] as const;
test.each(
  moments.flatMap(moment =>
    changes
      // Nothing announces a reset; a running transfer meets it at its answer.
      .filter(how => how !== 'consent reset' || !moment.startsWith('transfer'))
      .map(how => [how, moment] as const),
  ),
)('%s during: %s', async (how, moment) => {
  const { app, start, sent, release } = await sendUntil(moment);
  await act(async () => {
    if (how === 'sign-out') await app.signOut();
    else if (how === 'consent withdrawn') await app.withdrawConsent();
    else beginConsentReset();
  });
  await release();
  finishConsentReset();
  // The check itself finds that the consent is gone and names it.
  const reason =
    how === 'consent withdrawn' && moment === 'consent check'
      ? t('ragConversation.photo.imageSettingsRequired')
      : undefined;
  // What was sent while it was allowed is answered; nothing more is sent.
  if (received(moment)) await isAnswered();
  else await isBack(sent, reason);
  expect(start).toHaveBeenCalledTimes(sent);
});

test.each([2, 3])('all %i photos of a message return in order', async count => {
  // The same small picture with another density value is another photo.
  const images = ['AQAB', 'AgAC', 'AwAD']
    .slice(0, count)
    .map(density => syntheticDirectJPEG.replace('AQAB', density));
  const { app } = await sendUntil(
    'transfer with background permission',
    images,
  );
  f.chooseModel('cloud');
  await f.changeRevision();
  await f.synchronize();
  await act(() => app.save(cloud));
  expect(f.activeId()).not.toBe(f.current);
  expect(await screen.findByText(interrupted)).toBeTruthy();
  expect(input().props.value).toBe(typed);
  expect(f.store.directPhotoDrafts.read(f.activeId())).toEqual(images);
});

test('an account that is signed out while the app is away returns the message', async () => {
  const { app, start } = await sendUntil('transfer with background permission');
  await act(async () => phone.phase('background'));
  expect(input().props.value).toBe('');
  await act(() => app.signOut());
  await act(async () => phone.phase('active'));
  await isBack(1);
  expect(start).toHaveBeenCalledTimes(1);
});

test.each([false, true])(
  'the returned message goes out once with the next Send (background permission: %s)',
  async leased => {
    const { app } = await sendUntil(
      leased ? 'transfer with background permission' : 'transfer',
    );
    await act(() => app.save(app.choice));
    await isBack(1);
    const again = photoTransport(true, { modelId: 'gpt-6.2-sol' });
    await pressSend();
    expect(await screen.findByText(photoReply)).toBeTruthy();
    expect(again).toHaveBeenCalledTimes(1);
    expect(input().props.value).toBe('');
    expect(preview()).toBeNull();
    expect(screen.queryByText(interrupted)).toBeNull();
  },
);

test.each(['transfer', 'transfer with background permission'] as const)(
  'Stop by the person stays quiet: %s',
  async moment => {
    const { start } = await sendUntil(moment);
    await fireEvent.press(screen.getByTestId('rag-conversation-cancel'));
    await waitFor(() =>
      expect(screen.queryByTestId('rag-conversation-cancel')).toBeNull(),
    );
    expect(screen.queryByText(interrupted)).toBeNull();
    expect(screen.queryByText(notSent)).toBeNull();
    expect(start).toHaveBeenCalledTimes(1);
  },
);
