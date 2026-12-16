import { render, screen } from '@testing-library/react-native';
import { t } from '../../../i18n';
import { apiKeyProvidersKo } from '../../../i18n/apiKeyProviders';
import { modelSettingsKo } from '../../../i18n/modelSettings';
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
  readFailed: false,
  error: null,
  connect: jest.fn(async () => null),
  disconnect: jest.fn(async () => null),
  clearError: jest.fn(),
  ...state,
});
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
    const view = await render(
      <ApiKeyAccountCard provider={provider} account={account()} />,
    );
    const id = provider.id;
    expect(
      view.getByRole('header', { name: provider.displayName }),
    ).toBeTruthy();
    // The provider name appears once on screen: in the section heading.
    expect(view.getAllByText(provider.displayName)).toHaveLength(1);
    expect(view.getByTestId(`${id}-account-connection`)).toHaveTextContent(
      t('apiKeyCard.disconnected'),
    );
    expect(view.getByTestId(`${id}-key`).props).toMatchObject({
      accessibilityLabel: t('apiKeyProvider.apiKey', {
        provider: provider.displayName,
      }),
      placeholder: t('apiKeyCard.placeholder'),
      secureTextEntry: true,
      autoComplete: 'off',
      textContentType: 'none',
      maxLength: 4096,
    });
    expect(view.getByTestId(`${id}-connect`)).toHaveTextContent(
      t('apiKeyCard.connect'),
    );
    expect(view.queryByTestId(`${id}-cancel`)).toBeNull();
    expect(view.getByTestId(`${id}-recipient`)).toHaveTextContent(
      t('apiKeyCard.recipient', { recipient: provider.recipient }),
    );
    expect(view.getByTestId(`${id}-billing`)).toHaveTextContent(
      t('apiKeyCard.billing', {
        product: provider.subscriptionProduct,
        billingEntity: provider.billingEntity,
      }),
    );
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

it('shows 2, 3 and 5 disclosure lines for OpenAI, Claude and Gemini', async () => {
  const lines = async (provider: ApiKeyCardProvider) => {
    const view = await render(
      <ApiKeyAccountCard provider={provider} account={account()} />,
    );
    const kind = new RegExp(
      `^${provider.id}-(recipient|unsupported|notice|billing)$`,
    );
    return view.getAllByTestId(kind);
  };
  const [openai, claude, google] = [
    await lines(providers[0]!),
    await lines(providers[1]!),
    await lines(providers[2]!),
  ];
  const kinds = (nodes: HostNode[]) =>
    nodes.map(node => String(node.props.testID).split('-').pop());
  expect(kinds(openai)).toEqual(['recipient', 'billing']);
  expect(kinds(claude)).toEqual(['recipient', 'unsupported', 'billing']);
  expect(kinds(google)).toEqual([
    'recipient',
    'unsupported',
    'notice',
    'notice',
    'billing',
  ]);
  // Unsupported features come from routing; Claude and Gemini stay out of voice.
  expect(claude[1]).toHaveTextContent(
    t('apiKeyCard.unsupported', {
      features: anthropic!.unsupportedFeatures
        .map(feature => t(`apiKeyProvider.feature.${feature}`))
        .join(', '),
    }),
  );
  expect(google[1]).toHaveTextContent(/음성 대화/);
  // Reviewed wording, with values from the Gemini registry entry.
  expect(google[0]).toHaveTextContent(
    '모델을 고르면 그 기능에 필요한 내용이 Google Gemini API로 전송돼요. 보내기 전에 동의를 받아요.',
  );
  expect(google[4]).toHaveTextContent(
    'Gemini 구독과 별개로 Google에서 API 사용료가 청구될 수 있어요.',
  );
  // Gemini notices follow the registry order; the free-tier line is Gemini-only.
  expect(google[2]).toHaveTextContent(
    '유럽경제지역, 스위스, 영국에서는 결제 계정이 연결된 유료 API만 쓸 수 있어요.',
  );
  expect(google[3]).toHaveTextContent(
    '무료 등급 키로 보낸 내용은 Google이 서비스 개선에 쓰고 사람이 읽을 수도 있어요. 건강 기록에는 결제 계정이 연결된 키를 써 주세요.',
  );
});

it('changes the disclosures when the routing values change', async () => {
  const changed = apiKeyCardProvider({
    ...anthropic!,
    recipient: 'Synthetic Recipient',
    billingEntity: 'Synthetic Billing',
    unsupportedFeatures: [],
    connectionNotices: ['apiKeyCard.paidRegion'],
  });
  const view = await render(
    <ApiKeyAccountCard provider={changed} account={account()} />,
  );
  expect(view.getByTestId('anthropic-api-recipient')).toHaveTextContent(
    /Synthetic Recipient/,
  );
  expect(view.getByTestId('anthropic-api-billing')).toHaveTextContent(
    /Synthetic Billing/,
  );
  // An emptied feature list removes its line without a layout change.
  expect(view.queryByTestId('anthropic-api-unsupported')).toBeNull();
  expect(view.getByTestId('anthropic-api-notice')).toBeTruthy();
});

it('keeps disclosure help once connected and shows read failure as blocked', async () => {
  const provider = apiKeyCardProvider(gemini!);
  const connected = await render(
    <ApiKeyAccountCard
      provider={provider}
      account={account({ connected: true })}
    />,
  );
  expect(connected.getAllByTestId('provider-account-help')).toHaveLength(1);
  expect(connected.getByTestId('gemini-api-recipient')).toHaveTextContent(
    /Google Gemini API/,
  );
  expect(connected.getByTestId('gemini-api-key-page')).toHaveProp(
    'accessibilityRole',
    'link',
  );
  expect(connected.queryByTestId('gemini-api-key')).toBeNull();
  const failed = await render(
    <ApiKeyAccountCard
      provider={provider}
      account={account({ readFailed: true, error: t('apiKeyCard.reopen') })}
    />,
  );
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
    accessibilityLabel: `${t('apiKeyCard.accountInfo', { provider: 'Gemini API' })}, ${t('apiKeyCard.connected')}`,
  });
  // Without a refresh handler the action is shown but cannot be pressed.
  expect(view.getByTestId('gemini-api-model-refresh')).toBeDisabled();
  expect(view.queryByText('Gemini API')).toBeNull();
});

it('does not bring back the removed account copy', () => {
  const removed = [
    'modelSettings.apiSaved',
    'modelSettings.apiDisconnected',
    'modelSettings.savingPrivacy',
    'modelSettings.apiBilling',
    'modelSettings.logoutApi',
    'modelSettings.apiConnected',
    'modelSettings.manageApi',
    'apiKeyProvider.savingPrivacy',
    'apiKeyProvider.supported',
    'apiKeyProvider.connected',
    'apiKeyProvider.disconnected',
    'apiKeyProvider.refresh',
    'apiKeyProvider.recipientNotice',
    'apiKeyProvider.billing',
    'apiKeyProvider.docs',
    'apiKeyProvider.paidRegionNotice',
  ];
  const catalog: Record<string, string> = {
    ...modelSettingsKo,
    ...apiKeyProvidersKo,
  };
  expect(removed.filter(key => key in catalog)).toEqual([]);
  // Every remaining card sentence uses the polite "~요" ending.
  const cardCopy = Object.entries(apiKeyProvidersKo).filter(([key]) =>
    key.startsWith('apiKeyCard.'),
  );
  expect(
    cardCopy.filter(([, text]) => /니다[.]?$/u.test(text)).map(([key]) => key),
  ).toEqual([]);
});
