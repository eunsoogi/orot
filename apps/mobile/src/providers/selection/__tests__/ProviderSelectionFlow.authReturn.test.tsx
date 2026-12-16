import { Linking } from 'react-native';
import '../../../../test-support/mocks/safeArea';
import '../testSupport/mockOpenAIAccounts';
import '../testSupport/mockAppleOption';
import { makeAppleOption } from '../testSupport/appleOption';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import ProviderSelectionFlow from '../ProviderSelectionFlow';
import type { ChatGPTSelectionServices } from '../chatGPTServices';
import { loadAppleSelectionOption } from '../options';
import { providerSelectionText } from '../text';

// Keep this boundary synthetic: the native auth session and real provider account stay outside this component test.

it('refreshes the Settings account route after a synthetic auth return', async () => {
  const account = {
    issuedClientID: 'synthetic-returned-account',
    requiresSignIn: false,
    hasDirectPlanAccess: true,
  };
  let signInReturn!: (value: typeof account) => void;
  const signIn = new Promise<typeof account>(resolve => {
    signInReturn = resolve;
  });
  const services: ChatGPTSelectionServices = {
    listAccounts: jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([account]),
    listModels: jest.fn(),
    signIn: jest.fn().mockReturnValue(signIn),
    signOut: jest.fn(),
    cancelSignIn: jest.fn(),
  };
  const onBack = jest.fn();
  jest.mocked(loadAppleSelectionOption).mockResolvedValue(makeAppleOption());

  await render(
    <ProviderSelectionFlow
      chatGPTServices={services}
      navigationRouteKey="settings-accounts-synthetic-route"
      onBack={onBack}
      presentation="settings-accounts"
      screenIntroduction="Manage saved connections."
      screenTitle="Connected accounts"
    />,
  );
  await waitFor(() => expect(services.listAccounts).toHaveBeenCalledTimes(1));
  const help = screen.getByTestId('provider-account-help');
  expect(screen.getAllByText(providerSelectionText.remotePrivacy)).toHaveLength(
    1,
  );
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  // Press awaits the async sign-in handler. Observe the pending UI before both settle.
  const pressing = fireEvent.press(
    screen.getByTestId('chatgpt-account-action'),
  );
  try {
    expect(await screen.findByTestId('chatgpt-cancel-sign-in')).toBeTruthy();
    expect(screen.getAllByTestId('provider-account-help')).toEqual([help]);
    expect(open).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('link'));
    expect(open).toHaveBeenCalledWith(
      'https://openai.com/policies/privacy-policy/',
    );
    expect(screen.queryByTestId('openai-api-key-page')).toBeNull();
  } finally {
    open.mockRestore();
    await act(async () => signInReturn(account));
    await pressing;
  }

  await waitFor(() => expect(services.listAccounts).toHaveBeenCalledTimes(2));
  expect(services.signIn).toHaveBeenCalledWith(undefined);
  expect(
    screen.getByText(providerSelectionText.chatGPTLoginSuccess),
  ).toBeTruthy();
  expect(screen.getByTestId('settings-accounts-panels')).toBeTruthy();
  expect(screen.getByTestId('chatgpt-account-0')).toBeTruthy();
  expect(screen.getByTestId('chatgpt-account-sign-out')).toBeTruthy();
  expect(onBack).not.toHaveBeenCalled();
  expect(services.listModels).not.toHaveBeenCalled();
  expect(screen.getAllByTestId('provider-account-help')).toEqual([help]);
});
