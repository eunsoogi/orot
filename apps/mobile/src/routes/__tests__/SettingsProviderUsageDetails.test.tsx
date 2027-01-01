import '../../../test-support/mocks/safeArea';
import '../../providers/selection/testSupport/mockOpenAIAccounts';
import '../../providers/selection/testSupport/mockAppleOption';
import { makeAppleOption } from '../../providers/selection/testSupport/appleOption';
import { SettingsChatGPTAccountRoute } from '../SettingsChatGPTAccountRoute';
import type { AiFeatureServiceDependencies } from '../../aiFeatures/integration/featureServices';
import type { NavigationRouteActions } from '../../navigation/NavigationRouteAdapter';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';
import {
  SettingsAccountsRoute,
  SettingsApiAccountRoute,
} from '../SettingsAccountsRoute';
import { apiKeyCredentialStore } from '../../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';
import { openAIApiKeyAccountAdapter } from '../../voiceSettings/openAIApiKeyAccount';

const providerDestinations = [
  [
    'openai-api',
    'https://platform.openai.com/usage',
    'https://platform.openai.com/settings/organization/billing/credit-grants',
    'https://platform.openai.com/settings/organization/limits',
  ],
  [
    'anthropic-api',
    'https://platform.claude.com/spending/api-usage',
    'https://platform.claude.com/spending/billing',
    'https://platform.claude.com/spending/spend-limits',
  ],
  [
    'gemini-api',
    'https://aistudio.google.com/usage',
    'https://console.cloud.google.com/billing/credits',
    'https://aistudio.google.com/spend',
  ],
] as const;

afterEach(() => jest.restoreAllMocks());

test.each(providerDestinations)(
  'connected %s detail shows official usage, credit and spend limit routes without assuming data access',
  async (id, usage, credits, spendLimits) => {
    const descriptor = apiKeyProviderDescriptor(id);
    const adapter =
      id === 'openai-api'
        ? openAIApiKeyAccountAdapter
        : apiKeyCredentialStore(descriptor!);
    const localStatus = jest
      .spyOn(adapter, 'status')
      .mockResolvedValue({ connected: true });
    const open = jest
      .spyOn(Linking, 'openURL')
      .mockClear()
      .mockResolvedValue(undefined);
    await render(<SettingsApiAccountRoute route={`settings-account-${id}`} />);
    expect(
      await screen.findByTestId('settings-api-account-screen'),
    ).toBeVisible();
    expect(await screen.findByTestId('provider-usage-billing')).toBeVisible();
    expect(screen.getByText('앱에서 사용량을 확인할 수 없어요.')).toBeVisible();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(open).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('provider-usage-official'));
    await fireEvent.press(
      screen.getByTestId('provider-usage-official-credits'),
    );
    const expected: string[][] = [[usage], [credits]];
    if (id === 'gemini-api') {
      await fireEvent.press(
        screen.getByTestId('provider-usage-provider-billing'),
      );
      expected.push(['https://aistudio.google.com/billing']);
    }
    await fireEvent.press(
      screen.getByRole('link', { name: '월간 지출 한도 확인' }),
    );
    expected.push([spendLimits]);
    expect(open.mock.calls).toEqual(expected);
    expect(localStatus).toHaveBeenCalledTimes(1);
  },
);

test('the provider list and a disconnected detail retain their existing connection-only scope', async () => {
  const statuses = jest.fn(async () => false);
  const localStatus = jest
    .spyOn(openAIApiKeyAccountAdapter, 'status')
    .mockResolvedValue({ connected: false });
  const view = await render(
    <SettingsAccountsRoute
      active
      onOpen={jest.fn()}
      readApiStatus={statuses}
    />,
  );
  expect(
    await screen.findByTestId('settings-external-provider-list'),
  ).toBeVisible();
  expect(screen.queryByTestId('provider-usage-section')).toBeNull();
  await view.rerender(
    <SettingsApiAccountRoute route="settings-account-openai-api" />,
  );
  expect(await screen.findByTestId('openai-api-connect')).toBeVisible();
  expect(screen.queryByTestId('provider-usage-section')).toBeNull();
  expect(localStatus).toHaveBeenCalledTimes(1);
});

test('the actual ChatGPT account route keeps both unknown windows and retires the section when the connection changes', async () => {
  const open = jest
    .spyOn(Linking, 'openURL')
    .mockClear()
    .mockResolvedValue(undefined);
  const actions: NavigationRouteActions<AppNavigationRoute> = {
    route: { key: 'test-account-usage', name: 'settings-account-chatgpt' },
    onBack: jest.fn(async () => true),
    onHome: jest.fn(async () => true),
    push: jest.fn(() => null),
    replace: jest.fn(() => null),
    registerLeaveState: jest.fn(() => () => undefined),
  };
  const loadAppleOption = jest.fn(async () => makeAppleOption());
  const account = {
    issuedClientID: 'synthetic-account-never-display',
    requiresSignIn: false,
    hasDirectPlanAccess: true,
  };
  const services = {
    listAccounts: jest.fn(async () => [account]),
    listModels: jest.fn(),
    signIn: jest.fn(),
    signOut: jest.fn(),
    cancelSignIn: jest.fn(),
  };
  const signedOutServices = {
    ...services,
    listAccounts: jest.fn(async () => [{ ...account, requiresSignIn: true }]),
  };
  const selectionStore = {
    load: jest.fn(async () => null),
    save: jest.fn(),
    clear: jest.fn(),
  };
  const route = (chatGPTServices: typeof services) => (
    <SettingsChatGPTAccountRoute
      actions={actions}
      onSelectionCommitted={jest.fn()}
      serviceDependencies={
        {
          selectedAi: { selectionStore, chatGPTServices, loadAppleOption },
        } as AiFeatureServiceDependencies
      }
    />
  );
  const view = await render(route(services));
  expect(await screen.findByTestId('provider-usage-fiveHour')).toBeVisible();
  expect(screen.getByTestId('provider-usage-weekly')).toBeVisible();
  expect(screen.getByTestId('chatgpt-account-sign-out')).toBeVisible();
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.queryByText(account.issuedClientID)).toBeNull();
  expect(services.listModels).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('provider-usage-official'));
  expect(open.mock.calls).toEqual([['https://chatgpt.com/settings/usage']]);
  expect(screen.queryByTestId('provider-usage-official-credits')).toBeNull();
  expect(
    screen.queryByRole('link', { name: '월간 지출 한도 확인' }),
  ).toBeNull();

  await view.rerender(route(signedOutServices));
  expect(await screen.findByTestId('chatgpt-account-action')).toBeVisible();
  expect(screen.queryByTestId('provider-usage-section')).toBeNull();
  expect(services.signIn).not.toHaveBeenCalled();
  expect(signedOutServices.listModels).not.toHaveBeenCalled();
});
