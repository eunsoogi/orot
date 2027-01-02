import { openDisclosureFullText } from '../testSupport/consentSheet';
import { render, screen } from '@testing-library/react-native';
import { MeasuredFixtureProvider } from '../../../../test-support/measuredLayoutFixture';
import InferenceDisclosureSheet from '../InferenceDisclosureSheet';
import { disclosureFor } from '../useModelSettingsReview';
import type { ProviderSelectionOption } from '../../../providers/selection/types';

const selectionFreeTier =
  '무료 등급 키를 쓰면 이 모델로 보내는 내용을 Google이 서비스 개선에 쓰고 사람이 읽을 수도 있어요. Google 약관은 무료 등급에 민감한 정보를 보내지 말라고 해요. 결제 계정이 연결된 키인지 먼저 확인해 주세요.';

const paidRegion =
  '유럽경제지역, 스위스, 영국에서는 결제 계정이 연결된 유료 API만 쓸 수 있어요.';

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
    expect(gemini.vendorNotices).toEqual([paidRegion, selectionFreeTier]);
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
    <MeasuredFixtureProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 430, height: 800 },
        insets: { top: 0, right: 0, bottom: 0, left: 0 },
      }}
    >
      <InferenceDisclosureSheet
        summary={summaryFor(id)}
        onDecision={jest.fn()}
      />
    </MeasuredFixtureProvider>,
  );

it('the consent sheet keeps one short "주의" line and the whole caution in the full view', async () => {
  await sheet('gemini-api');
  const line = '무료 등급 키로 보낸 내용은 Google이 읽고 쓸 수 있어요.';
  const [region, box] = screen.getAllByTestId(
    'inference-disclosure-vendor-line',
  );
  expect(region).toHaveTextContent(paidRegion, { exact: true });
  expect(box).toHaveTextContent(line, { exact: true });
  expect(box.props.accessibilityLabel).toBe(`주의, ${line}`);
  expect(box.props.accessibilityLiveRegion).toBeUndefined();
  expect(screen.queryByText(selectionFreeTier)).toBeNull();
  // Directly under the recipient, before the first tick.
  const tree = JSON.stringify(screen.toJSON());
  const at = (id: string) =>
    tree.indexOf(`"testID":"inference-disclosure-${id}"`);
  expect(at('vendor-line')).toBeGreaterThan(at('recipient'));
  expect(at('vendor-line')).toBeLessThan(at('all-checkbox'));
  await openDisclosureFullText();
  expect(
    screen.getAllByTestId('inference-disclosure-vendor-notice')[1],
  ).toHaveTextContent(selectionFreeTier, { exact: true });
  expect(
    screen.getAllByTestId('inference-disclosure-vendor-notice')[0],
  ).toHaveTextContent(paidRegion, { exact: true });
});

it.each(['anthropic-api', 'openai-api-decisions'])(
  'the settings consent sheet has no caution box for %s',
  async id => {
    await sheet(id);
    expect(screen.queryByTestId('inference-disclosure-vendor-line')).toBeNull();
  },
);
