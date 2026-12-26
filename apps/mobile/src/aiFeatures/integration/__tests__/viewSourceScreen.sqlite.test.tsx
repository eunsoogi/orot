import '../../../../test-support/mocks/safeArea';
import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { EvidenceSourceDetailScreen } from '../EvidenceSourceDetailScreen';
import type { FileTurnModel } from '../testSupport/selectedFileTurnModels';
import { viewConversation } from '../testSupport/viewAnswerFixture';

afterEach(() => jest.restoreAllMocks());

const kinds: readonly FileTurnModel[] = [
  'on-device',
  'cloud without documents',
];
const notRead = '저장된 근거를 불러오지 못했어요. 다시 시도해 주세요.';
const edited = '저장된 근거가 바뀌었어요. 최신 기록에서 다시 확인해 주세요.';

test.each(kinds)(
  'an open source stays through a lock, and a press says why it cannot open: %s',
  async kind => {
    const conversation = await viewConversation(kind);
    const { device } = conversation;
    try {
      const view = 'overview_body_mass';
      const app = await conversation.launch();
      await app.askView({ tool: 'local-personal-records', view });
      const [cited] = app.shown().at(-1)!.citations!;
      const press = () =>
        render(
          <EvidenceSourceDetailScreen
            reference={cited!}
            onBack={() => {}}
            readSource={(reference, signal) =>
              app.registry.readSource(reference, signal, 'saved-source')
            }
          />,
        );
      const tree = () => JSON.stringify(screen.toJSON());

      let source = await press();
      await screen.findByTestId('ai-feature-source-content');
      const opened = tree();
      await act(async () => device.lock());
      expect(tree()).toBe(opened);
      await act(async () => device.unlock());
      expect(tree()).toBe(opened);
      await source.unmount();

      // The app can come back before the iPhone releases the protected data.
      device.lock();
      device.comeBack();
      source = await press();
      expect(await screen.findByText(notRead)).toBeTruthy();
      await source.unmount();
      device.unlock();
      source = await press();
      await screen.findByTestId('ai-feature-source-content');
      await waitFor(() => expect(tree()).toBe(opened));
      await source.unmount();

      await conversation.changeView(view, 'edit');
      source = await press();
      expect(await screen.findByText(edited)).toBeTruthy();
      await source.unmount();
      app.store.dispose();
    } finally {
      await conversation.close();
    }
  },
);
