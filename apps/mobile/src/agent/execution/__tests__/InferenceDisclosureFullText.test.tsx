import '../../../../test-support/mocks/safeArea';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { t } from '../../../i18n';
import type { ProviderSelectionOption } from '../../../providers/selection/types';
import InferenceDisclosureSheet from '../InferenceDisclosureSheet';
import { conversationTransmissionCopy } from '../conversationTransmissionDisclosure';
import { disclosureFor } from '../modelSettingsDisclosure';
import {
  disclosedInformation,
  type SettingsDisclosureSummary,
} from '../settingsDisclosureSummary';
import {
  openDisclosureFullText,
  tickDisclosureItems,
} from '../testSupport/consentSheet';
import {
  literatureConsent,
  tallestConsent,
  voiceToolsConsent,
} from '../testSupport/tallestConsent';

const names = { recipient: 'Anthropic API', model: 'Synthetic name' };
const continuing = conversationTransmissionCopy('conversation').notice;
const option = (
  provider: string,
  modelId: string,
  privacyBoundary = 'selected-context-remote',
) =>
  ({
    provider: { id: provider },
    modelId,
    displayName: 'Synthetic name',
    privacyBoundary,
    availability: { status: 'available' },
  }) as unknown as ProviderSelectionOption;
const calendarBeside = (
  provider: string,
  modelId: string,
  calendarRecipient: string,
  calendarModel: string,
) =>
  disclosureFor(
    'conversation',
    option(provider, modelId),
    undefined,
    { calendarRecipient, calendarModel } as Parameters<typeof disclosureFor>[3],
    false,
  )!;
const single = (
  kind: 'meal-records' | 'meal-photos' | 'daily-summary',
  text: string,
): SettingsDisclosureSummary => ({
  providerId: 'anthropic-api',
  modelId: 'synthetic-model',
  recipient: 'Anthropic Claude API',
  subtitle: t('medicalAppointments.inferenceDisclosure.title'),
  ...disclosedInformation([{ kind, text }]),
  notice: continuing,
});

/** Every kind of settings sheet, its first item and who receives which part. */
const kinds: [
  string,
  () => SettingsDisclosureSummary | Promise<SettingsDisclosureSummary>,
  string,
  string[],
][] = [
  [
    'conversation with everything',
    () => tallestConsent(true),
    '외부 AI 전송 동의',
    [
      'Google Cloud API사용할 AI: gemini-4-hydrogen보내는 정보: 대화와 기록, 식단 기록, 보고서에 쓰는 사진, 대화에 보낸 사진, 식단 사진, 고른 날짜의 사진, 파일, 공개 웹',
      'OpenAI API사용할 AI: GPT-6-Luna보내는 정보: 캘린더',
      'Europe PMC보내는 정보: Europe PMC 의학 문헌',
    ],
  ],
  [
    'literature search alone',
    literatureConsent,
    '의학 문헌 검색 동의',
    ['Europe PMC보내는 정보: Europe PMC 의학 문헌'],
  ],
  [
    'calendar',
    () =>
      disclosureFor(
        'calendar',
        option('anthropic-api', 'synthetic-model'),
        undefined,
        undefined,
        false,
      )!,
    '외부 AI 전송 동의',
    ['Anthropic API사용할 AI: synthetic-model보내는 정보: 캘린더'],
  ],
  [
    'calendar with another model of the same service',
    () =>
      calendarBeside(
        'anthropic-api',
        'synthetic-a',
        'Anthropic Claude API',
        'synthetic-b',
      ),
    '외부 AI 전송 동의',
    [
      'Anthropic API사용할 AI: synthetic-a보내는 정보: 대화와 기록',
      'Anthropic API사용할 AI: synthetic-b보내는 정보: 캘린더',
    ],
  ],
  [
    'voice tools',
    () => voiceToolsConsent(),
    '외부 AI 전송 동의',
    [
      'OpenAI Responses (Live)사용할 AI: GPT-6-Luna보내는 정보: 대화와 기록',
      'OpenAI Live API사용할 AI: gpt-live-1.1보내는 정보: 대화와 기록',
    ],
  ],
  [
    'meal photos',
    () =>
      single('meal-photos', t('modelSettings.consentMealMenuPhotos', names)),
    '외부 AI 전송 동의',
    ['Anthropic API사용할 AI: synthetic-model보내는 정보: 식단 사진'],
  ],
  [
    'meal records',
    () => single('meal-records', t('modelSettings.consentMealRecords')),
    '외부 AI 전송 동의',
    ['Anthropic API사용할 AI: synthetic-model보내는 정보: 식단 기록'],
  ],
];
const receives = () => screen.getAllByTestId('inference-disclosure-receives');

test.each(kinds)(
  'the full view of %s holds every text of the consent and changes no tick',
  async (_, build, title, recipients) => {
    const summary = await build();
    await render(
      <InferenceDisclosureSheet summary={summary} onDecision={jest.fn()} />,
    );
    expect(
      screen.getByTestId('inference-disclosure-transfer-checkbox'),
    ).toHaveProp('accessibilityLabel', `필수, ${title}`);
    await tickDisclosureItems();
    await openDisclosureFullText();
    recipients.forEach((text, index) =>
      expect(receives()[index]).toHaveTextContent(text, { exact: true }),
    );
    expect(receives()).toHaveLength(recipients.length);
    for (const text of [
      ...summary.paragraphs.flatMap(paragraph => paragraph.text.split('\n')),
      ...(summary.vendorNotices ?? []),
      ...summary.notice.split('\n'),
      ...(summary.subtitle === '외부 전송 동의' ? [] : [summary.subtitle]),
    ])
      expect(screen.getAllByText(text)).not.toHaveLength(0);
    // Nothing is folded inside the full view.
    for (const { props } of screen.getAllByRole('button'))
      expect(props.accessibilityState?.expanded).toBeUndefined();
    await fireEvent.press(
      screen.getByTestId('privacy-notice-modal-close-inference-disclosure'),
    );
    expect(screen.queryByTestId('inference-disclosure-full-text')).toBeNull();
    expect(screen.getByTestId('inference-disclosure-allow')).toBeEnabled();
  },
);

test('the parts stand in the order of the decision', async () => {
  await render(
    <InferenceDisclosureSheet
      summary={tallestConsent(true)}
      onDecision={jest.fn()}
    />,
  );
  await openDisclosureFullText();
  const tree = JSON.stringify(screen.toJSON());
  const at = [
    '"testID":"inference-disclosure-receives"',
    '"testID":"inference-disclosure-vendor-notice"',
    '"testID":"inference-disclosure-scope"',
    JSON.stringify(t('modelSettings.consentContinuing')),
  ].map(part => tree.indexOf(part));
  expect(at.every(index => index > 0)).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
});

test('an addition starts with what is new and keeps its own second button', async () => {
  const text = t('modelSettings.consentDailySummaryData', names);
  await render(
    <InferenceDisclosureSheet
      summary={{
        ...single('daily-summary', text),
        additionTitle: '하루 요약에 쓰는 자료 추가 동의',
        subtitle: '',
        cancelLabel: '동의 없이 요약하기',
      }}
      onDecision={jest.fn()}
    />,
  );
  expect(screen.getByTestId('inference-disclosure-title')).toHaveTextContent(
    '외부 전송 동의',
  );
  expect(screen.getByText('하루 요약에 쓰는 자료 추가 동의')).toBeTruthy();
  expect(screen.getByTestId('inference-disclosure-allow')).toHaveProp(
    'accessibilityLabel',
    '동의',
  );
  expect(screen.getByTestId('inference-disclosure-cancel')).toHaveProp(
    'accessibilityLabel',
    '동의 없이 요약하기',
  );
  expect(screen.queryByText(text)).toBeNull();
  await openDisclosureFullText();
  const tree = JSON.stringify(screen.toJSON());
  expect(tree.indexOf(JSON.stringify(text))).toBeLessThan(
    tree.indexOf('"testID":"inference-disclosure-receives"'),
  );
});

test('a request shows its categories, its content and how long the consent lasts', async () => {
  const request = {
    operationRunId: 'synthetic-run',
    providerId: 'synthetic-provider',
    modelId: 'synthetic-model',
    recipient: 'Synthetic destination',
    remoteProcessing: true,
    allowedScope: { sourceKinds: ['personal_record'], sourceIds: [] },
    payload: { messages: [{ role: 'user', content: 'Synthetic request.' }] },
    signal: new AbortController().signal,
    consentScope: {
      purpose: 'record_conversation',
      dataCategories: ['health_records', 'conversation'],
      policyVersion: 'synthetic',
    },
  } as unknown as OutboundProcessingRequest;
  await render(
    <InferenceDisclosureSheet request={request} onDecision={jest.fn()} />,
  );
  expect(screen.queryByText('Synthetic request.')).toBeNull();
  await openDisclosureFullText();
  for (const text of [
    '기록과 대화에 사용할 정보를 보내요.',
    'synthetic-provider',
    '사용할 AI: synthetic-model',
    '건강, 복약, 활동, 수면, 증상 기록, 질문과 대화',
    '아래에서 실제 전송 내용을 확인할 수 있어요.',
    'Synthetic request.',
    '이 기능의 같은 종류 정보는 다시 묻지 않아요.',
    '계정, AI, 기능, 정보 종류 또는 허용 범위가 바뀌면 다시 확인해요.',
  ])
    expect(screen.getAllByText(text)).not.toHaveLength(0);
});
