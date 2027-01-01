import { createElement } from 'react';
import { mealPhotoSettingsFixture } from '../testSupport/mealPhotoSettingsFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {
  makeSummary,
  recordSummaryRequests,
  seedSummaryDay,
  summaryMenu,
} from '../../aiFeatures/integration/testSupport/settingsDailySummary';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';
import { apiKeyCredentialStore } from '../../providers/apiKey/apiKeyCredentialStore';
import { beginApiKeyAccountCatalogRefresh } from '../../providers/apiKey/apiKeyAccountCatalog';
import { resolveSelectedAiProvider } from '../../providers/selection/resolveSelectedAiProvider';
import { SettingsDietRoute } from '../../routes/SettingsDietRoute';
import { DietMenuAnalysisContext } from '../dietMenuAnalysisPorts';
import { resetInferenceConsentReceipts } from '../../storage/inferenceConsentStorage';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import { agreeToMealPhotos } from '../testSupport/agreeToMealPhotos';

jest.mock('../../navigation', () =>
  jest.requireActual('../../navigation/useNavigationLeaveStateRegistration'),
);
jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);
jest.mock('../../storage/nativeProtectedData', () => ({
  ...jest.requireActual('../../storage/nativeProtectedData'),
  createNativeProtectedDataWitness: () => ({
    isForeground: () => true,
    readAvailability: async () => true,
    confirmAvailable: async () => true,
    subscribeToLoss: () => () => undefined,
  }),
}));

const toggleId = 'settings-diet-record-sharing-toggle';
let f: Awaited<ReturnType<typeof mealPhotoSettingsFixture>>;
let sent: string[];
beforeEach(async () => {
  f = await mealPhotoSettingsFixture();
  await f.reset();
  await seedSummaryDay(f.database);
  sent = recordSummaryRequests();
});
afterEach(() => f.end());

const openDiet = () =>
  render(
    <DietMenuAnalysisContext.Provider value={() => f.ports}>
      {createElement(SettingsDietRoute, { onOpenModelSettings: jest.fn() })}
    </DietMenuAnalysisContext.Provider>,
  );
async function toggle(on: boolean) {
  await fireEvent(await screen.findByTestId(toggleId), 'valueChange', on);
  await waitFor(() =>
    expect(screen.getByTestId(toggleId)).toHaveProp('value', on),
  );
  expect(screen.queryAllByTestId('inference-disclosure-sheet')).toHaveLength(0);
}

test('the saved authorized preference remains editable without a matching catalog row and never grants transfer', async () => {
  const chosen = await agreeToMealPhotos(f);
  const descriptor = apiKeyProviderDescriptor(chosen.provider.id)!;
  const credential =
    (await apiKeyCredentialStore(descriptor).consentCredential())!;
  const selection = await providerSelectionStore.loadStrict();
  const grant = await f.grants.read('conversation');
  expect(grant?.identity.credentialEpoch).toBe(credential.epoch);
  expect(grant?.identity.modelId).toBe(selection?.modelId);
  expect(await unifiedConsentChoicesStore.read()).toEqual({
    overseasTransfer: true,
  });
  await f.ports.setAutomatic(true);
  // An account catalog can no longer describe the saved row. This does not
  // remove the real saved preference, grant or credential; it does block dispatch.
  expect(
    await beginApiKeyAccountCatalogRefresh(descriptor, credential).remember([]),
  ).toBe(true);
  expect(await resolveSelectedAiProvider()).toMatchObject({
    status: 'unavailable',
  });
  const view = await openDiet();
  expect(
    await screen.findByTestId('settings-diet-menu-auto-toggle'),
  ).toHaveProp('value', true);
  const sharing = await screen.findByTestId(toggleId);
  expect(sharing).toHaveProp('value', false);
  expect(sharing).toBeEnabled();
  await toggle(true);
  expect(await f.grants.read('conversation')).toEqual(grant);
  expect(await providerSelectionStore.loadStrict()).toEqual(selection);
  expect(sent).toEqual([]);
  await view.unmount();
  const reopened = await openDiet();
  expect(await screen.findByTestId(toggleId)).toHaveProp('value', true);
  await reopened.unmount();
  await makeSummary(f.database);
  expect(sent).toEqual([]);
  // Restore only catalog metadata for the same account. Actual sending still
  // uses the canonical selected-model and scoped authorization paths.
  expect((await f.connect('anthropic-api')).modelId).toBe(chosen.modelId);
  await makeSummary(f.database);
  expect(sent.join('')).toContain(summaryMenu);
});

test('a mounted sharing switch follows the saved unified consent choice, without a model save or prompt', async () => {
  await agreeToMealPhotos(f);
  await unifiedConsentChoicesStore.choose({ overseasTransfer: false });
  const grant = await f.grants.read('conversation');
  const model = await providerSelectionStore.loadStrict();
  const view = await openDiet();
  expect(await screen.findByTestId(toggleId)).toBeDisabled();
  await act(async () => {
    await unifiedConsentChoicesStore.choose({ overseasTransfer: true });
  });
  await waitFor(() => expect(screen.getByTestId(toggleId)).toBeEnabled());
  await toggle(true);
  await act(async () => {
    await unifiedConsentChoicesStore.choose({ overseasTransfer: false });
  });
  await waitFor(() => expect(screen.getByTestId(toggleId)).toBeDisabled());
  expect(screen.getByTestId(toggleId)).toHaveProp('value', false);
  await fireEvent(screen.getByTestId(toggleId), 'valueChange', true);
  expect(await f.grants.read('conversation')).toEqual(grant);
  expect(await providerSelectionStore.loadStrict()).toEqual(model);
  expect(screen.queryAllByTestId('inference-disclosure-sheet')).toHaveLength(0);
  await view.unmount();
  await makeSummary(f.database);
  expect(sent).toEqual([]);
});

test('withdrawal retires the mounted preference and a later authorized save leaves it off', async () => {
  await agreeToMealPhotos(f);
  const view = await openDiet();
  await toggle(true);
  await act(async () => {
    await resetInferenceConsentReceipts();
  });
  await waitFor(() => expect(screen.getByTestId(toggleId)).toBeDisabled());
  expect(screen.getByTestId(toggleId)).toHaveProp('value', false);
  await view.unmount();
  await makeSummary(f.database);
  expect(sent).toEqual([]);
  expect(await f.grants.read('conversation')).toBeNull();
  await agreeToMealPhotos(f);
  const reopened = await openDiet();
  expect(await screen.findByTestId(toggleId)).toBeEnabled();
  expect(screen.getByTestId(toggleId)).toHaveProp('value', false);
  await reopened.unmount();
});

test.each(['model', 'credential'] as const)(
  'a changed %s cannot reuse the earlier meal-record grant on reopen',
  async changed => {
    const choice = await agreeToMealPhotos(f);
    const grant = await f.grants.read('conversation');
    const view = await openDiet();
    await toggle(true);
    await view.unmount();
    if (changed === 'model') {
      await providerSelectionStore.save({
        providerId: choice.provider.id,
        modelId: 'another-model',
      });
    } else {
      const store = apiKeyCredentialStore(
        apiKeyProviderDescriptor(choice.provider.id)!,
      );
      await store.saveKey('synthetic-replacement-key');
      expect((await store.consentCredential())?.epoch).not.toBe(
        grant?.identity.credentialEpoch,
      );
    }
    const reopened = await openDiet();
    expect(await screen.findByTestId(toggleId)).toBeDisabled();
    expect(screen.getByTestId(toggleId)).toHaveProp('value', false);
    await fireEvent(screen.getByTestId(toggleId), 'valueChange', true);
    expect(screen.queryAllByTestId('inference-disclosure-sheet')).toHaveLength(
      0,
    );
    expect(await f.grants.read('conversation')).toEqual(grant);
    await reopened.unmount();
    await makeSummary(f.database);
    expect(sent).toEqual([]);
  },
);
