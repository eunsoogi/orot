import { render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import InferenceDisclosureModalPanel from '../InferenceDisclosureModalPanel';
import { openDisclosureRows } from '../testSupport/openDisclosureRows';
import { disclosureFor } from '../useModelSettingsReview';
import type { ProviderSelectionOption } from '../../../providers/selection/types';

const selectionFreeTier =
  '무료 등급 키를 쓰면 이 모델로 보내는 내용을 Google이 서비스 개선에 쓰고 사람이 읽을 수도 있어요. Google 약관은 무료 등급에 민감한 정보를 보내지 말라고 해요. 결제 계정이 연결된 키인지 먼저 확인해 주세요.';

const option = (id: string): ProviderSelectionOption => ({
  provider: { id } as never,
  modelId: 'synthetic-model',
  displayName: 'Synthetic model',
  privacyBoundary: 'selected-context-remote',
  availability: { status: 'available' },
});

const summaryFor = (id: string) =>
  disclosureFor('conversation', option(id), undefined, undefined, false)!;

it.each(['conversation', 'calendar'] as const)(
  'settings %s review carries the registry caution only for Gemini',
  slot => {
    const gemini = disclosureFor(
      slot,
      option('gemini-api'),
      undefined,
      undefined,
      false,
    )!;
    expect(gemini.vendorNotices).toEqual([selectionFreeTier]);
    // Feature-neutral: the calendar sheet never claims records or chats are sent.
    for (const notice of gemini.vendorNotices ?? []) {
      expect(notice).not.toMatch(/건강 기록|대화/);
    }
    // Never folded into the scope or consent text.
    expect(gemini.information).not.toContain('무료 등급');
    expect(gemini.notice).not.toContain('무료 등급');
    for (const id of ['anthropic-api', 'openai-api-decisions']) {
      expect(
        disclosureFor(slot, option(id), undefined, undefined, false)!
          .vendorNotices,
      ).toEqual([]);
    }
  },
);

const sheet = (id: string) =>
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 430, height: 800 },
        insets: { top: 0, right: 0, bottom: 0, left: 0 },
      }}
    >
      <InferenceDisclosureModalPanel
        onDecision={jest.fn()}
        canRemember={false}
        calendar={false}
        summary={summaryFor(id)}
        overseas={{ row: null, approvable: true, approve: jest.fn() }}
      />
    </SafeAreaProvider>,
  );

it('the settings consent sheet shows one folded "주의" line after the groups for Gemini', async () => {
  await sheet('gemini-api');
  const box = screen.getByTestId('inference-disclosure-vendor-notice');
  const line = '무료 등급 키로 보낸 내용은 Google이 읽고 쓸 수 있어요.';
  expect(box).toHaveTextContent(line);
  const button = screen.getByTestId('inference-disclosure-vendor-line');
  expect(button.props.accessibilityLabel).toBe(`주의, ${line}`);
  expect(button.props.accessibilityState.expanded).toBe(false);
  expect(box.props.accessibilityLiveRegion).toBeUndefined();
  await openDisclosureRows();
  expect(screen.getByText(selectionFreeTier)).toBeTruthy();
  const tree = JSON.stringify(screen.toJSON());
  const at = (id: string) => tree.indexOf(`"testID":"${id}"`);
  expect(at('inference-disclosure-vendor-notice')).toBeGreaterThan(
    at('inference-disclosure-scope'),
  );
  const summaryNotice = summaryFor('gemini-api').notice;
  expect(screen.getAllByText(summaryNotice)).toHaveLength(1);
  const summaryIndex = tree.indexOf(JSON.stringify(summaryNotice));
  expect(summaryIndex).toBeGreaterThan(
    at('inference-disclosure-vendor-notice'),
  );
  expect(at('inference-disclosure-allow')).toBeGreaterThan(summaryIndex);
  expect(screen.getByTestId('inference-disclosure-allow')).toBeEnabled();
});

it.each(['anthropic-api', 'openai-api-decisions'])(
  'the settings consent sheet has no caution box for %s',
  async id => {
    await sheet(id);
    expect(
      screen.queryByTestId('inference-disclosure-vendor-notice'),
    ).toBeNull();
  },
);
