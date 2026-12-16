import { systemChoices } from '../src/layout/testSupport/systemSelectionTestSupport';
import '../test-support/mocks/backupReady';
import '../test-support/mocks/bloodPressureImport';
import '../test-support/mocks/observationImport';
import '../test-support/mocks/safeArea';
import '../test-support/mocks/availableAppleOption';
import { Alert } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { providerSuccess } from '@orot/model-runtime';
import App from '../App';
import { openFeatureModelChoices } from '../src/routes/testSupport/openFeatureModelChoices';
import {
  apple,
  localData,
  memoryRecord,
  selectionStore,
} from '../src/aiFeatures/integration/testSupport/featureServiceFixtures';
import type { AiFeatureServiceDependencies } from '../src/aiFeatures/integration/featureServices';
import type { ChatGPTSelectionServices } from '../src/providers/selection/chatGPTServices';
import type { OpenAIAccountSummary } from '../src/providers/openai';
import { createAppointmentStore } from '../test-support/appointmentStore';

afterEach(() => jest.restoreAllMocks());

test('refreshes provider state after connected accounts sign in and sign out', async () => {
  const account: OpenAIAccountSummary = {
    issuedClientID: 'synthetic-account',
    requiresSignIn: false,
    hasDirectPlanAccess: true,
  };
  let linkedAccounts: OpenAIAccountSummary[] = [];
  const listAccounts = jest.fn(async () => [...linkedAccounts]);
  const services: ChatGPTSelectionServices = {
    listAccounts,
    listModels: jest.fn(async () =>
      providerSuccess([
        {
          id: 'gpt-synthetic-id',
          slug: 'gpt-synthetic',
          displayName: 'GPT Synthetic',
        },
      ]),
    ),
    signIn: jest.fn(async () => {
      linkedAccounts = [account];
      return account;
    }),
    signOut: jest.fn(async () => {
      linkedAccounts = [];
      return 'revoked';
    }),
    cancelSignIn: jest.fn(),
  };
  const appointmentStore = createAppointmentStore();
  await render(
    <App
      loadAppointments={async () => appointmentStore.repository}
      loadRecordings={async () => []}
      aiFeatureServiceDependencies={providerDependencies(services)}
    />,
  );

  const openChatGPTDetail = async () => {
    await fireEvent.press(await screen.findByTestId('settings-open-accounts'));
    await fireEvent.press(
      await screen.findByTestId('settings-external-provider-chatgpt'),
    );
    await screen.findByTestId('chatgpt-account-setup');
  };
  const returnToSettings = async (label: string) => {
    await fireEvent.press(screen.getByTestId('navigation-back'));
    await screen.findByRole('button', { name: label });
    await fireEvent.press(screen.getByTestId('navigation-back'));
    await screen.findByTestId('settings-title');
  };
  const openModelsAfterCredentialChange = async () => {
    const priorCount = listAccounts.mock.calls.length;
    await fireEvent.press(screen.getByTestId('settings-open-provider'));
    await screen.findByTestId('settings-provider-screen');
    await waitFor(() =>
      expect(listAccounts.mock.calls.length).toBeGreaterThan(priorCount),
    );
  };

  await fireEvent.press(screen.getByTestId('navigation-tab-settings'));
  await openChatGPTDetail();
  await waitFor(() =>
    expect(screen.getByTestId('chatgpt-account-action')).toBeEnabled(),
  );
  await fireEvent.press(screen.getByTestId('chatgpt-account-action'));
  await screen.findByTestId('chatgpt-account-0');

  expect(services.signIn).toHaveBeenCalledTimes(1);
  await returnToSettings('ChatGPT, 연결됨');
  await openModelsAfterCredentialChange();
  await openFeatureModelChoices('conversation', 'ChatGPT');
  const refresh = await screen.findByTestId('settings-provider-load-models');
  await waitFor(() => expect(refresh).toBeEnabled());
  await fireEvent.press(refresh);
  await waitFor(() =>
    expect(systemChoices('conversation-feature-model-model')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'GPT Synthetic' }),
      ]),
    ),
  );
  expect(services.listModels).toHaveBeenCalledWith(account.issuedClientID);

  await fireEvent.press(screen.getByTestId('navigation-back'));
  await openChatGPTDetail();
  await waitFor(() =>
    expect(screen.getByTestId('chatgpt-account-sign-out')).toBeEnabled(),
  );
  const alert = jest.spyOn(Alert, 'alert');
  await fireEvent.press(screen.getByTestId('chatgpt-account-sign-out'));
  // Credential removal starts only after the user's explicit confirmation.
  expect(screen.getByTestId('chatgpt-account-sign-out')).toBeTruthy();
  await act(async () => {
    alert.mock.calls[0][2]![1].onPress!();
  });
  alert.mockRestore();
  await waitFor(() =>
    expect(screen.queryByTestId('chatgpt-account-sign-out')).toBeNull(),
  );

  expect(services.signOut).toHaveBeenCalledWith(account.issuedClientID);
  await returnToSettings('ChatGPT, 연결 안 됨');
  await openModelsAfterCredentialChange();
  const providers = screen.getByTestId('conversation-feature-model-provider');
  await waitFor(() => expect(providers).toBeEnabled());
  expect(
    systemChoices('conversation-feature-model-provider').some(
      item => item.label === 'ChatGPT',
    ),
  ).toBe(false);
  expect(screen.queryByTestId('settings-provider-load-models')).toBeNull();
  expect(
    systemChoices('conversation-feature-model-model').some(
      item => item.label === 'GPT Synthetic',
    ),
  ).toBe(false);
});

function providerDependencies(
  chatGPTServices: ChatGPTSelectionServices,
): AiFeatureServiceDependencies {
  return {
    selectedAi: {
      selectionStore: selectionStore(null),
      chatGPTServices,
      loadAppleOption: async () => apple,
    },
    loadLocalData: async () => localData([memoryRecord(1)]).data,
  };
}
