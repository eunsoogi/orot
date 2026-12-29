import '../../../../test-support/mocks/safeArea';
import { render, screen } from '@testing-library/react-native';
import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import InferenceDisclosureSheet from '../InferenceDisclosureSheet';
import { openDisclosureFullText } from '../testSupport/consentSheet';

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
