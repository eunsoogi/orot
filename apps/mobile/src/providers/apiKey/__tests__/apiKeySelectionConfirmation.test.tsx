import { render } from '@testing-library/react-native';
import ProviderSelectionConfirmation from '../../selection/ProviderSelectionConfirmation';
import type { ProviderSelectionOption } from '../../selection/types';
import { apiKeyProviders } from '../apiKeyProviderRegistry';
import { createApiKeyCredentialStore } from '../apiKeyCredentialStore';
import { loadApiKeyCatalogOptions } from '../apiKeySelectionOptions';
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
const catalogs = {
  'anthropic-api': {
    status: 200,
    json: { data: [{ id: 'claude-synthetic' }] },
  },
  'gemini-api': {
    status: 200,
    json: {
      models: [
        {
          name: 'models/gemini-synthetic',
          supportedGenerationMethods: ['generateContent'],
        },
      ],
    },
  },
} as const;

const confirmation = (option: ProviderSelectionOption) =>
  render(
    <ProviderSelectionConfirmation
      option={option}
      blockedMessage={null}
      canConfirm
      saving={false}
      onConfirm={jest.fn()}
      onCancel={jest.fn()}
    />,
  );

beforeEach(() => mockKeychain.items.clear());

it.each([
  [anthropic!, 'Anthropic'],
  [gemini!, 'Google'],
])(
  'names the registry billing entity for %#, never OpenAI',
  async (descriptor, billingEntity) => {
    const store = createApiKeyCredentialStore(descriptor);
    await store.saveKey(`synthetic-${descriptor.id}`);
    const { options } = await loadApiKeyCatalogOptions(descriptor, {
      storeFor: () => store,
      transport: syntheticApiHttp(catalogs[descriptor.id]).transport,
    });
    expect(options[0]?.billingEntity).toBe(billingEntity);
    const view = await confirmation(options[0]!);
    expect(view.getByTestId('provider-selection-usage-cost')).toHaveTextContent(
      `이 모델을 사용하면 ${billingEntity}에서 별도 API 사용료가 청구돼요.`,
    );
    expect(view.queryByText(/OpenAI/)).toBeNull();
  },
);

const selectionFreeTier =
  '무료 등급 키를 쓰면 이 모델로 보내는 내용을 Google이 서비스 개선에 쓰고 사람이 읽을 수도 있어요. Google 약관은 무료 등급에 민감한 정보를 보내지 말라고 해요. 결제 계정이 연결된 키인지 먼저 확인해 주세요.';
const paidRegion =
  '유럽경제지역, 스위스, 영국에서는 결제 계정이 연결된 유료 API만 쓸 수 있어요.';

async function confirmationFor(descriptor: (typeof apiKeyProviders)[number]) {
  const store = createApiKeyCredentialStore(descriptor);
  await store.saveKey(`synthetic-${descriptor.id}`);
  const { options } = await loadApiKeyCatalogOptions(descriptor, {
    storeFor: () => store,
    transport: syntheticApiHttp(catalogs[descriptor.id]).transport,
  });
  return confirmation(options[0]!);
}

it('shows the free-tier caution box before consent and cost, only for Gemini', async () => {
  const geminiView = await confirmationFor(gemini!);
  const boxes = geminiView.getAllByTestId('provider-selection-vendor-notice');
  expect(boxes).toHaveLength(1);
  expect(boxes[0]).toHaveTextContent(selectionFreeTier);
  // One VoiceOver element reading "주의, …"; a standing notice, never an alert.
  expect(boxes[0]!.props.accessible).toBe(true);
  expect(boxes[0]!.props.accessibilityLabel).toBe(`주의, ${selectionFreeTier}`);
  expect(boxes[0]!.props.accessibilityRole).toBeUndefined();
  expect(boxes[0]!.props.accessibilityLiveRegion).toBeUndefined();
  // The paid-region line stays on the card only.
  expect(geminiView.queryByText(paidRegion)).toBeNull();
  expect(
    geminiView.getByTestId('provider-selection-confirm').props
      .accessibilityState?.disabled,
  ).toBeFalsy();
  // Right after the transfer notice, before the consent scope, cost and confirm.
  const tree = JSON.stringify(geminiView.toJSON());
  const at = (id: string) => tree.indexOf(`"testID":"${id}"`);
  expect(at('provider-selection-confirmation-privacy')).toBeGreaterThan(-1);
  expect(at('provider-selection-vendor-notice')).toBeGreaterThan(
    at('provider-selection-confirmation-privacy'),
  );
  expect(
    geminiView.getByTestId('model-settings-transmission-disclosure'),
  ).toBeTruthy();
  expect(at('model-settings-transmission-disclosure')).toBeGreaterThan(
    at('provider-selection-vendor-notice'),
  );
  expect(at('provider-selection-usage-cost')).toBeGreaterThan(
    at('model-settings-transmission-disclosure'),
  );
  await geminiView.unmount();

  const claudeView = await confirmationFor(anthropic!);
  expect(
    claudeView.queryByTestId('provider-selection-vendor-notice'),
  ).toBeNull();
  await claudeView.unmount();
  const openAIView = await confirmation({
    provider: { id: 'openai-api-decisions' } as never,
    modelId: 'synthetic',
    displayName: 'Synthetic',
    privacyBoundary: 'selected-context-remote',
    availability: { status: 'available' },
  });
  expect(
    openAIView.queryByTestId('provider-selection-vendor-notice'),
  ).toBeNull();
});

it('reads the caution box from registry selectionNotices, not a vendor branch', async () => {
  const mutable = anthropic as { selectionNotices: readonly string[] };
  const original = mutable.selectionNotices;
  mutable.selectionNotices = ['apiKeyCard.paidRegion'];
  try {
    const view = await confirmationFor(anthropic!);
    expect(
      view.getByTestId('provider-selection-vendor-notice'),
    ).toHaveTextContent(paidRegion);
    expect(view.queryByText(selectionFreeTier)).toBeNull();
  } finally {
    mutable.selectionNotices = original;
  }
});
