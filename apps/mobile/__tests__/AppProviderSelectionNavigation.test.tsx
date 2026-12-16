import { reportOrdinaryPhoneGeometry } from '../test-support/reportOrdinaryPhoneGeometry';
import {
  chooseSystemOption,
  systemChoices,
} from '../src/layout/testSupport/systemSelectionTestSupport';
import {
  getSharedBack,
  requestSharedBack,
} from '../test-support/requestSharedBack';
import { openFeatureModelChoices } from '../src/routes/testSupport/openFeatureModelChoices';
import { pressAlertButton } from '../test-support/pressAlertButton';
// Native authority persistence is isolated; the real suspend/selection sequence remains.
import '../test-support/mocks/backupReady';
import '../test-support/mocks/bloodPressureImport';
import '../test-support/mocks/observationImport';
import '../test-support/mocks/safeArea';
import '../test-support/mocks/availableAppleOption';
jest.mock('../src/storage/settingsConsentAuthority', () =>
  jest.requireActual(
    '../src/agent/execution/testSupport/syntheticConsentAuthority',
  ),
);
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { openSqliteTestDatabase } from '../../../packages/storage/__tests__/sqliteTestDatabase';
import { createSettingsConsentStorage } from '../src/storage/settingsConsentStorage';
import { settingsConsentRepository } from '../src/storage/settingsConsentRepository';
import { Alert } from 'react-native';
import type { ComponentProps } from 'react';
import type { ChatGPTSelectionServices } from '../src/providers/selection/chatGPTServices';
import { nativeChatGPTSelectionServices } from '../src/providers/selection/chatGPTServices';
import type {
  ProviderSelection,
  ProviderSelectionStore,
} from '../src/providers/selection/types';
import { navigationText } from '../src/i18n/navigation';
import {
  apple,
  localData,
  memoryRecord,
  selectionStore,
} from '../src/aiFeatures/integration/testSupport/featureServiceFixtures';
import type { AiFeatureServiceDependencies } from '../src/aiFeatures/integration/featureServices';
import App from '../App';
import { createAppointmentStore } from '../test-support/appointmentStore';

jest.mock('../src/storage/settingsConsentRepository', () => ({
  settingsConsentRepository: jest.fn(),
}));

// Route behavior is tested with native storage unopened and deterministic safe-area insets.

afterEach(() => jest.restoreAllMocks());

async function renderApp(props: ComponentProps<typeof App> = {}) {
  const appointmentStore = createAppointmentStore();
  await render(
    <App
      loadAppointments={async () => appointmentStore.repository}
      loadRecordings={async () => []}
      {...props}
    />,
  );
}

async function openProviderSettings() {
  await fireEvent.press(screen.getByTestId('navigation-tab-settings'));
  await waitFor(() =>
    expect(screen.getByTestId('settings-title')).toBeTruthy(),
  );
  await fireEvent.press(screen.getByTestId('settings-open-provider'));
}

test('routes Settings provider controls through shared Back', async () => {
  await renderApp();
  await openProviderSettings();
  await waitFor(() =>
    expect(screen.getByTestId('settings-provider-screen')).toBeTruthy(),
  );
  await openFeatureModelChoices('conversation', 'Apple');
  expect(
    systemChoices('conversation-feature-model-model').some(
      item => item.label === 'Apple Intelligence',
    ),
  ).toBe(true);
  expect(screen.queryByTestId('chatgpt-account-action')).toBeNull();
  expect(screen.queryByTestId('chatgpt-account-sign-out')).toBeNull();
  await reportOrdinaryPhoneGeometry();
  expect(getSharedBack().kind).toBe('gesture');
  await requestSharedBack();
  await waitFor(() =>
    expect(screen.getByTestId('settings-title')).toBeTruthy(),
  );

  await fireEvent.press(screen.getByTestId('settings-open-provider'));
  await waitFor(() =>
    expect(screen.getByTestId('settings-provider-screen')).toBeTruthy(),
  );
  await requestSharedBack();
  await waitFor(() =>
    expect(screen.getByTestId('settings-title')).toBeTruthy(),
  );
});

test('retains a committed selection without a model subtitle on Settings', async () => {
  const sqlite = openSqliteTestDatabase(':memory:');
  jest
    .mocked(settingsConsentRepository)
    .mockResolvedValue(createSettingsConsentStorage(sqlite.database));
  try {
    const store = persistedSelectionStore(null);
    await renderApp({
      aiFeatureServiceDependencies: providerDependencies(store),
    });

    await openProviderSettings();
    await openFeatureModelChoices('conversation', 'Apple');
    await chooseSystemOption(
      'conversation-feature-model-model',
      'Apple Intelligence',
    );
    await fireEvent.press(screen.getByTestId('provider-selection-confirm'));

    expect(
      await screen.findByTestId('inference-disclosure-recipient'),
    ).toHaveTextContent('Europe PMC');
    expect(await store.load()).toBeNull();
    await fireEvent.press(screen.getByTestId('inference-disclosure-allow'));
    await screen.findByTestId('settings-title');
    expect(screen.queryByText(apple.provider.displayName)).toBeNull();
    expect(await store.load()).toEqual({
      providerId: apple.provider.id,
      modelId: apple.modelId,
    });
    await fireEvent.press(screen.getByTestId('settings-open-provider'));
    await openFeatureModelChoices('conversation', 'Apple');
    expect(systemChoices('conversation-feature-model-model')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'Apple Intelligence', checked: true }),
      ]),
    );
  } finally {
    sqlite.close();
  }
});

test('guards a pending provider choice through shared Back', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const store = selectionStore(null);
  await renderApp({
    aiFeatureServiceDependencies: providerDependencies(store),
  });

  await openProviderSettings();
  await openFeatureModelChoices('conversation', 'Apple');
  await chooseSystemOption(
    'conversation-feature-model-model',
    'Apple Intelligence',
  );
  await waitFor(() =>
    expect(screen.getByTestId('provider-selection-confirm')).toBeTruthy(),
  );
  await requestSharedBack();
  await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
  expect(alert.mock.calls[0]?.[0]).toBe(navigationText.leaveUnsaved.title);
  await pressAlertButton(alert, 0);
  expect(screen.getByTestId('settings-provider-screen')).toBeTruthy();
  expect(store.save).not.toHaveBeenCalled();

  await requestSharedBack();
  await waitFor(() => expect(alert).toHaveBeenCalledTimes(2));
  await pressAlertButton(alert, 1);
  await waitFor(() =>
    expect(screen.getByTestId('settings-title')).toBeTruthy(),
  );
  expect(store.save).not.toHaveBeenCalled();
});

function providerDependencies(
  store = selectionStore(null),
  chatGPTServices?: ChatGPTSelectionServices,
): AiFeatureServiceDependencies {
  return {
    selectedAi: {
      selectionStore: store,
      chatGPTServices: chatGPTServices ?? {
        ...nativeChatGPTSelectionServices,
        listAccounts: async () => [],
      },
      loadAppleOption: async () => apple,
    },
    loadLocalData: async () => localData([memoryRecord(1)]).data,
  };
}

function persistedSelectionStore(
  initial: ProviderSelection | null,
): ProviderSelectionStore {
  let current = initial;
  return {
    load: async () => current,
    save: async selection => {
      current = selection;
    },
    clear: async () => {
      current = null;
    },
  };
}
