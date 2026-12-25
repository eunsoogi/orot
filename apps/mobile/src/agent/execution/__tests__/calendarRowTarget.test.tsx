import { render, screen } from '@testing-library/react-native';
import { layoutScreen } from '../../../layout/testSupport/measuredLayout';
import type { ProviderSelectionOption } from '../../../providers/selection/types';
import { groupDisclosure } from '../disclosureGroups';
import InferenceDisclosureSheet from '../InferenceDisclosureSheet';
import { disclosureFor } from '../modelSettingsDisclosure';

jest.mock('react-native-safe-area-context', () =>
  require('../../../../test-support/safeAreaMock').safeAreaMock(),
);

const plain = '일정 제목과 시간만 보내요 (진료 일정 분류용)';
const openAI = ['openai-api-responses', 'OpenAI API'] as const;
const claude = ['anthropic-api', 'Anthropic Claude API'] as const;
const chatGPT = ['chatgpt-plan:synthetic', '선택한 ChatGPT 계정'] as const;

/** The production consent of a conversation model beside the saved calendar model. */
const consent = (
  [providerId]: readonly [string, string],
  modelId: string,
  [calendarProviderId, calendarRecipient]: readonly [string, string],
  calendarModel: string,
) =>
  disclosureFor(
    'conversation',
    {
      provider: { id: providerId },
      modelId,
      displayName: 'Synthetic name',
      privacyBoundary: 'selected-context-remote',
      availability: { status: 'available' },
    } as unknown as ProviderSelectionOption,
    undefined,
    { calendarProviderId, calendarRecipient, calendarModel } as Parameters<
      typeof disclosureFor
    >[3],
    false,
  )!;

test.each([
  [
    'only another recipient',
    consent(claude, 'gpt-6-luna', openAI, 'gpt-6-luna'),
    '일정 제목과 시간만 OpenAI API(GPT-6-Luna)에 보내요 (진료 일정 분류용)',
  ],
  [
    'only another model',
    consent(claude, 'synthetic-a', claude, 'synthetic-b'),
    '일정 제목과 시간만 Anthropic API(synthetic-b)에 보내요 (진료 일정 분류용)',
  ],
  [
    'the longest names',
    consent(claude, 'synthetic-a', chatGPT, 'gpt-6.2-astra'),
    '일정 제목과 시간만 선택한 ChatGPT 계정(gpt-6.2-astra)에 보내요 (진료 일정 분류용)',
  ],
])(
  'the calendar line names %s without opening the row',
  async (_, summary, line) => {
    await render(
      <InferenceDisclosureSheet summary={summary} onDecision={jest.fn()} />,
    );
    expect(screen.getByText(line).props.numberOfLines).toBeUndefined();
    expect(
      screen.getByTestId('inference-disclosure-group-calendar').props
        .accessibilityLabel,
    ).toBe(`캘린더, ${line}`);
    // The folded Duo without its rail lane is the narrowest window that must fit.
    const { drawn } = layoutScreen({
      width: 382,
      height: 678,
      fontScale: 1,
    }).find(({ text }) => text === line)!;
    expect(drawn!.height / drawn!.lineHeight).toBeLessThanOrEqual(2);
    // The full text under the row keeps its words.
    const row = groupDisclosure(summary.paragraphs).find(
      ({ id }) => id === 'calendar',
    )!;
    expect(row.texts).toHaveLength(1);
    expect(row.texts[0]).toMatch(
      /^일정 분류는 .+의 .+로 처리합니다\. 진료 관련성을 분류하기 위해 캘린더 일정 제목과 시간만 전송합니다\. 일정 분류를 시작할 때마다 다시 묻지 않습니다\.$/,
    );
  },
);

test('the calendar line names nobody when the top already does', async () => {
  await render(
    <InferenceDisclosureSheet
      summary={consent(openAI, 'gpt-6-luna', openAI, 'gpt-6-luna')}
      onDecision={jest.fn()}
    />,
  );
  expect(screen.getByText(plain)).toBeTruthy();
});
