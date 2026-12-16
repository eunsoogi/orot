import '../../../test-support/mocks/focusedRoute';
import '../../../test-support/mocks/hiddenSymbols';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import type { LanguageModelProvider } from '@orot/model-runtime';
import { bindImageInputPort } from '@orot/model-runtime';
import {
  getGenericPassword,
  type UserCredentials,
} from 'react-native-keychain';
import { chooseSystemOption } from '../../layout/testSupport/systemSelectionTestSupport';
import { calendarModelStore } from '../../calendarModelSettings/calendarModelStore';
import {
  dietClassificationModelStore,
  loadDietClassificationSelection,
} from '../../diet/dietClassificationModel';
import { createAppleSelectionOption } from '../../providers/selection/options';
import { loadPrivateCloudComputeOption } from '../../providers/selection/privateCloudCompute';
import { SettingsProviderRoute } from '../SettingsProviderRoute';

jest.mock(
  'react-native-keychain',
  () =>
    require('../../../test-support/keychainMock').syntheticKeychain().module,
);
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: () => undefined,
}));
jest.mock('../../providers/selection/privateCloudCompute', () => ({
  ...jest.requireActual('../../providers/selection/privateCloudCompute'),
  loadPrivateCloudComputeOption: jest.fn(),
}));

const base = createAppleSelectionOption('available');
function exactOption(id: string, model: string, title: string) {
  const provider: LanguageModelProvider = {
    id,
    kind: 'language-model',
    displayName: title,
    capabilities: base.provider.capabilities,
    generate: jest.fn(),
  };
  const send = jest.fn();
  bindImageInputPort(provider, {
    model,
    destination: 'on-device',
    support: async () => 'supported',
    send,
  });
  return {
    ...base,
    provider,
    modelId: model,
    displayName: title,
  };
}

const legacy = exactOption(
  'apple-synthetic-legacy',
  'legacy-id',
  '기존 일정 모델',
);
const next = exactOption('apple-synthetic-new', 'new-id', '새 식단 모델');
const selectionOf = (option: typeof legacy) => ({
  providerId: option.provider.id,
  modelId: option.modelId,
});
const store = { load: async () => null, save: jest.fn(), clear: jest.fn() };

function Fixture() {
  return (
    <SettingsProviderRoute
      actions={
        {
          route: { key: 'synthetic-feature-models', name: 'settings-provider' },
          onBack: async () => true,
          push: jest.fn(),
        } as never
      }
      onSelectionCommitted={jest.fn()}
      serviceDependencies={
        {
          selectedAi: {
            selectionStore: store,
            chatGPTServices: {
              listAccounts: async () => [],
              listModels: jest.fn(),
              signIn: jest.fn(),
              signOut: jest.fn(),
              cancelSignIn: jest.fn(),
            },
            loadAppleOption: async () => legacy,
          },
        } as never
      }
    />
  );
}

test('inherits the existing day-classifier choice until a confirmed different slot survives Settings reopen', async () => {
  jest.mocked(loadPrivateCloudComputeOption).mockResolvedValue(next);
  await calendarModelStore.save(selectionOf(legacy));
  const view = await render(<Fixture />);
  const model = () => screen.getByTestId('diet-feature-model-model');
  await waitFor(() =>
    expect(model()).toHaveProp('accessibilityValue', {
      text: '기존 일정 모델',
    }),
  );
  expect(await dietClassificationModelStore.loadStrict()).toBeNull();
  const choose = () =>
    chooseSystemOption('diet-feature-model-model', '새 식단 모델');
  const footer = () => within(screen.getByTestId('feature-model-commit'));
  await choose();
  expect(await dietClassificationModelStore.loadStrict()).toBeNull();
  await fireEvent.press(footer().getByTestId('provider-selection-cancel'));
  expect(screen.queryByTestId('feature-model-commit')).toBeNull();
  expect(await dietClassificationModelStore.loadStrict()).toBeNull();
  await choose();
  await fireEvent.press(footer().getByTestId('provider-selection-confirm'));
  await waitFor(async () => {
    expect(await dietClassificationModelStore.loadStrict()).toEqual(
      expect.objectContaining(selectionOf(next)),
    );
  });
  expect(await calendarModelStore.loadStrict()).toEqual(
    expect.objectContaining(selectionOf(legacy)),
  );
  expect(store.save).not.toHaveBeenCalled();
  await view.unmount();
  await render(<Fixture />);
  await waitFor(() =>
    expect(model()).toHaveProp('accessibilityValue', { text: '새 식단 모델' }),
  );
  expect(screen.getByTestId('calendar-feature-model-model')).toHaveProp(
    'accessibilityValue',
    { text: '기존 일정 모델' },
  );
});

test('an unreadable existing slot cannot inherit the unrelated Calendar model', async () => {
  const original = jest.mocked(getGenericPassword).getMockImplementation();
  jest.mocked(getGenericPassword).mockImplementationOnce(async () => ({
    username: 'synthetic-member',
    password: 'malformed',
    service: 'synthetic',
    storage: 'synthetic' as UserCredentials['storage'],
  }));
  await expect(loadDietClassificationSelection()).rejects.toThrow();
  if (original) jest.mocked(getGenericPassword).mockImplementation(original);
});
