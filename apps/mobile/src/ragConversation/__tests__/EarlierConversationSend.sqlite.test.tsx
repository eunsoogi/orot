import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { t } from '../../i18n';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import { useConversationSessions } from '../ConversationSessionsContext';
import {
  currentQuestion,
  earlierAnswer,
  earlierConversationFixture,
  earlierQuestion,
  photoTransport,
  type EarlierConversationEntry,
} from '../testSupport/earlierConversationFixture';

const typed = 'Synthetic typed message';
const notSent = t('ragConversation.preflight.failed');
type Fixture = Awaited<ReturnType<typeof earlierConversationFixture>>;
let f: Fixture;

async function open(
  entry: EarlierConversationEntry = 'reply',
  models?: Parameters<typeof earlierConversationFixture>[0],
) {
  f = await earlierConversationFixture(models);
  jest.mocked(useConversationSessions).mockReturnValue(f.store);
  await render(f.renderScreen());
  await f.openEarlier(entry);
  expect(f.activeId()).toBe(f.earlier);
}
const input = () => screen.getByTestId('rag-conversation-input');
const type = (text = typed) => fireEvent.changeText(input(), text);
const pressSend = () =>
  fireEvent.press(screen.getByTestId('rag-conversation-send'));
const sentQuestions = () => f.send.mock.calls.map(([question]) => question);

const attachPhoto = () =>
  fireEvent.press(screen.getByRole('button', { name: '사진 첨부' }));

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(ports.hasPicker).mockReturnValue(true);
});
afterEach(() => f.close());

describe.each<EarlierConversationEntry>(['reply', 'daily-reminder'])(
  'earlier conversation opened from a %s',
  entry => {
    test.each([
      ['on-device', 'external'],
      ['external', 'on-device'],
    ] as const)(
      'a typed message is stored and requested once in the current conversation (%s to %s)',
      async (...models) => {
        await open(entry, models);
        const before = await f.stored(f.earlier);
        await type();
        await pressSend();
        await waitFor(() => expect(f.send).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(f.session().busy).toBe(false));
        expect(f.activeId()).toBe(f.current);
        expect(sentQuestions()).toEqual([typed]);
        expect(await f.questions(f.current)).toEqual([currentQuestion, typed]);
        // The request holds the current conversation's turns and no earlier one.
        const history = JSON.stringify(f.send.mock.calls[0]![1]);
        expect(history).toContain(currentQuestion);
        expect(history).not.toContain(earlierQuestion);
        expect(history).not.toContain(earlierAnswer);
        expect(await f.stored(f.earlier)).toEqual(before);
        expect(f.session().draft).toBe('');
        expect(screen.getByText(typed)).toBeTruthy();
      },
    );

    test.each([typed, ''])(
      'a photo goes with its message to the current conversation: "%s"',
      async caption => {
        await open(entry);
        const start = photoTransport();
        const before = await f.stored(f.earlier);
        const currentBefore = JSON.stringify(await f.stored(f.current));
        await attachPhoto();
        if (caption) await type(caption);
        await pressSend();
        expect(await screen.findByText('합성 사진 설명')).toBeTruthy();
        expect(f.activeId()).toBe(f.current);
        expect(start).toHaveBeenCalledTimes(1);
        expect(start.mock.calls[0]![2].directPhoto).toMatchObject({
          text: caption,
        });
        expect(f.send).not.toHaveBeenCalled();
        expect(await f.stored(f.earlier)).toEqual(before);
        expect(JSON.stringify(await f.stored(f.current))).not.toBe(
          currentBefore,
        );
        expect(f.session().currentDisplayMessages).toEqual([
          expect.objectContaining({
            role: 'user',
            content: caption,
            photoAttached: true,
          }),
          expect.objectContaining({
            role: 'assistant',
            content: '합성 사진 설명',
          }),
        ]);
        expect(f.store.directPhotoDrafts.read(f.current)).toBeUndefined();
      },
    );
  },
);

test('a failed model check keeps the text and the photo and says why', async () => {
  await open();
  const start = photoTransport();
  await attachPhoto();
  await type();
  f.failModel();
  await pressSend();
  expect(await screen.findByText(notSent)).toBeTruthy();
  expect(input().props.value).toBe(typed);
  expect(screen.getByTestId('conversation-photo-preview')).toBeTruthy();
  expect(start).not.toHaveBeenCalled();
  expect(await f.questions(f.current)).toEqual([currentQuestion]);
  // The next Send completes the same message.
  f.restoreModel();
  await pressSend();
  expect(await screen.findByText('합성 사진 설명')).toBeTruthy();
  expect(f.activeId()).toBe(f.current);
  expect(start).toHaveBeenCalledTimes(1);
});

test('a retried history read takes the refused message along without sending it', async () => {
  await open();
  photoTransport();
  await attachPhoto();
  await type();
  f.failModel();
  await pressSend();
  expect(await screen.findByText(notSent)).toBeTruthy();
  f.restoreModel();
  await act(async () => f.store.synchronizeModel(true));
  expect(f.activeId()).toBe(f.current);
  expect(input().props.value).toBe(typed);
  expect(screen.getByTestId('conversation-photo-preview')).toBeTruthy();
  expect(await f.questions(f.current)).toEqual([currentQuestion]);
});

test('missing photo consent keeps both in the current composer with its own text', async () => {
  await open();
  const start = photoTransport(false);
  await attachPhoto();
  await type();
  await pressSend();
  expect(
    await screen.findByText(t('ragConversation.photo.imageSettingsRequired')),
  ).toBeTruthy();
  expect(f.activeId()).toBe(f.current);
  await waitFor(() => expect(input().props.value).toBe(typed));
  expect(screen.getByTestId('conversation-photo-preview')).toBeTruthy();
  expect(start).not.toHaveBeenCalled();
});

test('Stop during the check keeps the earlier conversation and the text', async () => {
  await open();
  await type();
  f.resolveModel.mockImplementationOnce(() => new Promise(() => {}));
  await pressSend();
  await act(async () => f.store.cancel(f.earlier));
  expect(f.activeId()).toBe(f.earlier);
  expect(f.session()).toMatchObject({ draft: typed, preparingSend: false });
  await pressSend();
  await waitFor(() => expect(sentQuestions()).toEqual([typed]));
});

test('text already waiting in the current conversation is neither sent nor lost', async () => {
  await open();
  await act(async () => f.store.setDraft(f.current, 'Synthetic waiting text'));
  await type();
  await pressSend();
  await waitFor(() => expect(sentQuestions()).toEqual([typed]));
  await waitFor(() =>
    expect(input().props.value).toBe('Synthetic waiting text'),
  );
});

test('a current conversation that is still answering keeps the text and says so', async () => {
  await open();
  await act(async () => f.store.select(f.current));
  f.send.mockImplementationOnce(() => new Promise(() => {}));
  await type('Synthetic running question');
  await pressSend();
  await waitFor(() => expect(f.session().busy).toBe(true));
  await f.openEarlier('reply');
  await type();
  await pressSend();
  expect(
    await screen.findByText(t('conversationSteering.failed')),
  ).toBeTruthy();
  expect(f.activeId()).toBe(f.current);
  expect(input().props.value).toBe(typed);
  expect(sentQuestions()).toEqual(['Synthetic running question']);
});

test('a conversation that is not loaded yet receives the message with its photo', async () => {
  await open();
  const start = photoTransport();
  await attachPhoto();
  await type();
  f.chooseModel('c');
  await pressSend();
  expect(await screen.findByText('합성 사진 설명')).toBeTruthy();
  expect([f.earlier, f.current]).not.toContain(f.activeId());
  expect(start.mock.calls[0]![2].directPhoto).toMatchObject({ text: typed });
});

test('a send whose other attachment cannot follow keeps the text and says why', async () => {
  await open();
  await type();
  // Files, recordings and saved materials call the session store themselves.
  await act(async () => f.store.send(f.earlier, f.send));
  expect(f.activeId()).toBe(f.current);
  expect(await screen.findByText(notSent)).toBeTruthy();
  expect(input().props.value).toBe(typed);
  expect(f.send).not.toHaveBeenCalled();
});
