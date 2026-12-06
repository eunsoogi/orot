import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { ApiKeyProviderAccountPanel } from '../ApiKeyProviderAccountPanel';
import { apiKeyProviders } from '../apiKeyProviderRegistry';
import { createApiKeyCredentialStore } from '../apiKeyCredentialStore';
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
    <ApiKeyProviderAccountPanel store={store} transport={http.transport} />,
  );
  await waitFor(() =>
    expect(view.getByTestId('anthropic-api-account-key')).toBeEnabled(),
  );
  expect(view.getByText('Claude API')).toBeTruthy();
  expect(
    view.getByTestId('anthropic-api-account-key').props.secureTextEntry,
  ).toBe(true);

  await fireEvent.changeText(
    view.getByTestId('anthropic-api-account-key'),
    'synthetic-wrong',
  );
  await fireEvent.press(view.getByTestId('anthropic-api-account-connect'));
  await waitFor(() =>
    expect(view.getByTestId('anthropic-api-account-status')).toHaveTextContent(
      '키가 올바르지 않거나 만료됐어요. 키를 다시 확인해 주세요.',
    ),
  );
  expect(await store.status()).toEqual({ connected: false });

  await fireEvent.changeText(
    view.getByTestId('anthropic-api-account-key'),
    'synthetic-right',
  );
  await fireEvent.press(view.getByTestId('anthropic-api-account-connect'));
  await waitFor(() =>
    expect(view.getByTestId('anthropic-api-account-remove')).toBeTruthy(),
  );
  expect(view.queryByTestId('anthropic-api-account-key')).toBeNull();
  expect(view.queryByText(/synthetic-right/)).toBeNull();
  expect(view.getByTestId('anthropic-api-account-status')).toHaveTextContent(
    'Claude API에 연결했어요. 사용할 수 있는 모델 1개를 찾았어요.',
  );

  await fireEvent.press(view.getByTestId('anthropic-api-account-remove'));
  await waitFor(() =>
    expect(view.getByTestId('anthropic-api-account-key')).toBeTruthy(),
  );
  expect(await store.status()).toEqual({ connected: false });
});

it('names the recipient, unsupported features and vendor terms from the registry', async () => {
  const claude = await render(
    <ApiKeyProviderAccountPanel
      store={createApiKeyCredentialStore(anthropic!)}
    />,
  );
  await waitFor(() =>
    expect(claude.getByTestId('anthropic-api-account-key')).toBeEnabled(),
  );
  expect(
    claude.getByTestId('anthropic-api-account-recipient'),
  ).toHaveTextContent(/Anthropic Claude API로 전송돼요/);
  expect(
    claude.getByTestId('anthropic-api-account-unsupported'),
  ).toHaveTextContent(
    '미지원: 실시간 스트리밍, 사진 입력, 음성 대화, 일정 분류, 공개 웹 검색',
  );
  expect(claude.queryByTestId('anthropic-api-account-notice')).toBeNull();
  expect(claude.queryByText(/로그인/)).toBeNull();

  const google = await render(
    <ApiKeyProviderAccountPanel store={createApiKeyCredentialStore(gemini!)} />,
  );
  await waitFor(() =>
    expect(google.getByTestId('gemini-api-account-key')).toBeEnabled(),
  );
  expect(google.getByTestId('gemini-api-account-recipient')).toHaveTextContent(
    /Google Gemini API로 전송돼요/,
  );
  expect(google.getByTestId('gemini-api-account-notice')).toHaveTextContent(
    '유럽경제지역(EEA), 스위스, 영국에서는 결제 계정이 연결된 유료 API만 사용할 수 있어요.',
  );
});

it('reports a network failure without storing the key', async () => {
  const store = createApiKeyCredentialStore(gemini!);
  const view = await render(
    <ApiKeyProviderAccountPanel
      store={store}
      transport={syntheticApiHttp('offline').transport}
    />,
  );
  await waitFor(() =>
    expect(view.getByTestId('gemini-api-account-key')).toBeEnabled(),
  );
  await fireEvent.changeText(
    view.getByTestId('gemini-api-account-key'),
    'synthetic-key',
  );
  await fireEvent.press(view.getByTestId('gemini-api-account-connect'));
  await waitFor(() =>
    expect(view.getByTestId('gemini-api-account-status')).toHaveTextContent(
      '네트워크에 연결하지 못했어요. 연결 상태를 확인해 주세요.',
    ),
  );
  expect(await store.status()).toEqual({ connected: false });
});

it('uses the shared header icon actions and keeps only re-check in the body', async () => {
  const store = createApiKeyCredentialStore(anthropic!);
  await store.saveKey('synthetic-saved');
  const http = syntheticApiHttp(claudeCatalog);
  const view = await render(
    <ApiKeyProviderAccountPanel store={store} transport={http.transport} />,
  );
  await waitFor(() =>
    expect(view.getByTestId('anthropic-api-account-refresh')).toBeEnabled(),
  );
  expect(view.getByTestId('anthropic-api-account-edit').props).toMatchObject({
    accessibilityLabel: 'Claude API 키 수정',
  });
  expect(view.getByTestId('anthropic-api-account-remove').props).toMatchObject({
    accessibilityLabel: 'Claude API 연결 해제',
  });
  expect(view.queryByTestId('anthropic-api-account-replace')).toBeNull();
  expect(view.queryByTestId('anthropic-api-account-disconnect')).toBeNull();
  expect(view.queryByText('키 바꾸기')).toBeNull();

  await fireEvent.press(view.getByTestId('anthropic-api-account-refresh'));
  await waitFor(() =>
    expect(view.getByTestId('anthropic-api-account-status')).toHaveTextContent(
      'Claude API에 연결했어요. 사용할 수 있는 모델 1개를 찾았어요.',
    ),
  );
  await fireEvent.press(view.getByTestId('anthropic-api-account-edit'));
  expect(view.getByTestId('anthropic-api-account-key').props.value).toBe('');
  expect(view.queryByTestId('anthropic-api-account-status')).toBeNull();
  expect(view.queryByTestId('anthropic-api-account-refresh')).toBeNull();

  await fireEvent.press(view.getByTestId('anthropic-api-account-cancel'));
  expect(view.getByTestId('anthropic-api-account-refresh')).toBeTruthy();
  expect(await store.status()).toEqual({ connected: true });
});

it('shows billing copy and the docs link for each vendor from the registry', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const claude = await render(
    <ApiKeyProviderAccountPanel
      store={createApiKeyCredentialStore(anthropic!)}
    />,
  );
  await waitFor(() =>
    expect(claude.getByTestId('anthropic-api-account-key')).toBeEnabled(),
  );
  expect(claude.getByTestId('anthropic-api-account-billing')).toHaveTextContent(
    'Claude 구독 요금제로는 연결할 수 없고 API 키만 사용할 수 있어요. 사용료는 Anthropic에서 키 소유자에게 따로 청구해요.',
  );
  expect(claude.getByTestId('anthropic-api-account-docs')).toHaveTextContent(
    'Claude API 공식 문서',
  );
  await fireEvent.press(claude.getByTestId('anthropic-api-account-docs'));
  expect(open).toHaveBeenLastCalledWith(anthropic!.documentationUrl);
  claude.unmount();

  const google = await render(
    <ApiKeyProviderAccountPanel store={createApiKeyCredentialStore(gemini!)} />,
  );
  await waitFor(() =>
    expect(google.getByTestId('gemini-api-account-key')).toBeEnabled(),
  );
  expect(google.getByTestId('gemini-api-account-billing')).toHaveTextContent(
    'Gemini 구독 요금제로는 연결할 수 없고 API 키만 사용할 수 있어요. 사용료는 Google에서 키 소유자에게 따로 청구해요.',
  );
  expect(google.queryByText(/Claude|Anthropic/)).toBeNull();
  await fireEvent.press(google.getByTestId('gemini-api-account-docs'));
  expect(open).toHaveBeenLastCalledWith(gemini!.documentationUrl);
  expect(
    apiKeyProviders.every(provider =>
      provider.documentationUrl.startsWith(
        provider.documentation.conversation.split('/').slice(0, 3).join('/'),
      ),
    ),
  ).toBe(true);
  open.mockRestore();
});
