import { act, renderHook, waitFor } from '@testing-library/react-native';
import { chatGPTCredentialMutation } from '../../chatGPTConsentIdentity';
import type { ChatGPTSelectionServices } from '../chatGPTServices';
import { createAppleSelectionOption } from '../options';
import { useProviderSelectionAccounts } from '../useProviderSelectionAccounts';

test('account settings Back retains the selected account and model choices while proof is pending', async () => {
  const account = (issuedClientID: string) => ({
    issuedClientID,
    requiresSignIn: false,
    hasDirectPlanAccess: true,
  });
  const first = account('first');
  const second = account('second');
  let finish!: (accounts: (typeof first)[]) => void;
  const services: ChatGPTSelectionServices = {
    listAccounts: jest
      .fn()
      .mockResolvedValueOnce([first, second])
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            finish = resolve;
          }),
      ),
    listModels: jest.fn(),
    signIn: jest.fn(),
    signOut: jest.fn(),
    cancelSignIn: jest.fn(),
  };
  const apple = createAppleSelectionOption('available', 4096);
  const loadAppleOption = async () => apple;
  const view = await renderHook(
    ({ refreshKey }: { refreshKey: number }) =>
      useProviderSelectionAccounts({
        chatGPTServices: services,
        loadAppleOption,
        refreshKey,
      }),
    { initialProps: { refreshKey: 0 } },
  );
  await waitFor(() => expect(view.result.current.accountListReady).toBe(true));
  await act(() =>
    view.result.current.setSelectedAccountID(second.issuedClientID),
  );
  const displayed = view.result.current.accounts;
  await view.rerender({ refreshKey: 1 });
  expect(view.result.current.accounts).toBe(displayed);
  expect(view.result.current.selectedAccountID).toBe(second.issuedClientID);
  expect(view.result.current.options).toContain(apple);
  expect(view.result.current.accountListReady).toBe(false);
  // An authoritative sign-out during the child route removes the retired owner.
  await act(() => finish([first]));
  expect(view.result.current.accounts).toEqual([first]);
  expect(view.result.current.selectedAccountID).toBe(first.issuedClientID);
  expect(view.result.current.accountListReady).toBe(true);
});

test('a retired account request cannot publish failure or readiness after a credential change', async () => {
  let failPrevious!: (error: Error) => void;
  let finishCurrent!: (accounts: []) => void;
  const services: ChatGPTSelectionServices = {
    listAccounts: jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            failPrevious = reject;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            finishCurrent = resolve;
          }),
      ),
    listModels: jest.fn(),
    signIn: jest.fn(),
    signOut: jest.fn(),
    cancelSignIn: jest.fn(),
  };
  const loadAppleOption = async () =>
    createAppleSelectionOption('available', 4096);
  const { result } = await renderHook(() =>
    useProviderSelectionAccounts({
      chatGPTServices: services,
      loadAppleOption,
      refreshKey: 0,
    }),
  );

  let finishMutation!: () => void;
  await act(() => {
    finishMutation = chatGPTCredentialMutation.begin();
  });
  try {
    await act(() => failPrevious(new Error('Retired request')));
    expect(result.current.accountListError).toBe(false);
    expect(result.current.accountListReady).toBe(false);
    expect(services.listAccounts).toHaveBeenCalledTimes(1);
  } finally {
    await act(finishMutation);
  }
  expect(services.listAccounts).toHaveBeenCalledTimes(2);
  await act(() => finishCurrent([]));
  expect(result.current.accountListReady).toBe(true);
  expect(result.current.accountListError).toBe(false);
});
