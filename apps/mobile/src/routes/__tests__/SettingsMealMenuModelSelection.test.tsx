import { localVoiceModel } from '../../voiceSettings/voiceModels';
import { setGenericPassword } from 'react-native-keychain';
import { observeBridge } from '../../providers/apiKey/testSupport/httpStreamBridge';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import '../../../test-support/mocks/focusedRoute';
import '../../../test-support/mocks/hiddenSymbols';
import '../../../test-support/mocks/safeArea';
import '../../../test-support/mocks/settingsSaveUndo';
import { allowMealPhotos } from '../../diet/testSupport/mealPhotoReceiptsPerTest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { bindImageInputPort } from '@orot/model-runtime';
import type { LanguageModelProvider } from '@orot/model-runtime';
import {
  chooseSystemOption,
  systemChoices,
} from '../../layout/testSupport/systemSelectionTestSupport';
import ProviderSelectionScreen from '../../providers/selection/ProviderSelectionScreen';
import { createAppleSelectionOption } from '../../providers/selection/options';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { dietClassificationModelStore } from '../../diet/dietClassificationModel';
import {
  captureMealMenuModel,
  mealMenuClassificationModelStore,
} from '../../diet/mealMenuClassificationModel';
import { saveFeatureModel } from '../testSupport/featureModelPersistence';

jest.mock(
  'react-native-keychain',
  () =>
    require('../../../test-support/keychainMock').syntheticKeychain().module,
);
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: () => undefined,
}));

const base = createAppleSelectionOption('available', 4096);
function option(modelId: string) {
  const provider: LanguageModelProvider = {
    ...base.provider,
    id: 'apple-synthetic',
    generate: jest.fn(),
  };
  bindImageInputPort(provider, {
    model: modelId,
    destination: 'on-device',
    send: jest.fn(async () => 'synthetic'),
  });
  return { ...base, provider, modelId, displayName: modelId };
}
const prior = option('old conversation');
const menu = option('menu only');
const day = option('day only');
function pair(value: typeof prior) {
  return { providerId: value.provider.id, modelId: value.modelId };
}
const renderSettings = () =>
  render(
    <ProviderSelectionScreen
      presentation="settings-provider"
      featureSections
      options={[prior, menu, day]}
      selectionStore={providerSelectionStore}
      requirements={{ inputTypes: ['text'] }}
    />,
  );

test('menu starts with the previous effective model, then Save affects only the menu selection on reopen', async () => {
  await providerSelectionStore.save(pair(prior));
  await dietClassificationModelStore.save(pair(day));
  const view = await renderSettings();
  const menuModel = () => screen.getByTestId('menu-feature-model-model');
  expect(screen.getByText('메뉴 분류')).toBeVisible();
  await waitFor(() =>
    expect(menuModel()).toHaveProp('accessibilityValue', {
      text: prior.modelId,
    }),
  );
  expect(await mealMenuClassificationModelStore.loadStrict()).toBeNull();

  await chooseSystemOption('menu-feature-model-model', menu.modelId);
  expect(await mealMenuClassificationModelStore.loadStrict()).toBeNull();
  await saveFeatureModel();
  await waitFor(async () =>
    expect(await mealMenuClassificationModelStore.loadStrict()).toEqual(
      pair(menu),
    ),
  );
  expect(await providerSelectionStore.loadStrict()).toEqual(pair(prior));
  expect(await dietClassificationModelStore.loadStrict()).toEqual(pair(day));

  await view.unmount();
  await renderSettings();
  await waitFor(() =>
    expect(menuModel()).toHaveProp('accessibilityValue', {
      text: menu.modelId,
    }),
  );
  expect(screen.getByTestId('diet-feature-model-model')).toHaveProp(
    'accessibilityValue',
    { text: day.modelId },
  );

  const inFlight = captureMealMenuModel();
  await providerSelectionStore.save(pair(day));
  expect(inFlight.current()).toBe(true);
  await mealMenuClassificationModelStore.save(pair(prior));
  expect(inFlight.current()).toBe(false);
});
test('OpenAI Responses shows the provider order and restores the exact Menu choice after Save', async () => {
  const { start } = observeBridge();
  // The Pro snapshot supports the Menu SSE photo port without structured output.
  const ids = ['gpt-6-luna', 'gpt-5.2-pro-2025-12-11'];
  const responses = 'OpenAI API (Responses)';
  const chosen = { providerId: 'openai-api-responses', modelId: ids[1] };
  const otherIds = ['gpt-oss-120b', 'gpt-image-2', 'ft:menu:unknown'];
  const refresh = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    status: 200,
    url: 'https://api.openai.com/v1/models',
    json: async () => ({
      data: [...otherIds, ...ids, ids[0]].map(id => ({ id })),
    }),
  } as Response);
  const menuModel = () => screen.getByTestId('menu-feature-model-model');
  try {
    // Genuine stock legacy shape: existing device-only key, no opaque epoch.
    await setGenericPassword(
      'voice-settings',
      JSON.stringify({
        mode: 'local',
        model: localVoiceModel,
        apiKey: 'synthetic-responses-key',
      }),
      { service: 'com.orot.mobile.voice-settings.v1' },
    );
    await mealMenuClassificationModelStore.clear();
    await providerSelectionStore.save(pair(prior));
    await dietClassificationModelStore.save(pair(day));
    const view = await renderSettings();
    await chooseSystemOption('menu-feature-model-provider', responses);
    expect(refresh).not.toHaveBeenCalled();
    expect(await voiceSettingsStore.consentAccountEpoch(false)).toBeNull();
    await act(async () => {
      fireEvent.press(screen.getByTestId('menu-responses-model-refresh'));
    });
    await waitFor(() =>
      expect(
        systemChoices('menu-feature-model-model').map(item => item.label),
      ).toEqual(ids),
    );
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(await voiceSettingsStore.consentAccountEpoch(false)).toMatch(
      /^[a-f0-9]{64}$/,
    );
    expect(refresh).toHaveBeenCalledWith(
      'https://api.openai.com/v1/models',
      expect.objectContaining({
        headers: { Authorization: 'Bearer synthetic-responses-key' },
      }),
    );
    await chooseSystemOption('menu-feature-model-model', ids[1]!);
    expect(await mealMenuClassificationModelStore.loadStrict()).toBeNull();
    await saveFeatureModel();
    expect(await mealMenuClassificationModelStore.loadStrict()).toBeNull();
    await allowMealPhotos();
    await waitFor(async () =>
      expect(await mealMenuClassificationModelStore.loadStrict()).toEqual(
        chosen,
      ),
    );
    await view.unmount();
    const cold = await renderSettings();
    const savedPairVisible = () => {
      expect(menuModel()).toHaveProp('accessibilityValue', { text: ids[1] });
      const provider = screen.getByTestId('menu-feature-model-provider');
      expect(provider).toHaveProp('accessibilityValue', { text: responses });
    };
    await waitFor(savedPairVisible);
    expect(
      systemChoices('menu-feature-model-model').map(item => item.label),
    ).toEqual(ids);
    await cold.unmount();
    await voiceSettingsStore.setAccountKey('rotated-key-no-catalog');
    const rotated = await renderSettings();
    await waitFor(savedPairVisible);
    await waitFor(() =>
      expect(screen.getByTestId('menu-responses-model-refresh')).toBeEnabled(),
    );
    expect(await captureMealMenuModel().resolveSelected()).toEqual({
      status: 'unavailable',
    });
    await rotated.unmount();
    await voiceSettingsStore.setAccountKey('');
    await renderSettings();
    await waitFor(savedPairVisible);
    expect(screen.queryByTestId('menu-responses-model-refresh')).toBeNull();
    expect(await captureMealMenuModel().resolveSelected()).toEqual({
      status: 'unavailable',
    });
    expect(systemChoices('diet-feature-model-provider')).not.toContainEqual(
      expect.objectContaining({ label: responses }),
    );
    expect(await providerSelectionStore.loadStrict()).toEqual(pair(prior));
    expect(await dietClassificationModelStore.loadStrict()).toEqual(pair(day));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
  } finally {
    refresh.mockRestore();
  }
});

test('photo provider menus name disconnected families without offering a new model or Save', async () => {
  await voiceSettingsStore.setAccountKey('');
  await dietClassificationModelStore.clear();
  await mealMenuClassificationModelStore.clear();
  await providerSelectionStore.clear();
  await renderSettings();

  for (const [kind, route, excluded] of [
    ['diet', 'Decisions', 'Responses'],
    ['menu', 'Responses', 'Decisions'],
  ]) {
    const provider = kind + '-feature-model-provider';
    await waitFor(() => expect(screen.getByTestId(provider)).toBeEnabled());
    const choices = systemChoices(provider);
    for (const label of [
      'ChatGPT',
      'Anthropic API (Messages)',
      kind === 'diet'
        ? 'Google Cloud API (Decisions)'
        : 'Google Cloud API (Generate Content)',
      'OpenAI API (' + route + ')',
    ])
      expect(choices).toContainEqual(
        expect.objectContaining({ label, disabled: true }),
      );
    expect(choices).not.toContainEqual(
      expect.objectContaining({ label: 'OpenAI API (' + excluded + ')' }),
    );
    expect(systemChoices(kind + '-feature-model-model')).toEqual([]);
  }
  expect(screen.queryByTestId('provider-selection-confirm')).toBeNull();
});
