import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { conversationModelConsent } from '../../agent/execution/testSupport/conversationModelConsent';
import {
  connectTextVendor,
  remoteConversationFixtureModel,
  reply,
  syntheticConversation,
} from '../../aiFeatures/integration/testSupport/remoteConversationHttp';
import { storedOverseasSelection } from '../../privacy/testSupport/storedOverseasSelection';
import { apiKeyProviders } from '../../providers/apiKey/apiKeyProviderRegistry';
import { withPromptSessionConnections } from '../../storage/testSupport/promptCheckpointSessions';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import { ConversationScreen } from '../ConversationScreen';
import { ConversationSessionsProvider } from '../ConversationSessionsContext';

// The gate reads its real store here, not the shared "already selected" setup.
jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);

const rowText =
  '국외 이전 동의를 선택하지 않아 보내지 않았어요. 설정의 기능별 모델에 있는 통합 동의에서 선택한 뒤 다시 시도해 주세요.';
const consentText =
  '이 요청에 필요한 처리 동의를 확인한 뒤 다시 시도해 주세요.';

let selection: ReturnType<typeof storedOverseasSelection>;
beforeEach(() => {
  selection = storedOverseasSelection();
});
afterEach(() => {
  jest.restoreAllMocks();
  selection.close();
});

type Vendor = (typeof apiKeyProviders)[number];
/** The Conversation screen over the app's own services, permission check and
 * adapter. Only the key, the stored permission and the HTTP reply are synthetic. */
async function conversation(
  vendor: Vendor,
  exercise: (app: {
    consent: ReturnType<typeof conversationModelConsent>;
    requests: readonly unknown[];
    send: () => Promise<void>;
  }) => Promise<void>,
) {
  await withPromptSessionConnections(async (_first, target) => {
    await connectTextVendor(vendor, 200_000);
    const consent = conversationModelConsent(
      {
        providerId: vendor.id,
        modelId: remoteConversationFixtureModel(vendor),
      },
      vendor.recipient,
      'saved-results',
    );
    const { services, requests } = syntheticConversation(
      target,
      [reply(vendor)],
      { consent },
    );
    const view = await render(
      <ConversationSessionsProvider>
        <ConversationScreen
          onSend={(question, history, signal, observer) =>
            services.sendRagMessage(question, history, signal, {
              ...observer,
              suppressContextualOpening: true,
            })
          }
          onBack={jest.fn()}
          onOpenSource={jest.fn()}
        />
      </ConversationSessionsProvider>,
    );
    const button = () => screen.getByTestId('rag-conversation-send');
    await exercise({
      consent,
      requests,
      async send() {
        await fireEvent.changeText(
          screen.getByTestId('rag-conversation-input'),
          '고마워요.',
        );
        await waitFor(() => expect(button()).toBeEnabled());
        await fireEvent(button(), 'composerPress');
        await waitFor(() =>
          expect(screen.queryByTestId('rag-conversation-cancel')).toBeNull(),
        );
      },
    });
    await view.unmount();
  });
}
const shownError = () => screen.getByTestId('rag-conversation-error');

describe.each(apiKeyProviders.map(vendor => [vendor.id, vendor] as const))(
  'a message to %s',
  (_id, vendor) => {
    test('names the row when only the row is missing, sends nothing, and is sent after it is selected', async () => {
      await conversation(vendor, async ({ requests, send }) => {
        await send();
        await waitFor(() => expect(shownError()).toHaveTextContent(rowText));
        expect(screen.queryByText(consentText)).toBeNull();
        expect(requests).toEqual([]);

        await selection.choose(true);
        await send();
        await waitFor(() => expect(requests).toHaveLength(1));
        expect(await screen.findByText(/^천만에요!/)).toBeTruthy();
        expect(screen.queryByText(rowText)).toBeNull();
      });
    });

    test.each([false, true])(
      'keeps the general text when its own consent is missing, row selected: %s',
      async selected => {
        await selection.choose(selected);
        await conversation(vendor, async ({ consent, requests, send }) => {
          consent.withdraw();
          await send();
          await waitFor(() =>
            expect(shownError()).toHaveTextContent(consentText),
          );
          expect(screen.queryByText(rowText)).toBeNull();
          expect(requests).toEqual([]);
        });
      },
    );
  },
);

test('a row that could not be read is not called unselected', async () => {
  await selection.choose(true);
  jest
    .spyOn(unifiedConsentChoicesStore, 'read')
    .mockRejectedValue(new Error('Synthetic lock'));
  await conversation(apiKeyProviders[0]!, async ({ requests, send }) => {
    await send();
    await waitFor(() => expect(shownError()).toHaveTextContent(consentText));
    expect(requests).toEqual([]);
  });
});
