import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import InferenceDisclosureSheet from '../InferenceDisclosureSheet';
import { disclosedInformation } from '../settingsDisclosureSummary';
import { openDisclosureRows } from '../testSupport/openDisclosureRows';
import { t } from '../../../i18n';

/** Sends measured panel bounds through the Modal-owned sheet's layout callback. */
function disclosureRequest(): OutboundProcessingRequest {
  return {
    operationRunId: 'synthetic-run',
    providerId: 'synthetic-provider',
    modelId: 'synthetic-model',
    recipient: 'Synthetic destination',
    remoteProcessing: true,
    allowedScope: {
      sourceKinds: ['personal_record'],
      sourceIds: ['synthetic-source'],
    },
    payload: { messages: [{ role: 'user', content: 'Synthetic request.' }] },
    signal: new AbortController().signal,
  };
}

test('keeps the four transmission paragraphs individually readable in a compact sheet', async () => {
  const paragraphs = [
    t('modelSettings.consentConversationData'),
    t('modelSettings.consentJointWeb', { recipient: 'ChatGPT' }),
    t('modelSettings.consentJointMedical'),
    t('modelSettings.consentJointCalendar', {
      recipient: 'OpenAI API',
      model: 'fixture·model',
    }),
  ];
  const notice = t('modelSettings.consentContinuing');
  const subtitle = t('modelSettings.consentJointCalendarWebTitle');
  const decide = jest.fn();
  await render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 320, height: 500 },
        insets: { top: 0, right: 0, bottom: 24, left: 0 },
      }}
    >
      <InferenceDisclosureSheet
        summary={{
          providerId: 'synthetic-provider',
          modelId: 'synthetic·model',
          recipient: 'ChatGPT',
          ...disclosedInformation([
            { kind: 'conversation', text: paragraphs[0]! },
            { kind: 'web', text: paragraphs[1]! },
            { kind: 'medical', text: paragraphs[2]! },
            { kind: 'calendar', text: paragraphs[3]! },
          ]),
          subtitle,
          notice,
        }}
        onDecision={decide}
      />
    </SafeAreaProvider>,
  );
  await openDisclosureRows();
  for (const [part, height] of [
    ['sheet', 500],
    ['body', 1600],
  ] as const)
    await fireEvent(
      screen.getByTestId(`inference-disclosure-${part}`),
      'layout',
      { nativeEvent: { layout: { x: 0, y: 0, width: 320, height } } },
    );
  const content = screen.getByTestId('inference-disclosure-content');
  const scope = within(content).getByTestId('inference-disclosure-scope');
  expect(within(content).getByText('보내는 정보')).toBeTruthy();
  expect(notice).toContain('위 전송 범위에 계속 동의합니다');
  expect(screen.getByText(notice)).toBeTruthy();
  const blocks = within(scope).getAllByTestId('inference-disclosure-paragraph');
  expect(blocks).toHaveLength(4);
  paragraphs.forEach((copy, index) => {
    expect(blocks[index]).toHaveTextContent(copy, { exact: true });
    // Native Dynamic Type remains enabled, without a line or scaling cap.
    expect(blocks[index]?.props.allowFontScaling).not.toBe(false);
    expect(blocks[index]?.props.numberOfLines).toBeUndefined();
    expect(blocks[index]?.props.maxFontSizeMultiplier).toBeUndefined();
  });
  expect(blocks[0]).toHaveTextContent(
    /사진 보관함에서 원본을 다시 가져오지 않습니다\./,
  );
  expect(blocks[0]).not.toHaveTextContent(/원본 사진은 전송하지 않습니다\./);
  expect(blocks[1]).toHaveTextContent(/ChatGPT의 공개 웹검색/);
  expect(blocks[3]).toHaveTextContent(/OpenAI API의 fixture·model/);
  expect(blocks[2]).toHaveTextContent(/Europe PMC/);
  expect(blocks[2]).toHaveTextContent(
    /건강 기록 원문이나 대화 전체를 검색 요청에 첨부하지 않습니다\./,
  );
  expect(
    [paragraphs[0], paragraphs[1], paragraphs[2], subtitle, notice].join(' '),
  ).not.toContain('·');
  expect(screen.getByText('synthetic·model')).toBeTruthy();
  expect(screen.getByText(notice)).toBeTruthy();
  expect(
    within(content).getByTestId('inference-disclosure-allow'),
  ).toBeEnabled();
  expect(
    within(content).getByTestId('inference-disclosure-cancel'),
  ).toBeEnabled();
  expect(decide).not.toHaveBeenCalled();
});

test('keeps the shared one-request scope and continuing notice in plain Korean', async () => {
  await render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 430, height: 800 },
        insets: { top: 0, right: 0, bottom: 24, left: 0 },
      }}
    >
      <InferenceDisclosureSheet
        request={{
          ...disclosureRequest(),
          consentScope: {
            purpose: 'record_conversation',
            dataCategories: ['health_records', 'conversation'],
            policyVersion: 'synthetic',
          },
        }}
        onDecision={jest.fn()}
      />
    </SafeAreaProvider>,
  );
  const scope = screen.getByTestId('inference-disclosure-scope');
  expect(scope).toHaveTextContent(
    '대화와 기록건강, 복약, 활동, 수면, 증상 기록, 질문과 대화',
  );
  expect(
    screen.getByText(
      '계정, AI, 기능, 정보 종류 또는 허용 범위가 바뀌면 다시 확인해요.',
    ),
  ).toBeTruthy();
});
