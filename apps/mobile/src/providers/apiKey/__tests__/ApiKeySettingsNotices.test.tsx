import { render } from '@testing-library/react-native';
import { mockKeychain } from '../testSupport/mockApiKeychain';
import { RegistryApiKeyAccountCard } from '../RegistryApiKeyAccountCard';
import { createApiKeyCredentialStore } from '../apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import type { ApiKeyProviderId } from '../apiKeyProviderTypes';

beforeEach(() => mockKeychain.items.clear());

test.each(['anthropic-api', 'gemini-api'] as const)(
  '%s account settings expose the official link rather than explanatory paragraphs',
  async (id: ApiKeyProviderId) => {
    const view = await render(
      <RegistryApiKeyAccountCard
        store={createApiKeyCredentialStore(apiKeyProviderDescriptor(id)!)}
      />,
    );
    expect(
      view.queryAllByTestId(
        new RegExp(`^${id}-(recipient|unsupported|notice|billing)$`),
      ),
    ).toEqual([]);
    expect(view.getAllByRole('link')).toEqual([
      view.getByTestId(`${id}-key-page`),
    ]);
    await view.unmount();
  },
);
