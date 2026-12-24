import '../../../../test-support/mocks/safeArea';
import '../../../../test-support/mocks/focusedRoute';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import type { FeatureLanguageModelPicker } from '../FeatureLanguageModelPicker';
import { FeatureDietModelPanel } from '../FeatureDietModelPanel';
import { installMealPhotoReceipts } from '../../../diet/testSupport/installMealPhotoReceipts';
import { mealMenuClassificationModelStore } from '../../../diet/mealMenuClassificationModel';
import { apiKeyCredentialStore } from '../../apiKey/apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../../apiKey/apiKeyProviderRegistry';
import {
  apiKeyCatalogOptionCurrent,
  loadApiKeyCatalogOptions,
} from '../../apiKey/apiKeySelectionOptions';
import {
  syntheticAnthropicModel,
  syntheticApiHttp,
} from '../../apiKey/testSupport/syntheticApiHttp';

jest.mock(
  'react-native-keychain',
  () =>
    require('../../../../test-support/keychainMock').syntheticKeychain().module,
);
jest.mock('../FeatureModelCommitSurface', () => ({
  useFeatureModelCommit: () => false,
}));
jest.mock('../../../navigation/useNavigationRouteActions', () => ({
  useNavigationRouteActions: () => false,
}));

type Picker = Pick<
  ComponentProps<typeof FeatureLanguageModelPicker>,
  'options' | 'onChoose' | 'disabled'
>;
jest.mock('../FeatureLanguageModelPicker', () => ({
  FeatureLanguageModelPicker({ options, onChoose, disabled }: Picker) {
    const { createElement } =
      jest.requireActual<typeof import('react')>('react');
    const { Pressable } =
      jest.requireActual<typeof import('react-native')>('react-native');
    return createElement(Pressable, {
      disabled,
      onPress: () => onChoose(options[0]!),
      testID: 'choose-menu-fixture',
    });
  },
}));

const vendor = apiKeyProviderDescriptor('anthropic-api')!;
const credentials = apiKeyCredentialStore(vendor);
const prior = {
  providerId: 'apple-foundation-models',
  modelId: 'apple-menu-fixture',
};
const target = {
  providerId: vendor.id,
  modelId: 'claude-menu-eligible-fixture',
};
const eligible = syntheticAnthropicModel(target.modelId, {
  capabilities: { image_input: { supported: true } },
});

let removeReceipts: () => void;
beforeEach(() => {
  removeReceipts = installMealPhotoReceipts();
});
afterEach(() => removeReceipts());

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

async function selectMenu(label: string) {
  await credentials.saveKey(`synthetic-anthropic-menu-${label}`);
  await mealMenuClassificationModelStore.save(prior);
  const http = syntheticApiHttp(
    { status: 200, json: { data: [eligible] } },
    {
      status: 200,
      json: { data: [syntheticAnthropicModel('claude-other-fixture')] },
    },
  );
  const refresh = () =>
    loadApiKeyCatalogOptions(vendor, {
      transport: http.transport,
      explicitRefreshProvider: vendor.id,
    });
  const { options } = await refresh();
  const option = options[0]!;
  expect(option.modelId).toBe(target.modelId);
  await render(
    <FeatureDietModelPanel
      kind="menu"
      section={{ active: true, disabled: false, onEngage: jest.fn() }}
      options={options}
      cached={[]}
      onBusy={jest.fn()}
    />,
  );
  await waitFor(() =>
    expect(screen.getByTestId('choose-menu-fixture')).toBeEnabled(),
  );
  await fireEvent.press(screen.getByTestId('choose-menu-fixture'));
  await waitFor(() =>
    expect(screen.getByTestId('provider-selection-confirm')).toBeEnabled(),
  );

  return {
    save: () =>
      fireEvent.press(screen.getByTestId('provider-selection-confirm')),
    consent: async () =>
      fireEvent.press(await screen.findByTestId('inference-disclosure-allow')),
    retire: async () => {
      expect((await refresh()).options.map(row => row.modelId)).toEqual([
        'claude-other-fixture',
      ]);
      expect(apiKeyCatalogOptionCurrent(option)).toBe(false);
      expect(http.requests.map(r => r.method)).toEqual(['GET', 'GET']);
    },
  };
}

test('a current Anthropic menu choice is saved exactly', async () => {
  const { save, consent } = await selectMenu('positive');
  await save();
  await consent();
  await waitFor(async () =>
    expect(await mealMenuClassificationModelStore.loadStrict()).toEqual(target),
  );
});

test('a retired menu choice cannot replace the saved selection before Save', async () => {
  const { retire, save } = await selectMenu('before');
  await retire();
  await save();
  expect(screen.queryByTestId('inference-disclosure-sheet')).toBeNull();
  expect(await mealMenuClassificationModelStore.loadStrict()).toEqual(prior);
});

test('a menu choice retired during the saved-selection read cannot commit', async () => {
  const { retire, save, consent } = await selectMenu('in-flight');
  await save();
  await screen.findByTestId('inference-disclosure-allow');
  const entered = deferred<void>();
  const waiting = deferred<typeof prior>();
  const load = jest
    .spyOn(mealMenuClassificationModelStore, 'loadStrict')
    .mockImplementationOnce(() => {
      entered.resolve();
      return waiting.promise;
    });
  try {
    let saving: ReturnType<typeof consent> | undefined;
    await act(async () => {
      saving = consent();
      await entered.promise;
    });
    await retire();
    await act(async () => {
      waiting.resolve(prior);
      await saving;
    });
    expect(await mealMenuClassificationModelStore.loadStrict()).toEqual(prior);
  } finally {
    load.mockRestore();
  }
});
