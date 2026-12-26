import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { mockKeychain } from '../testSupport/mockApiKeychain';
import { RegistryApiKeyAccountCard } from '../RegistryApiKeyAccountCard';
import { apiKeyProviders } from '../apiKeyProviderRegistry';
import { createApiKeyCredentialStore } from '../apiKeyCredentialStore';
import type { ApiHttpRequest, ApiHttpResponse } from '../apiKeyProviderTypes';
import type { NavigationRouteOwnership } from '../../../navigation/navigationRouteContracts';
import { syntheticAnthropicModel } from '../testSupport/syntheticApiHttp';

const descriptor = apiKeyProviders.find(item => item.id === 'anthropic-api')!;
const organizationId = '12345678-1234-5678-1234-567812345678';
const workspaceId = 'wrkspc_default';
const missingWorkspace = {
  status: 400,
  json: {
    error: {
      type: 'invalid_request_error',
      message:
        'This API key is not scoped to a workspace, so this request must include the anthropic-workspace-id header with the ID of the workspace to use.',
    },
  },
};
const workspaces = {
  status: 200,
  accountIdentity: { organizationId },
  json: {
    data: [
      {
        type: 'workspace',
        id: workspaceId,
        name: 'Default',
        archived_at: null,
        user_profile_id: null,
      },
    ],
    has_more: false,
  },
};
const models = {
  status: 200,
  accountIdentity: { organizationId, workspaceId },
  json: {
    data: [syntheticAnthropicModel('claude-synthetic')],
    has_more: false,
  },
};

beforeEach(() => mockKeychain.items.clear());

test('mounted retained account route cancels held workspace connection, then admits only a new explicit key action', async () => {
  const store = createApiKeyCredentialStore(descriptor);
  const listeners = new Set<() => void>();
  let active = true;
  const ownership: NavigationRouteOwnership = {
    isCurrent: () => active,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  let release: ((value: ApiHttpResponse) => void) | undefined;
  const transport = jest
    .fn(
      async (
        _request: ApiHttpRequest,
        _signal?: AbortSignal,
      ): Promise<ApiHttpResponse> => models,
    )
    .mockResolvedValueOnce(missingWorkspace)
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          release = resolve;
        }),
    );
  const view = await render(
    <RegistryApiKeyAccountCard
      store={store}
      transport={transport}
      ownership={ownership}
    />,
  );
  const key = await view.findByTestId('anthropic-api-key');
  await waitFor(() => expect(key).toBeEnabled());
  await fireEvent.changeText(key, 'synthetic-key');
  await fireEvent.press(view.getByTestId('anthropic-api-connect'));
  await waitFor(() => expect(transport).toHaveBeenCalledTimes(2));
  const signal = transport.mock.calls[1]?.[1];
  await act(async () => {
    active = false;
    listeners.forEach(listener => listener());
    active = true;
    listeners.forEach(listener => listener());
    release?.(workspaces);
  });
  expect(signal?.aborted).toBe(true);
  expect(transport).toHaveBeenCalledTimes(2);
  expect(await store.requestKey()).toBeNull();
  await waitFor(() =>
    expect(view.getByTestId('anthropic-api-key')).toBeEnabled(),
  );
  transport
    .mockResolvedValueOnce(missingWorkspace)
    .mockResolvedValueOnce(workspaces);
  await fireEvent.changeText(
    view.getByTestId('anthropic-api-key'),
    'synthetic-key',
  );
  await fireEvent.press(view.getByTestId('anthropic-api-connect'));
  await waitFor(() =>
    expect(view.getByTestId('anthropic-api-remove')).toBeTruthy(),
  );
  expect(transport).toHaveBeenCalledTimes(5);
  expect((await store.consentCredential())?.anthropicWorkspace).toEqual({
    organizationId,
    workspaceId,
  });
});
