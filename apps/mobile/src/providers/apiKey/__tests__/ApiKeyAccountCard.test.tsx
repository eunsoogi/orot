import { StyleSheet } from 'react-native';
import { appColors } from '../../../layout/appColors';
import { appRadii } from '../../../layout/appRadii';
import { render, screen } from '@testing-library/react-native';
import { t } from '../../../i18n';
import { openAIApiKeyCardProvider } from '../../../voiceSettings/openAIApiKeyCardProvider';
import { ApiCatalogAccount } from '../../selection/ApiCatalogAccount';
import { ApiKeyAccountCard } from '../ApiKeyAccountCard';
import {
  apiKeyCardProvider,
  type ApiKeyCardProvider,
} from '../apiKeyCardProvider';
import { apiKeyProviders } from '../apiKeyProviderRegistry';
import type { ApiKeyAccountState } from '../useApiKeyAccount';

const account = (
  state: Partial<ApiKeyAccountState> = {},
): ApiKeyAccountState => ({
  connected: false,
  busy: false,
  pending: false,
  isPending: () => false,
  readFailed: false,
  error: null,
  connect: jest.fn(async () => null),
  disconnect: jest.fn(async () => null),
  clearError: jest.fn(),
  ...state,
});
const renderAccount = (
  provider: ApiKeyCardProvider,
  state?: Partial<ApiKeyAccountState>,
) => render(<ApiKeyAccountCard provider={provider} account={account(state)} />);
const [anthropic, gemini] = apiKeyProviders;
type HostNode = ReturnType<typeof screen.getByTestId>;
// Flattens the rendered host tree so artwork can be checked without native pixels.
const hostNodes = (node: HostNode): HostNode[] => [
  node,
  ...node.children.flatMap(child =>
    typeof child === 'string' ? [] : hostNodes(child),
  ),
];
const providers: readonly ApiKeyCardProvider[] = [
  openAIApiKeyCardProvider,
  apiKeyCardProvider(anthropic!),
  apiKeyCardProvider(gemini!),
];

it.each(providers.map(p => [p.displayName, p] as const))(
  'renders %s through the one shared card layout',
  async (_, provider) => {
    const view = await renderAccount(provider);
    const id = provider.id;
    expect(
      view.getByRole('header', { name: provider.displayName }),
    ).toBeTruthy();
    // The provider name appears once on screen: in the section heading.
    expect(view.getAllByText(provider.displayName)).toHaveLength(1);
    expect(view.getByTestId(`${id}-account-connection`)).toHaveTextContent(
      t('apiKeyCard.disconnected'),
    );
    const pill = view.getByTestId(`${id}-key-pill`);
    const field = view.getByTestId(`${id}-key`);
    expect(pill).toHaveStyle({
      borderRadius: appRadii.full,
      backgroundColor: appColors.background,
    });
    expect(StyleSheet.flatten(pill.props.style).borderWidth ?? 0).toBe(0);
    expect(StyleSheet.flatten(field.props.style).borderWidth ?? 0).toBe(0);
    expect(view.getByTestId(`${id}-key`).props).toMatchObject({
      accessibilityLabel: t('apiKeyProvider.apiKey', {
        provider: provider.displayName,
      }),
      placeholder: t('apiKeyCard.placeholder'),
      secureTextEntry: true,
      autoCapitalize: 'none',
      autoCorrect: false,
      autoComplete: 'off',
      textContentType: 'none',
      maxLength: 4096,
    });
    expect(view.getByTestId(`${id}-connect`)).toHaveTextContent(
      t('apiKeyCard.connect'),
    );
    expect(view.queryByTestId(`${id}-cancel`)).toBeNull();
    expect(
      view.queryAllByTestId(
        new RegExp(`^${id}-(recipient|unsupported|notice|billing)$`),
      ),
    ).toEqual([]);
    expect(view.getByTestId(`${id}-key-page`)).toBeTruthy();
    // API cards never use a logo: the tile shows the neutral key icon.
    const tile = hostNodes(view.getByTestId(`${id}-account`));
    expect(tile.filter(node => node.type === 'Image')).toHaveLength(0);
    expect(
      tile.filter(node => node.props.symbolName === 'key.fill'),
    ).toHaveLength(1);
  },
);

it('opens the official key creation page for each provider', () => {
  expect(providers.map(p => [p.id, p.keyPageUrl])).toEqual([
    ['openai-api', 'https://platform.openai.com/api-keys'],
    ['anthropic-api', 'https://platform.claude.com/keys/api-keys'],
    ['gemini-api', 'https://aistudio.google.com/apikey'],
  ]);
});

it.each(providers.map(p => [p.displayName, p] as const))(
  'shows only the official link in the shared %s account help',
  async (_, provider) => {
    const view = await renderAccount(provider);
    expect(
      view.queryAllByTestId(
        new RegExp(`^${provider.id}-(recipient|unsupported|notice|billing)$`),
      ),
    ).toEqual([]);
    expect(view.getAllByRole('link')).toEqual([
      view.getByTestId(`${provider.id}-key-page`),
    ]);
  },
);

it('keeps disclosure help once connected and shows read failure as blocked', async () => {
  const provider = apiKeyCardProvider(gemini!);
  const connected = await renderAccount(provider, { connected: true });
  expect(connected.getAllByTestId('provider-account-help')).toHaveLength(1);
  expect(connected.queryByTestId('gemini-api-recipient')).toBeNull();
  expect(connected.getByTestId('gemini-api-key-page')).toHaveProp(
    'accessibilityRole',
    'link',
  );
  expect(connected.queryByTestId('gemini-api-key')).toBeNull();
  const failed = await renderAccount(provider, {
    readFailed: true,
    error: t('apiKeyCard.reopen'),
  });
  expect(failed.getByTestId('gemini-api-account-connection')).toHaveTextContent(
    t('apiKeyCard.readFailed'),
  );
  expect(failed.getAllByTestId('provider-account-help')).toHaveLength(1);
  expect(failed.getByTestId('gemini-api-key-page')).toHaveProp(
    'accessibilityRole',
    'link',
  );
  expect(failed.getByRole('alert')).toHaveTextContent(t('apiKeyCard.reopen'));
  expect(failed.getByTestId('gemini-api-key').props.editable).toBe(false);
});

it('uses the same header in compact mode for the model tabs', async () => {
  const view = await render(
    <ApiCatalogAccount
      provider={apiKeyCardProvider(gemini!)}
      connected
      busy={false}
      refreshLabel={t('modelSettings.refreshModels')}
      testIDPrefix="gemini-api"
    />,
  );
  expect(view.getByTestId('gemini-api-account-details').props).toMatchObject({
    accessibilityLabel: `${t('apiKeyCard.accountInfo', { provider: 'Google Cloud API' })}, ${t('apiKeyCard.connected')}`,
  });
  // Without a refresh handler the action is shown but cannot be pressed.
  expect(view.getByTestId('gemini-api-model-refresh')).toBeDisabled();
  expect(view.queryByText('Google Cloud API')).toBeNull();
});
