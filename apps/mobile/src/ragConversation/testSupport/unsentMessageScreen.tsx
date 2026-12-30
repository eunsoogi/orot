import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { replyFocus } from '../../replyNotifications/replyFocus';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import { useConversationSessions } from '../ConversationSessionsContext';
import { earlierConversationFixture } from './earlierConversationFixture';

export const typed = 'Synthetic typed message';
export const photoReply = '합성 사진 설명';
export const notSent = t('ragConversation.preflight.failed');
export const interrupted = t('ragConversation.photo.imageInterrupted');

/** The Conversation screen with a message that was not sent yet. */
export async function unsentMessageScreen(
  ...options: Parameters<typeof earlierConversationFixture>
) {
  jest.clearAllMocks();
  jest.mocked(ports.hasPicker).mockReturnValue(true);
  const f = await earlierConversationFixture(...options);
  jest.mocked(useConversationSessions).mockReturnValue(f.store);
  await render(f.renderScreen());
  return {
    ...f,
    /** The app draws the screen again with a new selection number. */
    async changeRevision() {
      f.nextRevision();
      await screen.rerender(f.renderScreen());
    },
    synchronize: () => act(async () => f.store.synchronizeModel(true)),
    draftsElsewhere: () =>
      f.store
        .getSnapshot()
        .sessions.filter(item => item.id !== f.activeId() && item.draft),
    close() {
      const target = replyFocus.get();
      if (target) replyFocus.clear(target);
      f.close();
    },
  };
}
export const input = () => screen.getByTestId('rag-conversation-input');
export const type = (text = typed) => fireEvent.changeText(input(), text);
export const pressSend = () =>
  fireEvent.press(screen.getByTestId('rag-conversation-send'));
/** The attachment menu of the composer; its choice counts once it is closed. */
export async function attachPhoto() {
  await fireEvent.press(
    screen.getByRole('button', { name: t('ragConversation.attachment.open') }),
  );
  const choice = screen.getByTestId('attachment-choice-photos');
  const { onDismiss } = screen.getByTestId(
    'conversation-attachment-sheet',
  ).props;
  await fireEvent.press(choice);
  await act(async () => {
    onDismiss();
  });
}
export const preview = () => screen.queryByTestId('conversation-photo-preview');

/** Two other models that a person can choose. */
export const onDevice = {
  providerId: 'apple-foundation-models',
  modelId: 'system',
};
export const cloud = {
  providerId: 'chatgpt-plan:other:synthetic',
  modelId: 'synthetic',
};

/** The answer that had already arrived is shown, and the message stays sent. */
export async function isAnswered() {
  expect(await screen.findByText(photoReply)).toBeTruthy();
  expect(screen.queryByText(interrupted)).toBeNull();
  expect(input().props.value).toBe('');
  expect(preview()).toBeNull();
}
