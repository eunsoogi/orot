import { render } from '@testing-library/react-native';
import ProviderSelectionConfirmation from '../../selection/ProviderSelectionConfirmation';
import type { ProviderSelectionOption } from '../../selection/types';
import { apiKeyProviders } from '../apiKeyProviderRegistry';
import { createApiKeyCredentialStore } from '../apiKeyCredentialStore';
import { loadApiKeyCatalogOptions } from '../apiKeySelectionOptions';
import {
  syntheticApiHttp,
  syntheticKeychain,
} from '../testSupport/syntheticApiHttp';

const mockKeychain = syntheticKeychain();
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
  getGenericPassword: (...args: never[]) =>
    (mockKeychain.module.getGenericPassword as (...a: never[]) => unknown)(
      ...args,
    ),
  setGenericPassword: (...args: never[]) =>
    (mockKeychain.module.setGenericPassword as (...a: never[]) => unknown)(
      ...args,
    ),
  resetGenericPassword: (...args: never[]) =>
    (mockKeychain.module.resetGenericPassword as (...a: never[]) => unknown)(
      ...args,
    ),
}));
const [anthropic, gemini] = apiKeyProviders;
const catalogs = {
  'anthropic-api': {
    status: 200,
    json: { data: [{ id: 'claude-synthetic' }] },
  },
  'gemini-api': {
    status: 200,
    json: {
      models: [
        {
          name: 'models/gemini-synthetic',
          supportedGenerationMethods: ['generateContent'],
        },
      ],
    },
  },
} as const;

const confirmation = (option: ProviderSelectionOption) =>
  render(
    <ProviderSelectionConfirmation
      option={option}
      blockedMessage={null}
      canConfirm
      saving={false}
      onConfirm={jest.fn()}
      onCancel={jest.fn()}
    />,
  );

beforeEach(() => mockKeychain.items.clear());

it.each([
  [anthropic!, 'Anthropic'],
  [gemini!, 'Google'],
])(
  'names the registry billing entity for %#, never OpenAI',
  async (descriptor, billingEntity) => {
    const store = createApiKeyCredentialStore(descriptor);
    await store.saveKey(`synthetic-${descriptor.id}`);
    const { options } = await loadApiKeyCatalogOptions(descriptor, {
      storeFor: () => store,
      transport: syntheticApiHttp(catalogs[descriptor.id]).transport,
    });
    expect(options[0]?.billingEntity).toBe(billingEntity);
    const view = await confirmation(options[0]!);
    expect(view.getByTestId('provider-selection-usage-cost')).toHaveTextContent(
      `이 모델을 사용하면 ${billingEntity}에서 별도 API 사용료가 청구돼요.`,
    );
    expect(view.queryByText(/OpenAI/)).toBeNull();
  },
);
