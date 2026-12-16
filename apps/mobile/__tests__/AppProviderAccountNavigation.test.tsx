import { reportOrdinaryPhoneGeometry } from '../test-support/reportOrdinaryPhoneGeometry';
import {
  getSharedBack,
  requestSharedBack,
} from '../test-support/requestSharedBack';
import '../test-support/mocks/backupReady';
import '../test-support/mocks/bloodPressureImport';
import '../test-support/mocks/observationImport';
import '../test-support/mocks/safeArea';
import '../test-support/mocks/availableAppleOption';
import { pressAlertButton } from '../test-support/pressAlertButton';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import { openGeometry } from '../src/navigation/testSupport/navigationOpenGeometry';
import { providerSelectionText } from '../src/providers/selection/text';
import { navigationText } from '../src/i18n/navigation';
import {
  apple,
  localData,
  memoryRecord,
  selectionStore,
} from '../src/aiFeatures/integration/testSupport/featureServiceFixtures';
import type { AiFeatureServiceDependencies } from '../src/aiFeatures/integration/featureServices';
import type { ChatGPTSelectionServices } from '../src/providers/selection/chatGPTServices';
import { providerSuccess } from '@orot/model-runtime';
import App from '../App';
import { systemChoices } from '../src/layout/testSupport/systemSelectionTestSupport';
import { openFeatureModelChoices } from '../src/routes/testSupport/openFeatureModelChoices';
import { createAppointmentStore } from '../test-support/appointmentStore';
afterEach(() => jest.restoreAllMocks());
test.each(['compact', 'duo'] as const)(
  'opens ChatGPT account details without model-picker copy and returns in %s',
  async layout => {
    const store = createAppointmentStore();
    await render(
      <App
        loadAppointments={async () => store.repository}
        loadRecordings={async () => []}
        aiFeatureServiceDependencies={providerDependencies({
          listAccounts: jest.fn(async () => []),
          listModels: jest.fn() as ChatGPTSelectionServices['listModels'],
          signIn: jest.fn() as ChatGPTSelectionServices['signIn'],
          signOut: jest.fn() as ChatGPTSelectionServices['signOut'],
          cancelSignIn: jest.fn(),
        })}
      />,
    );

    if (layout === 'duo') {
      await fireEvent(
        screen.getByTestId('navigation-window-geometry-sensor'),
        'geometryChange',
        {
          nativeEvent: { ...openGeometry, navigationSide: 'right' },
        },
      );
      expect(
        await screen.findByTestId('navigation-right-rail-host'),
      ).toBeVisible();
    }
    await fireEvent.press(screen.getByTestId('navigation-tab-settings'));
    await fireEvent.press(screen.getByTestId('settings-open-accounts'));
    expect(await screen.findByTestId('settings-accounts-screen')).toBeTruthy();
    expect(
      await screen.findByRole('header', { name: '외부 제공자' }),
    ).toBeTruthy();
    expect(screen.queryByTestId('chatgpt-account-setup')).toBeNull();
    await fireEvent.press(
      screen.getByTestId('settings-external-provider-chatgpt'),
    );
    expect(await screen.findByRole('header', { name: 'ChatGPT' })).toBeTruthy();
    expect(await screen.findByTestId('chatgpt-account-setup')).toBeVisible();
    expect(
      await screen.findByTestId('chatgpt-empty-account-card'),
    ).toBeVisible();
    expect(screen.queryByText(providerSelectionText.introduction)).toBeNull();
    expect(screen.getByTestId('chatgpt-account-privacy')).toBeVisible();
    expect(screen.getByTestId('chatgpt-account-privacy-policy')).toBeVisible();
    if (layout === 'compact') await reportOrdinaryPhoneGeometry();
    const backKind = layout === 'duo' ? 'visible' : 'gesture';
    expect(getSharedBack().kind).toBe(backKind);
    await requestSharedBack();
    expect(
      await screen.findByTestId('settings-external-provider-list'),
    ).toBeTruthy();
    expect(screen.queryByTestId('provider-option-0')).toBeNull();
    expect(getSharedBack().kind).toBe(backKind);
    await requestSharedBack();
    await waitFor(() =>
      expect(screen.getByTestId('settings-title')).toBeTruthy(),
    );
  },
);

test('keeps model selection and account management on separate Settings screens', async () => {
  const accountID = 'synthetic-account';
  const services: ChatGPTSelectionServices = {
    listAccounts: jest.fn().mockResolvedValue([
      {
        issuedClientID: accountID,
        requiresSignIn: false,
        hasDirectPlanAccess: true,
      },
    ]),
    listModels: jest
      .fn()
      .mockResolvedValue(
        providerSuccess([
          { slug: 'gpt-synthetic', displayName: 'GPT Synthetic' },
        ]),
      ),
    signIn: jest.fn() as ChatGPTSelectionServices['signIn'],
    signOut: jest.fn() as ChatGPTSelectionServices['signOut'],
    cancelSignIn: jest.fn(),
  };
  const appointmentStore = createAppointmentStore();
  await render(
    <App
      loadAppointments={async () => appointmentStore.repository}
      loadRecordings={async () => []}
      aiFeatureServiceDependencies={providerDependencies(
        services,
        selectionStore(null),
      )}
    />,
  );

  await fireEvent.press(screen.getByTestId('navigation-tab-settings'));
  await fireEvent.press(screen.getByTestId('settings-open-provider'));
  expect(await screen.findByTestId('settings-provider-screen')).toBeTruthy();
  await openFeatureModelChoices('conversation', 'ChatGPT');
  expect(
    await screen.findByTestId('settings-provider-load-models'),
  ).toBeTruthy();
  expect(screen.queryByTestId('chatgpt-account-action')).toBeNull();
  expect(screen.queryByTestId('chatgpt-account-sign-out')).toBeNull();

  await fireEvent.press(screen.getByTestId('settings-provider-load-models'));
  await waitFor(() =>
    expect(services.listModels).toHaveBeenCalledWith(accountID),
  );
  await waitFor(() =>
    expect(systemChoices('conversation-feature-model-model')).toContainEqual(
      expect.objectContaining({ label: 'GPT Synthetic', checked: false }),
    ),
  );
  expect(services.signIn).not.toHaveBeenCalled();
  expect(services.signOut).not.toHaveBeenCalled();

  await requestSharedBack();
  expect(await screen.findByTestId('settings-title')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('settings-open-accounts'));
  expect(await screen.findByTestId('settings-accounts-screen')).toBeTruthy();
  expect(screen.queryByTestId('provider-option-0')).toBeNull();
  expect(screen.queryByTestId('settings-provider-load-models')).toBeNull();
  expect(screen.queryByTestId('chatgpt-account-sign-out')).toBeNull();
  await fireEvent.press(
    screen.getByTestId('settings-external-provider-chatgpt'),
  );
  expect(await screen.findByTestId('chatgpt-account-sign-out')).toBeTruthy();
});

test('keeps sign-in on the Settings account detail until shared Back is confirmed', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  let resolveSignIn!: (
    result: Awaited<ReturnType<ChatGPTSelectionServices['signIn']>>,
  ) => void;
  const signIn = jest.fn(
    () =>
      new Promise<Awaited<ReturnType<ChatGPTSelectionServices['signIn']>>>(
        resolve => {
          resolveSignIn = resolve;
        },
      ),
  );
  const signInResult = {
    issuedClientID: 'synthetic-account',
    requiresSignIn: true,
    hasDirectPlanAccess: false,
  };
  const cancelSignIn = jest.fn(() => resolveSignIn(signInResult));
  const chatGPTServices: ChatGPTSelectionServices = {
    listAccounts: jest.fn(async () => []),
    listModels: jest.fn() as ChatGPTSelectionServices['listModels'],
    signIn,
    signOut: jest.fn() as ChatGPTSelectionServices['signOut'],
    cancelSignIn,
  };
  const store = createAppointmentStore();
  await render(
    <App
      loadAppointments={async () => store.repository}
      loadRecordings={async () => []}
      aiFeatureServiceDependencies={providerDependencies(chatGPTServices)}
    />,
  );

  await fireEvent.press(screen.getByTestId('navigation-tab-settings'));
  await fireEvent.press(screen.getByTestId('settings-open-accounts'));
  await fireEvent.press(
    await screen.findByTestId('settings-external-provider-chatgpt'),
  );
  expect(await screen.findByRole('header', { name: 'ChatGPT' })).toBeTruthy();
  await waitFor(() =>
    expect(screen.getByTestId('chatgpt-account-action')).toBeEnabled(),
  );
  const signInPress = fireEvent.press(
    screen.getByTestId('chatgpt-account-action'),
  );
  await waitFor(() =>
    expect(screen.getByTestId('chatgpt-cancel-sign-in')).toBeTruthy(),
  );

  await requestSharedBack();
  await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
  expect(alert.mock.calls[0]?.[0]).toBe(
    navigationText.leaveAccountConnection.title,
  );
  await pressAlertButton(alert, 0);
  expect(screen.getByTestId('chatgpt-cancel-sign-in')).toBeTruthy();
  expect(cancelSignIn).not.toHaveBeenCalled();
  await requestSharedBack();
  await waitFor(() => expect(alert).toHaveBeenCalledTimes(2));
  await pressAlertButton(alert, 1);
  expect(
    await screen.findByTestId('settings-external-provider-list'),
  ).toBeTruthy();
  await requestSharedBack();
  await waitFor(() =>
    expect(screen.getByTestId('settings-title')).toBeTruthy(),
  );
  expect(cancelSignIn).toHaveBeenCalledTimes(1);
  await signInPress;
});
function providerDependencies(
  chatGPTServices: ChatGPTSelectionServices,
  store = selectionStore(null),
): AiFeatureServiceDependencies {
  return {
    selectedAi: {
      selectionStore: store,
      chatGPTServices,
      loadAppleOption: async () => apple,
    },
    loadLocalData: async () => localData([memoryRecord(1)]).data,
  };
}
