import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { replyFocus } from '../../replyNotifications/replyFocus';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import { useConversationSessions } from '../ConversationSessionsContext';
import { earlierConversationFixture } from './earlierConversationFixture';

export const typed = 'Synthetic typed message';
export const photoReply = '합성 사진 설명';
export const notSent = t('ragConversation.preflight.failed');

/** The Conversation screen with a message that was not sent yet. */
export async function unsentMessageScreen(
  models?: Parameters<typeof earlierConversationFixture>[0],
) {
  jest.clearAllMocks();
  jest.mocked(ports.hasPicker).mockReturnValue(true);
  const f = await earlierConversationFixture(models);
  jest.mocked(useConversationSessions).mockReturnValue(f.store);
  await render(f.renderScreen());
  return {
    ...f,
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
export const attachPhoto = () =>
  fireEvent.press(screen.getByRole('button', { name: '사진 첨부' }));
export const preview = () => screen.queryByTestId('conversation-photo-preview');
