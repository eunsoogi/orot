import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { t } from '../../../i18n';
import { RegistryApiKeyAccountCard } from '../RegistryApiKeyAccountCard';
import { apiKeyProviders } from '../apiKeyProviderRegistry';
import { createApiKeyCredentialStore } from '../apiKeyCredentialStore';
import type { ApiHttpTransport } from '../apiKeyProviderTypes';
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
const claudeCatalog = {
  status: 200,
  json: { data: [{ id: 'claude-synthetic' }] },
};
beforeEach(() => mockKeychain.items.clear());

it('connects only a verified key, clears the field and never shows the stored key', async () => {
  const store = createApiKeyCredentialStore(anthropic!);
  const http = syntheticApiHttp({ status: 401, json: {} }, claudeCatalog);
  const view = await render(
    <RegistryApiKeyAccountCard store={store} transport={http.transport} />,
  );
  await waitFor(() =>
    expect(view.getByTestId('anthropic-api-key')).toBeEnabled(),
  );
  expect(view.getByRole('header', { name: 'Claude API' })).toBeTruthy();
  expect(view.getByTestId('anthropic-api-key').props.secureTextEntry).toBe(
    true,
  );

  await fireEvent.changeText(
    view.getByTestId('anthropic-api-key'),
    'synthetic-wrong',
  );
  await fireEvent.press(view.getByTestId('anthropic-api-connect'));
  await waitFor(() =>
    expect(view.getByTestId('anthropic-api-error')).toHaveTextContent(
      t('apiKeyProvider.error.invalid-key'),
    ),
  );
  expect(await store.status()).toEqual({ connected: false });

  await fireEvent.changeText(
    view.getByTestId('anthropic-api-key'),
    'synthetic-right',
  );
  await fireEvent.press(view.getByTestId('anthropic-api-connect'));
  await waitFor(() =>
    expect(view.getByTestId('anthropic-api-remove')).toBeTruthy(),
  );
  expect(view.queryByTestId('anthropic-api-key')).toBeNull();
  expect(view.queryByText(/synthetic-right/)).toBeNull();
  expect(view.queryByTestId('anthropic-api-error')).toBeNull();
  expect(
    view.getByTestId('anthropic-api-account-connection'),
  ).toHaveTextContent(t('apiKeyCard.connected'));

  await fireEvent.press(view.getByTestId('anthropic-api-remove'));
  await waitFor(() =>
    expect(view.getByTestId('anthropic-api-key')).toBeTruthy(),
  );
  expect(await store.status()).toEqual({ connected: false });
});

it('says checking while the vendor verifies the key', async () => {
  let respond!: () => void;
  const http = syntheticApiHttp(claudeCatalog);
  const store = createApiKeyCredentialStore(anthropic!);
  const held: ApiHttpTransport = request =>
    new Promise(resolve => {
      respond = () => resolve(http.transport(request));
    });
  const view = await render(
    <RegistryApiKeyAccountCard store={store} transport={held} />,
  );
  await waitFor(() =>
    expect(view.getByTestId('anthropic-api-key')).toBeEnabled(),
  );
  await fireEvent.changeText(
    view.getByTestId('anthropic-api-key'),
    'synthetic-key',
  );
  await fireEvent.press(view.getByTestId('anthropic-api-connect'));
  await waitFor(() =>
    expect(
      view.getByTestId('anthropic-api-account-connection'),
    ).toHaveTextContent(t('apiKeyCard.checking')),
  );
  respond();
  await waitFor(() =>
    expect(view.getByTestId('anthropic-api-remove')).toBeTruthy(),
  );
});

it('reports a network failure without storing the key', async () => {
  const store = createApiKeyCredentialStore(gemini!);
  const view = await render(
    <RegistryApiKeyAccountCard
      store={store}
      transport={syntheticApiHttp('offline').transport}
    />,
  );
  await waitFor(() => expect(view.getByTestId('gemini-api-key')).toBeEnabled());
  await fireEvent.changeText(
    view.getByTestId('gemini-api-key'),
    'synthetic-key',
  );
  await fireEvent.press(view.getByTestId('gemini-api-connect'));
  await waitFor(() =>
    expect(view.getByRole('alert')).toHaveTextContent(
      t('apiKeyProvider.error.network'),
    ),
  );
  expect(await store.status()).toEqual({ connected: false });
});

it('edits from the header and cancel keeps the saved key', async () => {
  const store = createApiKeyCredentialStore(anthropic!);
  await store.saveKey('synthetic-saved');
  const view = await render(<RegistryApiKeyAccountCard store={store} />);
  await waitFor(() =>
    expect(view.getByTestId('anthropic-api-edit')).toBeEnabled(),
  );
  expect(view.getByTestId('anthropic-api-edit').props).toMatchObject({
    accessibilityLabel: t('apiKeyProvider.editKey', { provider: 'Claude API' }),
  });
  expect(view.getByTestId('anthropic-api-remove').props).toMatchObject({
    accessibilityLabel: t('apiKeyProvider.disconnect', {
      provider: 'Claude API',
    }),
  });
  // Connected cards are header-only: no re-check button and no disclosures.
  expect(view.queryByTestId('anthropic-api-account-refresh')).toBeNull();
  expect(view.queryByTestId('anthropic-api-recipient')).toBeNull();

  await fireEvent.press(view.getByTestId('anthropic-api-edit'));
  expect(view.getByTestId('anthropic-api-key').props.value).toBe('');
  expect(view.getByTestId('anthropic-api-recipient')).toBeTruthy();
  await fireEvent.press(view.getByTestId('anthropic-api-cancel'));
  expect(view.queryByTestId('anthropic-api-key')).toBeNull();
  expect(await store.status()).toEqual({ connected: true });
});

it('opens each vendor key page from the registry', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  for (const [descriptor, keyPage] of [
    [anthropic!, 'https://platform.claude.com/keys/api-keys'],
    [gemini!, 'https://aistudio.google.com/apikey'],
  ] as const) {
    const view = await render(
      <RegistryApiKeyAccountCard
        store={createApiKeyCredentialStore(descriptor)}
      />,
    );
    await waitFor(() =>
      expect(view.getByTestId(`${descriptor.id}-key`)).toBeEnabled(),
    );
    const link = view.getByRole('link', { name: t('apiKeyCard.keyPage') });
    expect(link.props.accessibilityHint).toBe(
      t('apiKeyCard.keyPageHint', { provider: descriptor.displayName }),
    );
    await fireEvent.press(link);
    expect(open).toHaveBeenLastCalledWith(keyPage);
    await view.unmount();
  }
  open.mockRestore();
});

it('explains an organization-scoped Claude key and preserves a working key', async () => {
  const store = createApiKeyCredentialStore(anthropic!);
  await store.saveKey('synthetic-saved');
  const http = syntheticApiHttp({
    status: 400,
    json: {
      type: 'error',
      error: {
        type: 'invalid_request_error',
        message:
          'This API key is not scoped to a workspace, so this request must include the anthropic-workspace-id header. Synthetic vendor detail.',
      },
    },
  });
  const view = await render(
    <RegistryApiKeyAccountCard store={store} transport={http.transport} />,
  );
  try {
    await waitFor(() =>
      expect(view.getByTestId('anthropic-api-edit')).toBeEnabled(),
    );
    await fireEvent.press(view.getByTestId('anthropic-api-edit'));
    await fireEvent.changeText(
      view.getByTestId('anthropic-api-key'),
      'synthetic-organization',
    );
    await fireEvent.press(view.getByTestId('anthropic-api-connect'));
    await waitFor(() =>
      expect(view.getByRole('alert')).toHaveTextContent(
        t('apiKeyProvider.error.workspace-required'),
      ),
    );
    expect(view.queryByText(/Synthetic vendor detail/)).toBeNull();
    expect(await store.requestKey()).toBe('synthetic-saved');
  } finally {
    await view.unmount();
  }
});
