import '../../../../test-support/mocks/safeArea';
import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { ConversationMessage } from '../../../ragConversation/ConversationMessage';
import { ResolveArchivedCitationContext } from '../../../ragConversation/useArchivedCitationOpen';
import { EvidenceSourceDetailScreen } from '../EvidenceSourceDetailScreen';
import {
  newestTurn,
  reopenedConversation,
} from '../testSupport/reopenedConversation';
import type { FileTurnModel } from '../testSupport/selectedFileTurnModels';
import { viewConversation } from '../testSupport/viewAnswerFixture';

const { DatabaseSync } = jest.requireActual<{
  DatabaseSync: { prototype: { prepare: (sql: string) => unknown } };
}>('node:sqlite');
afterEach(() => jest.restoreAllMocks());

const kinds: readonly FileTurnModel[] = [
  'on-device',
  'cloud without documents',
];
const notRead = '저장된 근거를 불러오지 못했어요. 다시 시도해 주세요.';

test.each(kinds)(
  'a press on a saved source while locked names the failed read, and its retry opens it after the unlock: %s',
  async kind => {
    const conversation = await viewConversation(kind);
    const { device } = conversation;
    try {
      const first = await conversation.launch();
      const view = 'next_appointment';
      await first.askView({ tool: 'local-personal-records', view });
      const turn = newestTurn(first);
      const { app, archive, answer } = await reopenedConversation(
        conversation,
        first,
        [turn],
      );
      const onOpenSource = jest.fn();
      const onLinkError = jest.fn();
      const tree = () => JSON.stringify(screen.toJSON());
      const showAnswer = () =>
        render(
          <ResolveArchivedCitationContext.Provider value={archive.resolve}>
            <ConversationMessage
              message={answer(turn)!}
              onOpenSource={onOpenSource}
              onLinkError={onLinkError}
            />
          </ResolveArchivedCitationContext.Provider>,
        );
      const message = await showAnswer();
      const shown = tree();
      await act(async () => {
        device.lock();
        // The app can come back before the iPhone releases the data.
        device.comeBack();
      });
      await fireEvent.press(screen.getByTestId(/-citation-0$/u));
      await waitFor(() => expect(onOpenSource).toHaveBeenCalledTimes(1));
      expect(onLinkError).not.toHaveBeenCalled();
      expect(tree()).toBe(shown);
      await message.unmount();

      const [reference, sourceOwner] = onOpenSource.mock.calls[0]!;
      const source = await render(
        <EvidenceSourceDetailScreen
          reference={reference}
          sourceOwner={sourceOwner}
          onBack={() => {}}
          readSource={async () => ({ status: 'missing' })}
          readColdSource={archive.read}
        />,
      );
      const retry = () =>
        fireEvent.press(screen.getByTestId('ai-feature-source-retry'));
      expect(await screen.findByText(notRead)).toBeTruthy();
      const read = jest.spyOn(DatabaseSync.prototype, 'prepare');
      await retry();
      expect(await screen.findByText(notRead)).toBeTruthy();
      expect(read).not.toHaveBeenCalled();
      await act(async () => device.unlock());
      await retry();
      await screen.findByTestId('ai-feature-source-content');
      expect(read).toHaveBeenCalled();
      read.mockRestore();
      expect(screen.queryByText(notRead)).toBeNull();
      const opened = tree();
      expect(opened).toContain('Synthetic clinic');
      // An open source stays as it is.
      await act(async () => device.lock());
      expect(tree()).toBe(opened);
      await act(async () => device.unlock());
      expect(tree()).toBe(opened);
      await source.unmount();
      app.store.dispose();
    } finally {
      await conversation.close();
    }
  },
);
