import '../testSupport/mockDirectPhotoPorts';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { ConversationSteeringComposer } from '../ConversationSteeringComposer';
import { conversationHistoryPayload } from '../conversationHistoryPayload';
import {
  directPhotoComposerFixture,
  onPickOCR,
  onSendText,
} from '../testSupport/directPhotoComposerFixture';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';

const attach = () =>
  fireEvent.press(screen.getByRole('button', { name: '사진 첨부' }));
const send = () => fireEvent.press(screen.getByTestId('rag-conversation-send'));
const databases: Array<() => void> = [];
async function fixture(
  options?: Parameters<typeof directPhotoComposerFixture>[0],
) {
  const f = await directPhotoComposerFixture(options);
  databases.push(f.close);
  return f;
}
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(ports.hasPicker).mockReturnValue(true);
});
afterEach(() => {
  for (const close of databases.splice(0)) close();
});

test('an image without text traverses the attached composer and only the dedicated authorized transport', async () => {
  const f = await fixture();
  await render(f.view);
  await attach();
  expect(screen.getByTestId('conversation-photo-preview')).toBeTruthy();
  expect(f.start).not.toHaveBeenCalled();
  await send();
  expect(await screen.findByText('합성 이미지 설명')).toBeTruthy();
  expect(f.start).toHaveBeenCalledTimes(1);
  expect(f.start).toHaveBeenCalledWith('image-request', 'synthetic-owner', {
    model: 'gpt-6.2-sol',
    directPhoto: { text: '', jpegBase64: syntheticDirectJPEG },
  });
  expect(f.ordinary).not.toHaveBeenCalled();
  expect(onSendText).not.toHaveBeenCalled();
  expect(screen.getByTestId('conversation-sent-photo-image')).toBeTruthy();
  expect(f.session().messages).toEqual([]);
  expect(conversationHistoryPayload(f.session().messages, 'next')).toEqual([]);
  expect(await f.storage.listTimeline('selected', 0)).toEqual({
    items: [],
    nextCursor: null,
  });
  expect(f.session().savedHistoryDisplay).toEqual([]);
});

test('nothing is kept from a direct photo and its words', async () => {
  const f = await fixture();
  const authored = 'For future replies, I prefer concise answers.';
  const change = {
    item: 'memory' as const,
    action: 'save' as const,
    from: authored,
    text: authored,
  };
  const sessionId = f.session().id;
  await render(f.view);
  await act(() => f.store.setDraft(sessionId, authored));
  await attach();
  await send();
  expect(await screen.findByText('합성 이미지 설명')).toBeTruthy();
  expect(f.start).toHaveBeenCalledWith('image-request', 'synthetic-owner', {
    model: 'gpt-6.2-sol',
    directPhoto: { text: authored, jpegBase64: syntheticDirectJPEG },
  });
  expect(f.onAnswerStored).not.toHaveBeenCalled();
  expect(await f.storage.listCompletionIdentities()).toEqual([]);

  await act(async () => {
    f.store.setDraft(sessionId, authored);
    await f.store.send(
      sessionId,
      async (question, history, signal, observer) => {
        expect(history).toEqual([]);
        const answer = 'Synthetic ordinary reply';
        await observer!.onRetentionCandidate!(
          {
            question,
            answer,
            modelId: 'synthetic',
            providerId: 'synthetic',
            changes: [change],
            sources: [],
            citations: [],
          },
          signal!,
        );
        return { status: 'answer', answer, citations: [] };
      },
    );
  });
  expect(f.onAnswerStored).toHaveBeenCalledTimes(1);
  expect(f.onAnswerStored).toHaveBeenCalledWith(
    expect.objectContaining({ question: authored }),
    [change],
    undefined,
  );
});

test.each(['denied', 'retired', 'unsupported'])(
  '%s makes no transfer and never offers OCR',
  async condition => {
    const f = await fixture({
      supported: condition !== 'unsupported',
      granted: condition !== 'denied',
      holdGrant: condition === 'retired',
    });
    await render(f.view);
    await attach();
    await send();
    if (condition === 'denied')
      expect(
        await screen.findByText(/사진 전송에 동의하지 않았거나/),
      ).toBeTruthy();
    if (condition === 'retired') await act(() => f.retire());
    if (condition === 'unsupported')
      expect(
        await screen.findByText(
          /선택한 AI에서 사진을 이미지로 전송할 수 없어요/,
        ),
      ).toBeTruthy();
    expect(onPickOCR).not.toHaveBeenCalled();
    expect(f.start).not.toHaveBeenCalled();
    expect(f.ordinary).not.toHaveBeenCalled();
    expect(onSendText).not.toHaveBeenCalled();
  },
);

test('Stop cancels the sole native image request and clears its transient preview', async () => {
  const f = await fixture({ hold: true });
  await render(f.view);
  await attach();
  await send();
  await waitFor(() => expect(f.start).toHaveBeenCalledTimes(1));
  expect(screen.getByText(/전송 중/)).toBeTruthy();
  await fireEvent.press(screen.getByTestId('rag-conversation-cancel'));
  await waitFor(() => expect(f.cancel).toHaveBeenCalledWith('image-request'));
  expect(screen.queryByText(/전송 중/)).toBeNull();
  expect(screen.queryByTestId('conversation-photo-preview')).toBeNull();
  expect(f.ordinary).not.toHaveBeenCalled();
});

test('an accepted photo-only send does not consume or send the newly edited draft', async () => {
  const f = await fixture({ holdGrant: true, hold: true });
  await render(f.view);
  await attach();
  await send();
  expect(ports.grant).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/전송 중/)).toBeTruthy();
  expect(f.start).not.toHaveBeenCalled();
  const sessionId = f.store.getSnapshot().activeId;
  await act(() => f.store.setDraft(sessionId, 'A newer synthetic question'));
  await act(() => f.release());
  await waitFor(() => expect(f.start).toHaveBeenCalledTimes(1));
  expect(f.start.mock.calls[0]?.[2].directPhoto?.text).toBe('');
  expect(f.session().draft).toBe('A newer synthetic question');
});

test('a completed native reply is never published or saved after its grant retires during the local write', async () => {
  let release!: () => void;
  let start!: () => void;
  const writing = new Promise<void>(resolve => {
    start = resolve;
  });
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  const f = await fixture({
    beforeWrite: async () => {
      start();
      await held;
    },
  });
  await render(f.view);
  await attach();
  await send();
  await writing;
  expect(f.start).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('합성 이미지 설명')).toBeNull();
  await act(async () => {
    f.retire();
    release();
  });
  await waitFor(() =>
    expect(screen.queryByTestId('conversation-photo-preview')).toBeNull(),
  );
  expect(screen.queryByText('합성 이미지 설명')).toBeNull();
  expect(
    (await f.storage.listTimeline('selected', 0, undefined, 10, true)).items,
  ).toEqual([]);
  expect(f.session().savedHistoryDisplay).toEqual([]);
  expect(f.start).toHaveBeenCalledTimes(1);
});

test('a missing native image picker never falls back to OCR or prevents typed Send', async () => {
  jest.mocked(ports.hasPicker).mockReturnValue(false);
  const f = await fixture();
  await act(() => f.store.setDraft(f.session().id, 'A typed question'));
  await render(
    <ConversationSteeringComposer
      store={f.store}
      session={f.session()}
      photo={{ status: 'empty', onSelect: onPickOCR, onRemove: jest.fn() }}
      onSend={onSendText}
      onCancel={jest.fn()}
      onChangeText={jest.fn()}
    />,
  );
  expect(screen.getByRole('button', { name: '사진 첨부' })).toBeDisabled();
  await attach();
  expect(ports.pick).not.toHaveBeenCalled();
  expect(onPickOCR).not.toHaveBeenCalled();
  await send();
  expect(onSendText).toHaveBeenCalledTimes(1);
  expect(f.start).not.toHaveBeenCalled();
});
