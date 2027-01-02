import { fireEvent, render, screen } from '@testing-library/react-native';
import { appColors } from '../../layout/appColors';
import {
  SettingsAccountsRoute,
  SettingsApiAccountRoute,
} from '../SettingsAccountsRoute';
import { nativeChatGPTSelectionServices } from '../../providers/selection/chatGPTServices';
import { apiKeyCredentialStore } from '../../providers/apiKey/apiKeyCredentialStore';
import { openAIApiKeyAccountAdapter } from '../../voiceSettings/openAIApiKeyAccount';

jest.mock('../../navigation/MeasuredNavigationSurface', () =>
  require('../../../test-support/safeAreaMock').fixedSafeAreaMock(0),
);

afterEach(() => jest.restoreAllMocks());

test('external settings only expose readable states and each row opens its provider', async () => {
  const chatGPT = {
    ...nativeChatGPTSelectionServices,
    listAccounts: jest.fn(async () => [
      {
        issuedClientID: 'synthetic-private-identifier',
        requiresSignIn: false,
        hasDirectPlanAccess: true,
      },
    ]),
  };
  jest
    .spyOn(openAIApiKeyAccountAdapter, 'status')
    .mockResolvedValue({ connected: false });
  const registry =
    require('../../providers/apiKey/apiKeyProviderRegistry').apiKeyProviders;
  jest
    .spyOn(apiKeyCredentialStore(registry[0]), 'status')
    .mockRejectedValue(new Error('synthetic-only'));
  jest
    .spyOn(apiKeyCredentialStore(registry[1]), 'status')
    .mockResolvedValue({ connected: false });
  const onOpen = jest.fn();
  const view = await render(
    <SettingsAccountsRoute active chatGPTServices={chatGPT} onOpen={onOpen} />,
  );
  expect(
    await screen.findByRole('button', { name: 'ChatGPT, 연결됨' }),
  ).toBeTruthy();
  expect(
    await screen.findByRole('button', { name: 'OpenAI API, 연결 안 됨' }),
  ).toBeTruthy();
  expect(
    await screen.findByRole('button', {
      name: 'Anthropic API, 확인할 수 없음',
    }),
  ).toBeTruthy();
  expect(
    await screen.findByRole('button', { name: 'Google Cloud API, 연결 안 됨' }),
  ).toBeTruthy();
  expect(screen.queryByText('synthetic-private-identifier')).toBeNull();
  expect(screen.queryByText('synthetic-only')).toBeNull();
  expect(screen.queryByTestId('chatgpt-account-action')).toBeNull();
  expect(screen.queryByTestId('anthropic-api-connect')).toBeNull();

  for (const id of ['chatgpt', 'openai-api', 'anthropic-api', 'gemini-api']) {
    const row = screen.getByTestId(`settings-external-provider-${id}`);
    const symbols = row.queryAll(
      symbol => typeof symbol.props.symbolName === 'string',
    );
    expect(symbols.map(symbol => symbol.props.symbolName)).toEqual([
      'link',
      'chevron.right',
    ]);
    expect(symbols[0]?.props).toMatchObject({
      pointSize: 15,
      tintColor: appColors.secondary,
      accessibilityElementsHidden: true,
      importantForAccessibility: 'no-hide-descendants',
    });
    await fireEvent.press(row);
    expect(onOpen).toHaveBeenLastCalledWith(`settings-account-${id}`);
  }
  await view.rerender(
    <SettingsAccountsRoute
      active={false}
      chatGPTServices={chatGPT}
      onOpen={onOpen}
    />,
  );
  await fireEvent.press(
    screen.getByTestId('settings-external-provider-chatgpt'),
  );
  expect(onOpen).toHaveBeenCalledTimes(4);
  await view.rerender(
    <SettingsAccountsRoute active chatGPTServices={chatGPT} onOpen={onOpen} />,
  );
  expect(chatGPT.listAccounts).toHaveBeenCalledTimes(2);
});

test('one API detail reuses its secure key form and notices without other providers or model choices', async () => {
  const registry =
    require('../../providers/apiKey/apiKeyProviderRegistry').apiKeyProviders;
  jest
    .spyOn(apiKeyCredentialStore(registry[1]), 'status')
    .mockResolvedValue({ connected: false });
  await render(<SettingsApiAccountRoute route="settings-account-gemini-api" />);
  expect(screen.getByRole('header', { name: 'Google Cloud API' })).toBeTruthy();
  expect(await screen.findByTestId('gemini-api-connect')).toBeTruthy();
  expect(await screen.findByRole('link')).toBeTruthy();
  expect(screen.queryByTestId('openai-api-account')).toBeNull();
  expect(screen.queryByTestId('anthropic-api-account')).toBeNull();
  expect(screen.queryByTestId('chatgpt-account-setup')).toBeNull();
});
