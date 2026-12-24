import '../../../test-support/mocks/safeArea';
import { providerProcessingLocation } from '@orot/model-runtime';
import { loadCatalogDietDecisionsOption } from '../../providers/apiKey/closedDecisions/dietPhotoAdapter';
import '../../../test-support/mocks/focusedRoute';
import '../../../test-support/mocks/hiddenSymbols';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {
  getGenericPassword,
  resetGenericPassword,
  setGenericPassword,
} from 'react-native-keychain';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import {
  chooseSystemOption,
  systemChoices,
} from '../../layout/testSupport/systemSelectionTestSupport';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';
import { loadApiKeyCatalogOptions } from '../../providers/apiKey/apiKeySelectionOptions';
import { FeatureDietModelPanel } from '../../providers/selection/FeatureDietModelPanel';
import { classifyDay, dayModel } from '../classifyDayPhotos';
import { dietClassificationModelStore } from '../dietClassificationModel';
import {
  createMealMenuRecognitionConsent,
  dayPhotoScope,
} from '../mealMenuRecognitionConsent';
import { installMealPhotoReceipts } from '../testSupport/installMealPhotoReceipts';
import {
  memoryReceipts,
  sha256,
} from '../testSupport/mealMenuRecognitionTestSupport';

jest.mock(
  'react-native-keychain',
  () =>
    require('../../../test-support/keychainMock').syntheticKeychain().module,
);
jest.mock('../../navigation/useNavigationRouteActions', () => ({
  useNavigationRouteActions: () => false,
}));
const install = mockNativeModulePerTest('CalendarDecisionsTransport');
const keychain = 'com.orot.mobile.api-key.gemini.v1';
const selected = { providerId: 'gemini-api', modelId: 'gemini-decision-2' };
const synthetic = '/9j/4AA=';

let removeReceipts: () => void;
beforeEach(() => {
  removeReceipts = installMealPhotoReceipts();
});
afterEach(() => removeReceipts());

function panel(kind: 'diet' | 'menu' = 'diet') {
  return (
    <FeatureDietModelPanel
      section={{ active: true, disabled: false, onEngage: jest.fn() }}
      options={[]}
      cached={[]}
      onBusy={jest.fn()}
      kind={kind}
    />
  );
}

test('real Diet model save/reopen dispatches only through Gemini Decisions after exact day consent', async () => {
  const native = {
    postGeminiMealPhotos: jest.fn(async (_serialized: string) =>
      JSON.stringify({
        status: 200,
        body: JSON.stringify({
          answers: {
            'photo-1': {
              type: 'choice',
              choice: 'food',
              confidence: 1,
              probabilities: { food: 1, other: 0, unsure: 0 },
            },
          },
        }),
      }),
    ),
    cancel: jest.fn(),
  };
  install(native);
  expect(await getGenericPassword({ service: keychain })).toBe(false);
  let view = await render(panel());
  await waitFor(() =>
    expect(screen.getByTestId('diet-feature-model-provider')).toBeEnabled(),
  );
  await fireEvent.press(screen.getByTestId('diet-feature-model-provider'));
  expect(systemChoices('diet-feature-model-provider')).toContainEqual(
    expect.objectContaining({
      label: 'Google Cloud API (Decisions)',
      disabled: true,
    }),
  );
  expect(await dayModel()).toEqual({ status: 'unselected' });
  expect(native.postGeminiMealPhotos).not.toHaveBeenCalled();
  await view.unmount();

  await setGenericPassword(
    'api-key-credential',
    JSON.stringify({
      apiKey: 'synthetic-google-key',
      credentialEpoch: 'a'.repeat(64),
    }),
    { service: keychain },
  );
  view = await render(panel());
  await waitFor(() =>
    expect(screen.getByTestId('diet-feature-model-provider')).toBeEnabled(),
  );
  expect(systemChoices('diet-feature-model-provider')).toContainEqual(
    expect.objectContaining({
      label: 'Google Cloud API (Decisions)',
      disabled: true,
    }),
  );
  const descriptor = apiKeyProviderDescriptor('gemini-api')!;
  const modelList = jest.fn(async () => ({
    status: 200,
    json: {
      models: [
        {
          name: 'models/' + selected.modelId,
          displayName: 'Gemini Decision 2',
          supportedGenerationMethods: [],
        },
      ],
    },
  }));
  await act(async () => {
    await loadApiKeyCatalogOptions(descriptor, {
      transport: modelList,
      explicitRefreshProvider: descriptor.id,
    });
  });
  expect(modelList).toHaveBeenCalledTimes(1);
  const option = await loadCatalogDietDecisionsOption();
  if (!option) throw Error('Synthetic Diet option unavailable');
  expect(option.privacyBoundary).toBe('selected-context-remote');
  expect(providerProcessingLocation(option.provider.capabilities)).toBe(
    'remote',
  );
  await chooseSystemOption(
    'diet-feature-model-provider',
    'Google Cloud API (Decisions)',
  );
  await chooseSystemOption('diet-feature-model-model', 'Gemini Decision 2');
  expect(await dietClassificationModelStore.loadStrict()).toBeNull();
  await fireEvent.press(screen.getByTestId('provider-selection-confirm'));
  await fireEvent.press(
    await screen.findByTestId('inference-disclosure-allow'),
  );
  await waitFor(async () =>
    expect(await dietClassificationModelStore.loadStrict()).toEqual(selected),
  );
  await view.unmount();

  view = await render(panel());
  await waitFor(() =>
    expect(screen.getByTestId('diet-feature-model-model')).toHaveProp(
      'accessibilityValue',
      { text: 'Gemini Decision 2' },
    ),
  );
  const input = await dayModel();
  if (input.status !== 'supported') throw Error(input.status);
  const consent = createMealMenuRecognitionConsent({
    scope: dayPhotoScope,
    receipts: memoryReceipts(),
    digest: sha256,
    credentialEpoch: async () => 'a'.repeat(64),
  });
  const run = () =>
    classifyDay(
      [
        {
          assetLocalId: 'synthetic-photo',
          jpeg: synthetic,
          assetAt: '2026-01-02T00:00:00Z',
          contentHash: '0'.repeat(64),
        },
      ],
      input,
      new AbortController().signal,
      jest.fn(),
      dayModel,
      consent,
    );
  expect((await run()).results.size).toBe(0);
  expect(native.postGeminiMealPhotos).not.toHaveBeenCalled();
  await consent.grant(input);
  expect([...(await run()).results]).toEqual([['synthetic-photo', 'food']]);
  expect(native.postGeminiMealPhotos).toHaveBeenCalledTimes(1);
  const [body] = native.postGeminiMealPhotos.mock.calls[0]!;
  expect(JSON.parse(body)).toMatchObject({
    model: selected.modelId,
    input: [
      { type: 'text', text: 'Photo 1:' },
      { type: 'image', mime_type: 'image/jpeg', data: synthetic },
    ],
  });
  await view.unmount();
  await resetGenericPassword({ service: keychain });
  view = await render(panel());
  await waitFor(() =>
    expect(screen.getByTestId('diet-feature-model-model')).toBeVisible(),
  );
  expect(await dayModel()).toEqual({ status: 'unavailable' });
  expect(native.postGeminiMealPhotos).toHaveBeenCalledTimes(1);
  await view.unmount();
  await render(panel('menu'));
  await waitFor(() =>
    expect(screen.getByTestId('menu-feature-model-provider')).toBeEnabled(),
  );
  await fireEvent.press(screen.getByTestId('menu-feature-model-provider'));
  expect(
    systemChoices('menu-feature-model-provider').map(row => row.label),
  ).not.toContain('Google Cloud API (Decisions)');
});

test.each([
  { providerId: 'gemini-api', modelId: 'gemini-ordinary-synthetic' },
  { providerId: 'openai-api-responses', modelId: 'openai-ordinary-synthetic' },
])(
  'does not reuse an old general-model Diet choice for $providerId',
  async pair => {
    const postGeminiMealPhotos = jest.fn();
    install({ postGeminiMealPhotos, cancel: jest.fn() });
    await dietClassificationModelStore.save(pair);
    try {
      await expect(dayModel()).resolves.toEqual({ status: 'unselected' });
      await expect(dietClassificationModelStore.loadStrict()).resolves.toEqual(
        pair,
      );
      expect(postGeminiMealPhotos).not.toHaveBeenCalled();
    } finally {
      await dietClassificationModelStore.clear();
    }
  },
);
