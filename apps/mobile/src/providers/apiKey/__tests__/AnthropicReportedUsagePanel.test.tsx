import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { mockKeychain } from '../testSupport/mockApiKeychain';
import { createApiKeyCredentialStore } from '../apiKeyCredentialStore';
import type { NavigationRouteOwnership } from '../../../navigation/navigationRouteContracts';
import type { ApiHttpResponse } from '../apiKeyProviderTypes';
import {
  organizationId,
  workspaceId,
  now,
  descriptor,
  makeTransport,
  Panel,
} from '../testSupport/reportedCostPanelFixture';

beforeEach(() => {
  mockKeychain.items.clear();
  jest.spyOn(Date, 'now').mockReturnValue(now);
});
afterEach(() => jest.restoreAllMocks());

test('one existing connection displays cost, not token or request counts, on refresh and retires them on key replacement', async () => {
  const store = createApiKeyCredentialStore(descriptor);
  await store.saveKey('synthetic-key', { organizationId, workspaceId });
  const transport = makeTransport();
  await render(<Panel store={store} transport={transport} />);
  const button = await screen.findByTestId('provider-reported-usage-refresh');
  expect(transport).not.toHaveBeenCalled();
  await fireEvent.press(button);
  await waitFor(() =>
    expect(
      screen.getByText('크레딧 적용 전 비용 USD 1.23450000'),
    ).toBeVisible(),
  );
  expect(screen.queryByText('요청 4건')).toBeNull();
  expect(screen.queryByText('토큰 321개')).toBeNull();
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(transport).toHaveBeenCalledTimes(4);
  await act(async () => {
    await store.saveKey('synthetic-new');
  });
  expect(screen.queryByText('크레딧 적용 전 비용 USD 1.23450000')).toBeNull();
  expect(screen.queryByTestId('provider-reported-usage-refresh')).toBeNull();
  expect(transport).toHaveBeenCalledTimes(4);
});

test('retained route departure aborts pending refresh and a late response never resumes or replaces last result', async () => {
  const store = createApiKeyCredentialStore(descriptor);
  await store.saveKey('synthetic-key', { organizationId, workspaceId });
  const listeners = new Set<() => void>();
  let current = true;
  const ownership: NavigationRouteOwnership = {
    isCurrent: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const transport = makeTransport();
  await render(
    <Panel store={store} transport={transport} ownership={ownership} />,
  );
  const button = await screen.findByTestId('provider-reported-usage-refresh');
  await fireEvent.press(button);
  await waitFor(() =>
    expect(
      screen.getByText('크레딧 적용 전 비용 USD 1.23450000'),
    ).toBeVisible(),
  );
  let release: ((value: ApiHttpResponse) => void) | undefined;
  transport.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        release = resolve;
      }),
  );
  await fireEvent.press(button);
  await waitFor(() => expect(transport).toHaveBeenCalledTimes(5));
  await act(async () => {
    current = false;
    listeners.forEach(listener => listener());
    current = true;
    listeners.forEach(listener => listener());
    release?.({
      status: 200,
      json: { data: [], has_more: false },
      accountIdentity: { organizationId, workspaceId },
    });
  });
  expect(screen.getByTestId('provider-reported-usage-refresh')).not.toBeBusy();
  expect(screen.getByText('크레딧 적용 전 비용 USD 1.23450000')).toBeVisible();
  expect(transport).toHaveBeenCalledTimes(5);
});
